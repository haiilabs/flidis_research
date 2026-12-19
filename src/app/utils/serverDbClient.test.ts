import { describe, expect, it } from 'vitest';
import { createServerDbClient, MAX_BATCH_ROWS, TRACKING_BUFFER_CAP } from './serverDbClient';
import type { TrackingSample } from './db';

describe('server DB client', () => {
  it('checks persistence status and revives session dates from the local API', async () => {
    const calls: Array<{ path: string; init: RequestInit }> = [];
    const fetchImpl: typeof fetch = async (url, init = {}) => {
      const path = new URL(String(url)).pathname;
      calls.push({ path, init });
      if (path === '/api/persistence/status') {
        return json({
          available: true,
          disabled: false,
          driver: 'local-sqlite',
          databasePath: 'data/flidis.sqlite',
          schemaVersion: 1,
          expectedSchemaVersion: 1,
          counts: { sessions: 1 },
        });
      }
      if (path === '/api/sessions' && init.method === 'POST') {
        return json({ id: 's1' }, 201);
      }
      if (path === '/api/sessions/s1') {
        return json({
          row: {
            id: 's1',
            createdAt: '2026-05-21T10:00:00.000Z',
            params: { sessionType: 'practice', interactionStyle: 'keypad' },
            summary: {
              endedAt: '2026-05-21T10:01:00.000Z',
              durationS: 60,
              outcome: 'completed',
            },
          },
        });
      }
      return json({ ok: false }, 404);
    };

    const client = createServerDbClient({
      baseUrl: 'http://127.0.0.1:8787/',
      fetchImpl,
      scheduleFlush: false,
    });

    await expect(client.checkPersistenceStatus()).resolves.toMatchObject({
      available: true,
      disabled: false,
      databasePath: 'data/flidis.sqlite',
    });
    await expect(client.createSession({
      sessionType: 'practice',
      interactionStyle: 'keypad',
    })).resolves.toBe('s1');

    const session = await client.getSession('s1');
    expect(session?.createdAt).toBeInstanceOf(Date);
    expect(session?.summary?.endedAt).toBeInstanceOf(Date);
    expect(calls.map(call => call.path)).toEqual([
      '/api/persistence/status',
      '/api/sessions',
      '/api/sessions/s1',
    ]);
  });

  it('flushes buffered high-volume tracking and pattern writes', async () => {
    const posted: Record<string, unknown> = {};
    const fetchImpl: typeof fetch = async (url, init = {}) => {
      const path = new URL(String(url)).pathname;
      posted[path] = JSON.parse(String(init.body ?? '{}'));
      return json({ inserted: 1 });
    };
    const client = createServerDbClient({ fetchImpl, scheduleFlush: false });

    client.logTracking('s1', { ...sample, t: 1.25, rmse: 2.5 });
    client.logPatternEntry('s1', {
      executionId: 'exec-1',
      patternId: 'touch.keypad',
      entry: {
        t: 1.5,
        kind: 'execution_commit',
        executionId: 'exec-1',
        payload: { digits: '123' },
        durationMs: 800,
      },
    });

    await client.flushTracking();

    expect(posted['/api/tracking/batch']).toMatchObject({
      rows: [{ sessionId: 's1', sample: { t: 1.25, rmse: 2.5 } }],
    });
    expect(posted['/api/pattern-log/batch']).toMatchObject({
      rows: [{
        sessionId: 's1',
        executionId: 'exec-1',
        patternId: 'touch.keypad',
        t: 1.5,
        kind: 'execution_commit',
      }],
    });
  });

  it('counts dropped rows when the tracking buffer overflows its cap and surfaces it in status', () => {
    const client = createServerDbClient({
      fetchImpl: async () => json({ inserted: 0 }),
      scheduleFlush: false,
    });
    // TRACKING_BUFFER_CAP is 200_000; push one past it so the oldest row is dropped.
    for (let i = 0; i < TRACKING_BUFFER_CAP + 1; i += 1) {
      client.logTracking('s1', { ...sample, t: i });
    }
    expect(client.getPersistenceStatus().bufferOverflows).toBe(1);
  });

  it('marks persistence unavailable when the local API cannot be reached', async () => {
    const client = createServerDbClient({
      fetchImpl: async () => {
        throw new TypeError('connection refused');
      },
      scheduleFlush: false,
    });

    await expect(client.checkPersistenceStatus()).resolves.toMatchObject({
      available: false,
      disabled: true,
      reason: 'server_unavailable',
    });
    await expect(client.createSession({
      sessionType: 'practice',
      interactionStyle: 'keypad',
    })).rejects.toThrow('connection refused');
    expect(client.getPersistenceStatus()).toMatchObject({
      available: false,
      disabled: true,
    });
  });


  it('rejects submitAssessmentResult when the local API write fails', async () => {
    const client = createServerDbClient({
      fetchImpl: async (url) => {
        const path = new URL(String(url)).pathname;
        if (path === '/api/assessments') return json({ error: 'db down' }, 500);
        return json({ ok: true });
      },
      scheduleFlush: false,
    });

    await expect(client.submitAssessmentResult('s1', {
      assessmentType: 'nasa-tlx',
      response: {} as any,
      completedAt: '2026-07-07T12:00:00.000Z',
      durationMs: 1,
    })).rejects.toThrow('db down');

    expect(client.getPersistenceStatus()).toMatchObject({
      available: false,
      disabled: true,
      reason: 'request_failed',
    });
  });

  it('does not finalise when buffered rows fail to drain', async () => {
    const paths: string[] = [];
    const client = createServerDbClient({
      fetchImpl: async (url) => {
        const path = new URL(String(url)).pathname;
        paths.push(path);
        if (path === '/api/tracking/batch') return json({ error: 'db down' }, 500);
        return json({ ok: true });
      },
      scheduleFlush: false,
    });

    client.logTracking('s1', { ...sample, t: 1 });

    await expect(client.finaliseSession('s1', {
      endedAt: new Date('2026-05-22T12:00:00.000Z'),
      durationS: 60,
      outcome: 'completed',
    })).rejects.toThrow('db down');

    expect(paths).toEqual(['/api/tracking/batch']);
    expect(client.getPersistenceStatus()).toMatchObject({
      available: false,
      disabled: true,
      reason: 'request_failed',
    });
  });

  it('finalise drains rows that arrive during an in-flight flush', async () => {
    // Reproduces the single-drain race: a sample buffered while the first
    // tracking POST is in flight must still be flushed before the summary PUT.
    const paths: string[] = [];
    let client!: ReturnType<typeof createServerDbClient>;
    let injected = false;
    const fetchImpl: typeof fetch = async (url) => {
      const path = new URL(String(url)).pathname;
      paths.push(path);
      if (path === '/api/tracking/batch' && !injected) {
        injected = true;
        client.logTracking('s1', { ...sample, t: 99 }); // late row, "during" the drain
      }
      return json({ inserted: 1 });
    };
    client = createServerDbClient({ fetchImpl, scheduleFlush: false });

    client.logTracking('s1', { ...sample, t: 1 });
    await client.finaliseSession('s1', {
      endedAt: new Date('2026-05-23T12:00:00.000Z'),
      durationS: 60,
      outcome: 'completed',
    });

    // Both the initial and the late-arriving row flush (two batches) before
    // the finalise PUT lands last.
    expect(paths.filter(p => p === '/api/tracking/batch')).toHaveLength(2);
    expect(paths[paths.length - 1]).toBe('/api/sessions/s1/finalise');
  });

  it('finalises without livelocking on a still-running gaze stream', async () => {
    // WebGazer keeps running across the session boundary (calibrate once,
    // capture many trials), so the gaze buffer is refilled even after the
    // scenario ends. The finalise drain must NOT loop until gaze is empty, or
    // the summary PUT never fires and the session reads back as outcome unknown.
    const paths: string[] = [];
    let injected = 0;
    let client!: ReturnType<typeof createServerDbClient>;
    const fetchImpl: typeof fetch = async (url) => {
      const path = new URL(String(url)).pathname;
      paths.push(path);
      // Each gaze flush "races" another live gaze sample in (bounded so a
      // regressed, gaze-gated loop terminates instead of hanging the suite).
      if (path === '/api/gaze/batch' && injected < 50) {
        injected += 1;
        client.logGaze('s1', { x: 1, y: 1, t: injected });
      }
      return json({ inserted: 1 });
    };
    client = createServerDbClient({ fetchImpl, scheduleFlush: false });

    client.logGaze('s1', { x: 0, y: 0, t: 0 });
    await client.finaliseSession('s1', {
      endedAt: new Date('2026-05-24T12:00:00.000Z'),
      durationS: 60,
      outcome: 'completed',
    });

    // The summary PUT lands despite gaze still arriving, and finalise did not
    // drain-loop on the gaze buffer (a couple of batches at most, not ~50).
    expect(paths).toContain('/api/sessions/s1/finalise');
    expect(paths.filter(p => p === '/api/gaze/batch').length).toBeLessThanOrEqual(3);
  });

  it('flushes buffered recognizer events and getRecognizerEvents reads them back', async () => {
    const posted: Record<string, unknown> = {};
    const fetchImpl: typeof fetch = async (url, init = {}) => {
      const path = new URL(String(url)).pathname;
      if (init.method === 'POST') posted[path] = JSON.parse(String(init.body ?? '{}'));
      if (path === '/api/sessions/s1/recognizer') {
        return json({ rows: [{ t: 1.5, event: 'result', phase: 'active', detail: { transcript: 'set altitude' } }] });
      }
      return json({ inserted: 1 });
    };
    const client = createServerDbClient({ fetchImpl, scheduleFlush: false });

    client.logRecognizerEvent('s1', { t: 1.5, event: 'result', phase: 'active', detail: { transcript: 'set altitude' } });
    await client.flushTracking();

    expect(posted['/api/recognizer/batch']).toMatchObject({
      rows: [{ sessionId: 's1', sample: { t: 1.5, event: 'result', phase: 'active' } }],
    });

    const rows = await client.getRecognizerEvents('s1');
    expect(rows).toEqual([{ t: 1.5, event: 'result', phase: 'active', detail: { transcript: 'set altitude' } }]);
  });

  it('finalises without livelocking on a still-running recognizer-event stream', async () => {
    // Mirrors the gaze livelock regression: recognizer events can keep arriving
    // (mic left on) after the scenario ends, so finalise must not drain-loop
    // waiting for the recognizer buffer to go empty.
    const paths: string[] = [];
    let injected = 0;
    let client!: ReturnType<typeof createServerDbClient>;
    const fetchImpl: typeof fetch = async (url) => {
      const path = new URL(String(url)).pathname;
      paths.push(path);
      if (path === '/api/recognizer/batch' && injected < 50) {
        injected += 1;
        client.logRecognizerEvent('s1', { t: injected, event: 'result', phase: 'active' });
      }
      return json({ inserted: 1 });
    };
    client = createServerDbClient({ fetchImpl, scheduleFlush: false });

    client.logRecognizerEvent('s1', { t: 0, event: 'start', phase: 'standby' });
    await client.finaliseSession('s1', {
      endedAt: new Date('2026-05-24T12:00:00.000Z'),
      durationS: 60,
      outcome: 'completed',
    });

    expect(paths).toContain('/api/sessions/s1/finalise');
    expect(paths.filter(p => p === '/api/recognizer/batch').length).toBeLessThanOrEqual(3);
  });

  it('preserves the buffer-overflow count after a subsequent request failure', async () => {
    let failNext = false;
    const fetchImpl: typeof fetch = async () => {
      if (failNext) throw new TypeError('connection refused');
      return json({ inserted: 0 });
    };
    const client = createServerDbClient({ fetchImpl, scheduleFlush: false });

    for (let i = 0; i < TRACKING_BUFFER_CAP + 1; i += 1) client.logTracking('s1', { ...sample, t: i });
    expect(client.getPersistenceStatus().bufferOverflows).toBe(1);

    failNext = true;
    await expect(client.createSession({
      sessionType: 'practice',
      interactionStyle: 'keypad',
    })).rejects.toThrow('connection refused');

    // A failure rebuilds status; the dropped-row count must survive it.
    expect(client.getPersistenceStatus()).toMatchObject({
      available: false,
      disabled: true,
      bufferOverflows: 1,
    });
  });

  // ---------------------------------------------------------------------------
  // Strict read mode — distinguish a failed read from genuinely-missing data (4d)
  // ---------------------------------------------------------------------------

  describe('strict read mode', () => {
    it('getTrackingSamples: default swallows a read failure to [], { strict } re-throws', async () => {
      const fetchImpl: typeof fetch = async (url) => {
        const path = new URL(String(url)).pathname;
        if (path.endsWith('/tracking')) throw new TypeError('connection refused');
        return json({ rows: [] });
      };
      const client = createServerDbClient({ fetchImpl, scheduleFlush: false });

      // Default (no opts): existing /results behaviour — swallow to [].
      await expect(client.getTrackingSamples('s1')).resolves.toEqual([]);
      // Strict: surface the failure so the caller can mark read_error.
      await expect(client.getTrackingSamples('s1', { strict: true })).rejects.toThrow('connection refused');
    });

    it('the other four checklist reads also re-throw under { strict } but swallow by default', async () => {
      const fetchImpl: typeof fetch = async () => {
        throw new TypeError('connection refused');
      };
      const client = createServerDbClient({ fetchImpl, scheduleFlush: false });

      await expect(client.getDataEntries('s1')).resolves.toEqual([]);
      await expect(client.getDataEntries('s1', { strict: true })).rejects.toThrow('connection refused');

      await expect(client.getTaskIntervals('s1')).resolves.toEqual([]);
      await expect(client.getTaskIntervals('s1', { strict: true })).rejects.toThrow('connection refused');

      await expect(client.getGazeSamples('s1')).resolves.toEqual([]);
      await expect(client.getGazeSamples('s1', { strict: true })).rejects.toThrow('connection refused');

      await expect(client.getAssessmentResults('s1')).resolves.toEqual([]);
      await expect(client.getAssessmentResults('s1', { strict: true })).rejects.toThrow('connection refused');
    });

    it('{ strict } does NOT throw on a successful read', async () => {
      const fetchImpl: typeof fetch = async () => json({ rows: [] });
      const client = createServerDbClient({ fetchImpl, scheduleFlush: false });
      await expect(client.getTrackingSamples('s1', { strict: true })).resolves.toEqual([]);
    });
  });

  // ---------------------------------------------------------------------------
  // Revive boundary validation — JSON parse hardening (feat/data-integrity-hardening)
  // ---------------------------------------------------------------------------

  describe('revive boundary — session', () => {
    it('revives a well-formed session row: dates become Date instances, other fields preserved', async () => {
      const fetchImpl: typeof fetch = async (url) => {
        const path = new URL(String(url)).pathname;
        if (path === '/api/sessions/s-good') {
          return json({
            row: {
              id: 's-good',
              createdAt: '2026-05-21T10:00:00.000Z',
              params: { sessionType: 'regulator', interactionStyle: 'joystick' },
              summary: {
                endedAt: '2026-05-21T10:05:00.000Z',
                durationS: 300,
                outcome: 'completed',
              },
            },
          });
        }
        return json({ row: null });
      };
      const client = createServerDbClient({ fetchImpl, scheduleFlush: false });
      const session = await client.getSession('s-good');
      expect(session).toBeDefined();
      expect(session?.createdAt).toBeInstanceOf(Date);
      expect(session?.createdAt.toISOString()).toBe('2026-05-21T10:00:00.000Z');
      expect(session?.summary?.endedAt).toBeInstanceOf(Date);
      expect(session?.summary?.endedAt.toISOString()).toBe('2026-05-21T10:05:00.000Z');
      expect(session?.id).toBe('s-good');
      expect(session?.params).toMatchObject({ sessionType: 'regulator', interactionStyle: 'joystick' });
      expect(session?.summary?.durationS).toBe(300);
    });

    it('revives a session row without summary: createdAt is a Date, summary is undefined', async () => {
      const fetchImpl: typeof fetch = async (url) => {
        const path = new URL(String(url)).pathname;
        if (path === '/api/sessions/s-nosummary') {
          return json({
            row: {
              id: 's-nosummary',
              createdAt: '2026-05-22T08:00:00.000Z',
              params: { sessionType: 'practice', interactionStyle: 'keypad' },
            },
          });
        }
        return json({ row: null });
      };
      const client = createServerDbClient({ fetchImpl, scheduleFlush: false });
      const session = await client.getSession('s-nosummary');
      expect(session?.createdAt).toBeInstanceOf(Date);
      expect(session?.summary).toBeUndefined();
    });

    it('throws a descriptive error (mentioning "createdAt" and "session") when createdAt is missing', async () => {
      const fetchImpl: typeof fetch = async (url) => {
        const path = new URL(String(url)).pathname;
        if (path === '/api/sessions/s-bad') {
          return json({
            row: {
              id: 's-bad',
              // createdAt intentionally omitted
              params: { sessionType: 'regulator', interactionStyle: 'joystick' },
            },
          });
        }
        return json({ row: null });
      };
      const client = createServerDbClient({ fetchImpl, scheduleFlush: false });
      await expect(client.getSession('s-bad')).rejects.toThrow(/createdAt/);
      await expect(client.getSession('s-bad')).rejects.toThrow(/session/i);
    });

    it('throws a descriptive error when createdAt is an unparseable string', async () => {
      const fetchImpl: typeof fetch = async (url) => {
        const path = new URL(String(url)).pathname;
        if (path === '/api/sessions/s-baddate') {
          return json({
            row: {
              id: 's-baddate',
              createdAt: 'not-a-date',
              params: { sessionType: 'regulator', interactionStyle: 'joystick' },
            },
          });
        }
        return json({ row: null });
      };
      const client = createServerDbClient({ fetchImpl, scheduleFlush: false });
      await expect(client.getSession('s-baddate')).rejects.toThrow(/createdAt/);
      await expect(client.getSession('s-baddate')).rejects.toThrow(/session/i);
    });

    it('throws a descriptive error when summary.endedAt is missing', async () => {
      const fetchImpl: typeof fetch = async (url) => {
        const path = new URL(String(url)).pathname;
        if (path === '/api/sessions/s-noended') {
          return json({
            row: {
              id: 's-noended',
              createdAt: '2026-05-21T10:00:00.000Z',
              params: { sessionType: 'regulator', interactionStyle: 'joystick' },
              summary: {
                // endedAt intentionally omitted
                durationS: 60,
                outcome: 'completed',
              },
            },
          });
        }
        return json({ row: null });
      };
      const client = createServerDbClient({ fetchImpl, scheduleFlush: false });
      await expect(client.getSession('s-noended')).rejects.toThrow(/endedAt/);
      await expect(client.getSession('s-noended')).rejects.toThrow(/session/i);
    });

    it('throws a descriptive error when the row itself is not an object', async () => {
      const fetchImpl: typeof fetch = async (url) => {
        const path = new URL(String(url)).pathname;
        if (path === '/api/sessions/s-null') {
          // Server returns a non-null but non-object row value
          return json({ row: 'corrupted' });
        }
        return json({ row: null });
      };
      const client = createServerDbClient({ fetchImpl, scheduleFlush: false });
      await expect(client.getSession('s-null')).rejects.toThrow(/session/i);
    });

    it('revives multiple session rows via listSessions and throws on malformed rows', async () => {
      const goodRow = {
        id: 's1',
        createdAt: '2026-05-21T10:00:00.000Z',
        params: { sessionType: 'regulator', interactionStyle: 'joystick' },
      };
      const badRow = {
        id: 's2',
        // createdAt missing
        params: { sessionType: 'regulator', interactionStyle: 'joystick' },
      };
      const fetchImpl: typeof fetch = async () => json({ rows: [goodRow, badRow] });
      const client = createServerDbClient({ fetchImpl, scheduleFlush: false });
      await expect(client.listSessions()).rejects.toThrow(/createdAt/);
    });
  });

  // ---------------------------------------------------------------------------
  // Experiment-run methods (Task 5)
  // ---------------------------------------------------------------------------

  describe('experiment-run methods', () => {
    const baseRun = {
      id: 'run-1',
      participantId: 'p-001',
      modalityOrder: ['voice', 'gaze'],
      trialSequence: [
        {
          trialIndex: 0,
          modalityId: null,
          scenarioId: 'sc-baseline-low',
          scenarioType: 'baseline' as const,
          load: 'low' as const,
        },
      ],
      createdAt: '2026-06-30T09:00:00.000Z',
    };

    it('createExperimentRun POSTs to /api/experiment-runs and returns run.id', async () => {
      const calls: Array<{ path: string; method: string; body: unknown }> = [];
      const fetchImpl: typeof fetch = async (url, init = {}) => {
        const path = new URL(String(url)).pathname;
        calls.push({ path, method: init.method ?? 'GET', body: JSON.parse(String(init.body ?? '{}')) });
        return json({ ok: true }, 201);
      };
      const client = createServerDbClient({ fetchImpl, scheduleFlush: false });

      const id = await client.createExperimentRun(baseRun);

      expect(id).toBe('run-1');
      expect(calls).toHaveLength(1);
      expect(calls[0].path).toBe('/api/experiment-runs');
      expect(calls[0].method).toBe('POST');
      expect(calls[0].body).toMatchObject({ run: baseRun });
    });

    it('getExperimentRun GETs /api/experiment-runs/:id and returns the row', async () => {
      const storedRun = {
        id: 'run-1',
        participantId: 'p-001',
        status: 'in_progress',
        modalityOrder: ['voice', 'gaze'],
        trialSequence: [],
        ranking: null,
        createdAt: '2026-06-30T09:00:00.000Z',
        completedAt: null,
      };
      const fetchImpl: typeof fetch = async (url) => {
        const path = new URL(String(url)).pathname;
        if (path === '/api/experiment-runs/run-1') return json({ row: storedRun });
        return json({ row: null });
      };
      const client = createServerDbClient({ fetchImpl, scheduleFlush: false });

      const run = await client.getExperimentRun('run-1');
      expect(run).toMatchObject({ id: 'run-1', status: 'in_progress', participantId: 'p-001' });
    });

    it('getExperimentRun returns null when row is null', async () => {
      const fetchImpl: typeof fetch = async () => json({ row: null });
      const client = createServerDbClient({ fetchImpl, scheduleFlush: false });

      const run = await client.getExperimentRun('nonexistent');
      expect(run).toBeNull();
    });

    it('updateExperimentRun PATCHes /api/experiment-runs/:id with the patch body', async () => {
      const calls: Array<{ path: string; method: string; body: unknown }> = [];
      const fetchImpl: typeof fetch = async (url, init = {}) => {
        const path = new URL(String(url)).pathname;
        calls.push({ path, method: init.method ?? 'GET', body: JSON.parse(String(init.body ?? '{}')) });
        return json({});
      };
      const client = createServerDbClient({ fetchImpl, scheduleFlush: false });

      await client.updateExperimentRun('run-1', {
        status: 'complete',
        completedAt: '2026-06-30T10:00:00.000Z',
      });

      expect(calls).toHaveLength(1);
      expect(calls[0].path).toBe('/api/experiment-runs/run-1');
      expect(calls[0].method).toBe('PATCH');
      expect(calls[0].body).toMatchObject({ status: 'complete', completedAt: '2026-06-30T10:00:00.000Z' });
    });

    it('updateExperimentRun throws on a 404 without flipping persistence offline', async () => {
      const statuses: Array<{ disabled: boolean }> = [];
      const fetchImpl: typeof fetch = async () =>
        json({ error: 'not_found', message: 'Experiment run not found' }, 404);
      const client = createServerDbClient({ fetchImpl, scheduleFlush: false });
      client.subscribePersistenceStatus(s => statuses.push({ disabled: s.disabled }));

      await expect(
        client.updateExperimentRun('missing', { status: 'complete' }),
      ).rejects.toThrow(/not found/i);

      // A logical not-found must NOT mark persistence offline.
      expect(statuses.every(s => s.disabled === false)).toBe(true);
    });

    it('listInProgressExperimentRuns GETs /api/experiment-runs?status=in_progress and returns rows', async () => {
      const rows = [
        {
          id: 'run-1',
          participantId: 'p-001',
          status: 'in_progress',
          modalityOrder: ['voice'],
          trialSequence: [],
          ranking: null,
          createdAt: '2026-06-30T09:00:00.000Z',
          completedAt: null,
        },
      ];
      const calls: Array<{ url: string }> = [];
      const fetchImpl: typeof fetch = async (url) => {
        calls.push({ url: String(url) });
        return json({ rows });
      };
      const client = createServerDbClient({ fetchImpl, scheduleFlush: false });

      const result = await client.listInProgressExperimentRuns();

      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({ id: 'run-1', status: 'in_progress' });
      expect(calls[0].url).toContain('/api/experiment-runs');
      expect(calls[0].url).toContain('status=in_progress');
    });
  });

  describe('revive boundary — scenario', () => {
    it('revives a well-formed scenario row: dates become Date instances, other fields preserved', async () => {
      const fetchImpl: typeof fetch = async (url) => {
        const path = new URL(String(url)).pathname;
        if (path === '/api/scenarios/sc-good') {
          return json({
            row: {
              id: 'sc-good',
              createdAt: '2026-05-20T09:00:00.000Z',
              lastModifiedAt: '2026-05-20T09:30:00.000Z',
              params: { title: 'Test scenario' },
            },
          });
        }
        return json({ row: null });
      };
      const client = createServerDbClient({ fetchImpl, scheduleFlush: false });
      const scenario = await client.getScenario('sc-good');
      expect(scenario).toBeDefined();
      expect(scenario?.createdAt).toBeInstanceOf(Date);
      expect(scenario?.createdAt.toISOString()).toBe('2026-05-20T09:00:00.000Z');
      expect(scenario?.lastModifiedAt).toBeInstanceOf(Date);
      expect(scenario?.lastModifiedAt.toISOString()).toBe('2026-05-20T09:30:00.000Z');
      expect(scenario?.id).toBe('sc-good');
    });

    it('throws a descriptive error (mentioning "createdAt" and "scenario") when createdAt is missing', async () => {
      const fetchImpl: typeof fetch = async (url) => {
        const path = new URL(String(url)).pathname;
        if (path === '/api/scenarios/sc-bad') {
          return json({
            row: {
              id: 'sc-bad',
              // createdAt intentionally omitted
              lastModifiedAt: '2026-05-20T09:30:00.000Z',
              params: { title: 'Bad scenario' },
            },
          });
        }
        return json({ row: null });
      };
      const client = createServerDbClient({ fetchImpl, scheduleFlush: false });
      await expect(client.getScenario('sc-bad')).rejects.toThrow(/createdAt/);
      await expect(client.getScenario('sc-bad')).rejects.toThrow(/scenario/i);
    });

    it('throws a descriptive error when lastModifiedAt is missing', async () => {
      const fetchImpl: typeof fetch = async (url) => {
        const path = new URL(String(url)).pathname;
        if (path === '/api/scenarios/sc-nolm') {
          return json({
            row: {
              id: 'sc-nolm',
              createdAt: '2026-05-20T09:00:00.000Z',
              // lastModifiedAt intentionally omitted
              params: { title: 'Scenario without lastModifiedAt' },
            },
          });
        }
        return json({ row: null });
      };
      const client = createServerDbClient({ fetchImpl, scheduleFlush: false });
      await expect(client.getScenario('sc-nolm')).rejects.toThrow(/lastModifiedAt/);
      await expect(client.getScenario('sc-nolm')).rejects.toThrow(/scenario/i);
    });

    it('throws a descriptive error when lastModifiedAt is an unparseable string', async () => {
      const fetchImpl: typeof fetch = async (url) => {
        const path = new URL(String(url)).pathname;
        if (path === '/api/scenarios/sc-badlm') {
          return json({
            row: {
              id: 'sc-badlm',
              createdAt: '2026-05-20T09:00:00.000Z',
              lastModifiedAt: 'not-a-date',
              params: { title: 'Scenario with bad lastModifiedAt' },
            },
          });
        }
        return json({ row: null });
      };
      const client = createServerDbClient({ fetchImpl, scheduleFlush: false });
      await expect(client.getScenario('sc-badlm')).rejects.toThrow(/lastModifiedAt/);
      await expect(client.getScenario('sc-badlm')).rejects.toThrow(/scenario/i);
    });

    it('revives multiple scenario rows via listScenarios and throws on malformed rows', async () => {
      const goodRow = {
        id: 'sc1',
        createdAt: '2026-05-20T09:00:00.000Z',
        lastModifiedAt: '2026-05-20T09:30:00.000Z',
        params: { title: 'Good' },
      };
      const badRow = {
        id: 'sc2',
        createdAt: '2026-05-20T09:00:00.000Z',
        // lastModifiedAt missing
        params: { title: 'Bad' },
      };
      const fetchImpl: typeof fetch = async () => json({ rows: [goodRow, badRow] });
      const client = createServerDbClient({ fetchImpl, scheduleFlush: false });
      await expect(client.listScenarios()).rejects.toThrow(/lastModifiedAt/);
    });
  });

  describe('batch chunking and transient event retries', () => {
    it('chunks large tracking drains under MAX_BATCH_ROWS per POST', async () => {
      const batchSizes: number[] = [];
      const fetchImpl: typeof fetch = async (url, init = {}) => {
        const path = new URL(String(url)).pathname;
        if (path === '/api/tracking/batch') {
          const body = JSON.parse(String(init.body ?? '{}')) as { rows: unknown[] };
          batchSizes.push(body.rows.length);
          return json({ inserted: body.rows.length });
        }
        return json({ ok: true });
      };
      const client = createServerDbClient({ fetchImpl, scheduleFlush: false });
      const total = MAX_BATCH_ROWS + 250;
      for (let i = 0; i < total; i += 1) {
        client.logTracking('s1', { ...sample, t: i / 60 });
      }
      await client.flushTracking();
      expect(batchSizes).toEqual([MAX_BATCH_ROWS, 250]);
    });

    it('queues failed logDataEntry and logTaskInterval writes and retries them before finalise', async () => {
      let dataEntryAttempts = 0;
      let taskIntervalAttempts = 0;
      const paths: string[] = [];
      const fetchImpl: typeof fetch = async (url) => {
        const path = new URL(String(url)).pathname;
        paths.push(path);
        if (path === '/api/data-entries') {
          dataEntryAttempts += 1;
          if (dataEntryAttempts === 1) return json({ error: 'transient' }, 503);
          return json({ ok: true });
        }
        if (path === '/api/task-intervals') {
          taskIntervalAttempts += 1;
          if (taskIntervalAttempts === 1) return json({ error: 'transient' }, 503);
          return json({ ok: true });
        }
        return json({ ok: true });
      };
      const client = createServerDbClient({ fetchImpl, scheduleFlush: false });

      await client.logDataEntry('s1', {
        mode: 'IAS',
        valueBefore: 200,
        valueEntered: 250,
        valueAfter: 250,
        isValid: true,
        isConfirmed: true,
        tModeSelect: 10,
        tEntryStart: 10.5,
        tConfirm: 12,
        tFeedback: 12,
        timeToEntryMs: 500,
        timeToConfirmMs: 1500,
        rmseAtEntry: 1,
        rmseAtConfirm: 1.5,
        pitchAtConfirm: 0,
        rollAtConfirm: 0,
        inputMethod: 'keypad',
      });
      await client.logTaskInterval('s1', {
        t: 30,
        eventType: 'callout_issued',
        calloutId: 'slot-1-ias',
      });
      expect(dataEntryAttempts).toBe(1);
      expect(taskIntervalAttempts).toBe(1);

      await client.finaliseSession('s1', {
        endedAt: new Date('2026-05-25T12:00:00.000Z'),
        durationS: 60,
        outcome: 'completed',
      });

      expect(dataEntryAttempts).toBe(2);
      expect(taskIntervalAttempts).toBe(2);
      expect(paths[paths.length - 1]).toBe('/api/sessions/s1/finalise');
    });
  });
});

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const sample: TrackingSample = {
  t: 0,
  dt: 1 / 60,
  pitch: 0,
  roll: 0,
  targetPitch: 0,
  targetRoll: 0,
  pitchError: 0,
  rollError: 0,
  rmse: 0,
  nrmse: 0,
  userDx: 0,
  userDy: 0,
  stickX: 0,
  stickY: 0,
  controlEffort: 0,
  ecs: 0,
  dcContrib: 0,
  ceContrib: 0,
  ecsDcSumTotal: 0,
  ecsCeSumTotal: 0,
  fadeFactor: 1,
  accumulatorsActive: 1,
  trackingStatus: 'running',
  isAuto: false,
  sensitivity: 1,
};
