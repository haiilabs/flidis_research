import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';

import { openFlidisDatabase } from './database.mjs';
import { createFlidisServer } from './http.mjs';

let cleanup = [];

async function createApiClient() {
  const dir = await mkdtemp(join(tmpdir(), 'flidis-api-'));
  const dbHandle = openFlidisDatabase({ path: join(dir, 'test.sqlite') });
  const server = createFlidisServer(dbHandle);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  cleanup.push(async () => {
    await new Promise(resolve => server.close(resolve));
    dbHandle.db.close();
    await rm(dir, { recursive: true, force: true });
  });
  return {
    get: path => fetch(`${baseUrl}${path}`).then(res => res.json()),
    post: (path, body) => fetch(`${baseUrl}${path}`, jsonRequest('POST', body)).then(res => res.json()),
    put: (path, body) => fetch(`${baseUrl}${path}`, jsonRequest('PUT', body)).then(res => res.json()),
    putResponse: (path, body) => fetch(`${baseUrl}${path}`, jsonRequest('PUT', body)),
    patch: (path, body) => fetch(`${baseUrl}${path}`, jsonRequest('PATCH', body)).then(res => res.json()),
    patchResponse: (path, body) => fetch(`${baseUrl}${path}`, jsonRequest('PATCH', body)),
    del: path => fetch(`${baseUrl}${path}`, { method: 'DELETE' }).then(res => res.json()),
  };
}

afterEach(async () => {
  for (const dispose of cleanup.reverse()) {
    await dispose();
  }
  cleanup = [];
});

describe('SQLite DB API parity routes', () => {
  it('creates, lists, reads, finalises, and orphans sessions', async () => {
    const api = await createApiClient();
    const created = await api.post('/api/sessions', {
      params: { sessionType: 'experiment', interactionStyle: 'keypad', scenarioId: 's1' },
    });
    expect(created.id).toMatch(/^local-/);

    await api.put(`/api/sessions/${created.id}/finalise`, {
      summary: { endedAt: '2026-05-22T12:00:00.000Z', durationS: 60, outcome: 'completed' },
    });

    const read = await api.get(`/api/sessions/${created.id}`);
    expect(read.row).toMatchObject({
      id: created.id,
      params: { sessionType: 'experiment', interactionStyle: 'keypad', scenarioId: 's1' },
      summary: { durationS: 60, outcome: 'completed' },
    });

    const second = await api.post('/api/sessions', {
      params: { sessionType: 'practice', interactionStyle: 'keypad' },
    });
    const orphaned = await api.post('/api/sessions/orphan-open', {
      endedAt: '2026-05-22T12:01:00.000Z',
    });
    expect(orphaned.updated).toBe(1);
    const orphan = await api.get(`/api/sessions/${second.id}`);
    expect(orphan.row.summary).toMatchObject({ outcome: 'orphaned' });

    const listed = await api.get('/api/sessions');
    expect(listed.rows.map(row => row.id)).toEqual(expect.arrayContaining([created.id, second.id]));
  });

  it('orphans multiple open sessions atomically in one transaction', async () => {
    const api = await createApiClient();
    const created = await Promise.all([
      api.post('/api/sessions', { params: { sessionType: 'experiment', interactionStyle: 'keypad' } }),
      api.post('/api/sessions', { params: { sessionType: 'experiment', interactionStyle: 'speech' } }),
      api.post('/api/sessions', { params: { sessionType: 'practice',   interactionStyle: 'keypad' } }),
    ]);

    const result = await api.post('/api/sessions/orphan-open', {
      endedAt: '2026-05-22T12:00:00.000Z',
    });
    expect(result.updated).toBe(3);

    for (const { id } of created) {
      const row = await api.get(`/api/sessions/${id}`);
      expect(row.row.summary).toMatchObject({ outcome: 'orphaned' });
    }

    const second = await api.post('/api/sessions/orphan-open', {
      endedAt: '2026-05-22T12:05:00.000Z',
    });
    expect(second.updated).toBe(0);
  });

  it('rejects finalising an unknown session id', async () => {
    const api = await createApiClient();

    const response = await api.putResponse('/api/sessions/missing/finalise', {
      summary: { endedAt: '2026-05-22T12:00:00.000Z', durationS: 60, outcome: 'completed' },
    });
    const body = await response.json();

    expect(response.status).toBe(404);
    expect(body).toMatchObject({ error: 'not_found' });
  });

  it('round-trips session artifacts and pattern-log query filters', async () => {
    const api = await createApiClient();
    const { id } = await api.post('/api/sessions', {
      params: { sessionType: 'experiment', interactionStyle: 'keypad' },
    });
    await api.post('/api/tracking/batch', {
      rows: [
        { sessionId: id, sample: { t: 2, rmse: 1.4 } },
        { sessionId: id, sample: { t: 1, rmse: 1.2 } },
      ],
    });
    await api.post('/api/data-entries', {
      sessionId: id,
      event: { tModeSelect: 1, tConfirm: 3, mode: 'ALT', valueEntered: 12000 },
    });
    await api.post('/api/task-intervals', {
      sessionId: id,
      event: { t: 4, eventType: 'callout_issued', calloutId: 'c1', value: 'SET ALT 12000' },
    });
    await api.post('/api/assessments', {
      sessionId: id,
      result: {
        assessmentType: 'flidis-usability',
        response: { overallEase: 1 },
        completedAt: '2026-05-22T12:02:00.000Z',
        durationMs: 1500,
      },
    });
    await api.post('/api/pattern-log/batch', {
      rows: [
        {
          sessionId: id,
          executionId: 'exec-1',
          patternId: 'touch.keypad',
          t: 1,
          kind: 'execution_start',
          entry: { t: 1, kind: 'execution_start', executionId: 'exec-1', patternId: 'touch.keypad' },
        },
        {
          sessionId: id,
          executionId: 'exec-1',
          patternId: 'touch.keypad',
          t: 2,
          kind: 'execution_commit',
          entry: { t: 2, kind: 'execution_commit', executionId: 'exec-1', payload: { digits: '12000' } },
        },
      ],
    });

    expect((await api.get(`/api/sessions/${id}/tracking`)).rows.map(row => row.t)).toEqual([1, 2]);
    expect((await api.get(`/api/sessions/${id}/data-entries`)).rows[0].mode).toBe('ALT');
    expect((await api.get(`/api/sessions/${id}/task-intervals`)).rows[0].eventType).toBe('callout_issued');
    expect((await api.get(`/api/sessions/${id}/assessments`)).rows[0].assessmentType).toBe('flidis-usability');

    const commits = await api.get(`/api/pattern-log?sessionId=${id}&kind=execution_commit`);
    expect(commits.rows).toHaveLength(1);
    expect(commits.rows[0]).toMatchObject({
      sessionId: id,
      executionId: 'exec-1',
      patternId: 'touch.keypad',
      kind: 'execution_commit',
      entry: { payload: { digits: '12000' } },
    });
  });

  it('round-trips a batch of recognizer events ordered by t', async () => {
    const api = await createApiClient();
    const { id } = await api.post('/api/sessions', {
      params: { sessionType: 'experiment', interactionStyle: 'hands-free' },
    });
    await api.post('/api/recognizer/batch', {
      rows: [
        { sessionId: id, sample: { t: 2, event: 'result', phase: 'active', detail: { transcript: 'set altitude' } } },
        { sessionId: id, sample: { t: 0, event: 'start', phase: 'standby' } },
        { sessionId: id, sample: { t: 1, event: 'speechstart', phase: 'active' } },
      ],
    });

    const read = await api.get(`/api/sessions/${id}/recognizer`);
    expect(read.rows.map(row => row.t)).toEqual([0, 1, 2]);
    expect(read.rows.map(row => row.event)).toEqual(['start', 'speechstart', 'result']);
    expect(read.rows[2]).toMatchObject({
      t: 2,
      event: 'result',
      phase: 'active',
      detail: { transcript: 'set altitude' },
    });
  });

  it('upserts, lists, reads, and deletes scenarios', async () => {
    const api = await createApiClient();
    await api.put('/api/scenarios/scenario-1', {
      params: { id: 'scenario-1', name: 'Scenario One', scenarioType: 'experiment' },
    });
    await api.put('/api/scenarios/scenario-1', {
      params: { id: 'scenario-1', name: 'Scenario One Updated', scenarioType: 'practice' },
    });

    const read = await api.get('/api/scenarios/scenario-1');
    expect(read.row.params).toMatchObject({ name: 'Scenario One Updated', scenarioType: 'practice' });

    const listed = await api.get('/api/scenarios');
    expect(listed.rows).toHaveLength(1);

    await api.del('/api/scenarios/scenario-1');
    expect((await api.get('/api/scenarios/scenario-1')).row).toBeNull();
  });
});

describe('experiment runs', () => {
  it('round-trips an experiment run and updates status + ranking', async () => {
    const api = await createApiClient();
    const run = {
      id: 'run-1',
      participantId: '7',
      modalityOrder: ['touch.keypad', 'voice.handsfree', 'physical.joystick.keypad'],
      trialSequence: [{ trialIndex: 0, modalityId: null, scenarioId: 'b-low', scenarioType: 'baseline', load: 'low' }],
      createdAt: '2026-06-29T10:00:00.000Z',
    };

    const created = await api.post('/api/experiment-runs', { run });
    expect(created.id).toBe('run-1');

    let got = await api.get('/api/experiment-runs/run-1');
    expect(got.row).toMatchObject({ id: 'run-1', status: 'in_progress', participantId: '7' });
    expect(got.row.modalityOrder).toHaveLength(3);
    expect(got.row.trialSequence).toHaveLength(1);
    expect(got.row.ranking).toBeNull();
    expect(got.row.completedAt).toBeNull();

    const patched = await api.patch('/api/experiment-runs/run-1', {
      status: 'complete',
      ranking: { ranks: { 'touch.keypad': 1 } },
      completedAt: '2026-06-29T11:00:00.000Z',
    });
    expect(patched.ok).toBe(true);

    got = await api.get('/api/experiment-runs/run-1');
    expect(got.row.status).toBe('complete');
    expect(got.row.ranking).toEqual({ ranks: { 'touch.keypad': 1 } });
    expect(got.row.completedAt).toBe('2026-06-29T11:00:00.000Z');
  });

  it('GET /api/experiment-runs?status=in_progress excludes completed run', async () => {
    const api = await createApiClient();
    const run = {
      id: 'run-2',
      participantId: '8',
      modalityOrder: ['touch.keypad', 'voice.handsfree'],
      trialSequence: [],
      createdAt: '2026-06-29T10:00:00.000Z',
    };

    await api.post('/api/experiment-runs', { run });
    const open = await api.get('/api/experiment-runs?status=in_progress');
    expect(open.rows.find(r => r.id === 'run-2')).toBeDefined();

    await api.patch('/api/experiment-runs/run-2', {
      status: 'complete',
      completedAt: '2026-06-29T11:00:00.000Z',
    });

    const afterPatch = await api.get('/api/experiment-runs?status=in_progress');
    expect(afterPatch.rows.find(r => r.id === 'run-2')).toBeUndefined();
  });

  it('GET /api/experiment-runs/:id returns null for unknown id', async () => {
    const api = await createApiClient();
    const got = await api.get('/api/experiment-runs/does-not-exist');
    expect(got.row).toBeNull();
  });

  it('POST /api/experiment-runs without createdAt uses server timestamp', async () => {
    const api = await createApiClient();
    const run = {
      id: 'run-no-ts',
      participantId: '9',
      modalityOrder: ['touch.keypad'],
      trialSequence: [],
      // Intentionally omit createdAt
    };

    const created = await api.post('/api/experiment-runs', { run });
    expect(created.id).toBe('run-no-ts');

    const got = await api.get('/api/experiment-runs/run-no-ts');
    expect(got.row).toMatchObject({ id: 'run-no-ts', status: 'in_progress' });
    expect(got.row.createdAt).toBeTruthy();
    expect(typeof got.row.createdAt).toBe('string');
    expect(got.row.createdAt.length).toBeGreaterThan(0);
  });

  it('PATCH /api/experiment-runs/:id returns 404 for an unknown id', async () => {
    const api = await createApiClient();
    const response = await api.patchResponse('/api/experiment-runs/no-such-run', {
      status: 'complete',
      completedAt: '2026-06-30T11:00:00.000Z',
    });
    const body = await response.json();

    expect(response.status).toBe(404);
    expect(body).toMatchObject({ error: 'not_found' });
  });
});

function jsonRequest(method, body) {
  return {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  };
}
