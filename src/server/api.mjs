import { randomUUID } from 'node:crypto';

const MAX_INDEXEDDB_NUMBER = Number.MAX_VALUE;
const MIN_INDEXEDDB_NUMBER = -Number.MAX_VALUE;

// 16 MB caps a worst-case tracking batch (180 s session × 60 Hz × ~200 B per
// row ≈ 2.2 MB) with ~7× headroom. Larger requests are almost certainly a
// runaway client.
export const MAX_BODY_BYTES = 16 * 1024 * 1024;

export class PayloadTooLargeError extends Error {
  constructor(limit) {
    super(`request body exceeds ${limit} bytes`);
    this.name = 'PayloadTooLargeError';
    this.limit = limit;
  }
}

export async function handleApiRequest(req, url, dbHandle) {
  const db = dbHandle.db;

  if (req.method === 'POST' && url.pathname === '/api/sessions') {
    const { params } = await readJson(req);
    const id = createId();
    const createdAt = new Date().toISOString();
    db.prepare('INSERT INTO sessions (id, created_at, params_json) VALUES (?, ?, ?)')
      .run(id, createdAt, toJson(params ?? {}));
    return { status: 201, body: { id, row: sessionRow({ id, created_at: createdAt, params_json: toJson(params ?? {}) }) } };
  }

  if (req.method === 'GET' && url.pathname === '/api/sessions') {
    const rows = db.prepare('SELECT * FROM sessions ORDER BY created_at DESC').all().map(sessionRow);
    return { status: 200, body: { rows } };
  }

  const sessionMatch = url.pathname.match(/^\/api\/sessions\/([^/]+)$/);
  if (req.method === 'GET' && sessionMatch) {
    const row = db.prepare('SELECT * FROM sessions WHERE id = ?').get(decodeURIComponent(sessionMatch[1]));
    return { status: 200, body: { row: row ? sessionRow(row) : null } };
  }

  const finaliseMatch = url.pathname.match(/^\/api\/sessions\/([^/]+)\/finalise$/);
  if (req.method === 'PUT' && finaliseMatch) {
    const { summary } = await readJson(req);
    const result = db.prepare('UPDATE sessions SET summary_json = ? WHERE id = ?')
      .run(toJson(summary ?? {}), decodeURIComponent(finaliseMatch[1]));
    if (result.changes === 0) {
      return { status: 404, body: { error: 'not_found', message: 'Session not found' } };
    }
    return { status: 200, body: { ok: true } };
  }

  if (req.method === 'POST' && url.pathname === '/api/sessions/orphan-open') {
    const body = await readJson(req);
    const endedAt = body.endedAt ?? new Date().toISOString();
    const rows = db.prepare('SELECT * FROM sessions WHERE summary_json IS NULL').all();
    const update = db.prepare('UPDATE sessions SET summary_json = ? WHERE id = ?');
    withTransaction(db, () => {
      for (const row of rows) {
        const createdAtMs = Date.parse(row.created_at);
        const endedAtMs = Date.parse(endedAt);
        update.run(toJson({
          endedAt,
          durationS: Number.isFinite(createdAtMs) && Number.isFinite(endedAtMs)
            ? Math.max(0, (endedAtMs - createdAtMs) / 1000)
            : 0,
          outcome: 'orphaned',
        }), row.id);
      }
    });
    return { status: 200, body: { updated: rows.length } };
  }

  if (req.method === 'POST' && url.pathname === '/api/tracking/batch') {
    const { rows = [] } = await readJson(req);
    const insert = db.prepare('INSERT INTO tracking_samples (session_id, t, sample_json) VALUES (?, ?, ?)');
    withTransaction(db, () => {
      for (const row of rows) insert.run(row.sessionId, row.sample?.t ?? 0, toJson(row.sample ?? {}));
    });
    return { status: 200, body: { inserted: rows.length } };
  }

  const trackingMatch = url.pathname.match(/^\/api\/sessions\/([^/]+)\/tracking$/);
  if (req.method === 'GET' && trackingMatch) {
    const rows = db.prepare('SELECT sample_json FROM tracking_samples WHERE session_id = ? ORDER BY t ASC, id ASC')
      .all(decodeURIComponent(trackingMatch[1]))
      .map(row => fromJson(row.sample_json));
    return { status: 200, body: { rows } };
  }

  if (req.method === 'POST' && url.pathname === '/api/gaze/batch') {
    const { rows = [] } = await readJson(req);
    const insert = db.prepare('INSERT INTO gaze_samples (session_id, t, sample_json) VALUES (?, ?, ?)');
    withTransaction(db, () => {
      for (const row of rows) insert.run(row.sessionId, row.sample?.t ?? 0, toJson(row.sample ?? {}));
    });
    return { status: 200, body: { inserted: rows.length } };
  }

  const gazeMatch = url.pathname.match(/^\/api\/sessions\/([^/]+)\/gaze$/);
  if (req.method === 'GET' && gazeMatch) {
    const rows = db.prepare('SELECT sample_json FROM gaze_samples WHERE session_id = ? ORDER BY t ASC, id ASC')
      .all(decodeURIComponent(gazeMatch[1]))
      .map(row => fromJson(row.sample_json));
    return { status: 200, body: { rows } };
  }

  if (req.method === 'POST' && url.pathname === '/api/recognizer/batch') {
    const { rows = [] } = await readJson(req);
    const insert = db.prepare('INSERT INTO recognizer_events (session_id, t, event_json) VALUES (?, ?, ?)');
    withTransaction(db, () => {
      for (const row of rows) insert.run(row.sessionId, row.sample?.t ?? 0, toJson(row.sample ?? {}));
    });
    return { status: 200, body: { inserted: rows.length } };
  }

  const recognizerMatch = url.pathname.match(/^\/api\/sessions\/([^/]+)\/recognizer$/);
  if (req.method === 'GET' && recognizerMatch) {
    const rows = db.prepare('SELECT event_json FROM recognizer_events WHERE session_id = ? ORDER BY t ASC, id ASC')
      .all(decodeURIComponent(recognizerMatch[1]))
      .map(row => fromJson(row.event_json));
    return { status: 200, body: { rows } };
  }

  if (req.method === 'POST' && url.pathname === '/api/data-entries') {
    const { sessionId, event } = await readJson(req);
    db.prepare('INSERT INTO data_entries (session_id, t_confirm, event_json) VALUES (?, ?, ?)')
      .run(sessionId, event?.tConfirm ?? null, toJson(event ?? {}));
    return { status: 201, body: { ok: true } };
  }

  const dataEntriesMatch = url.pathname.match(/^\/api\/sessions\/([^/]+)\/data-entries$/);
  if (req.method === 'GET' && dataEntriesMatch) {
    const rows = db.prepare('SELECT event_json FROM data_entries WHERE session_id = ? ORDER BY t_confirm ASC, id ASC')
      .all(decodeURIComponent(dataEntriesMatch[1]))
      .map(row => fromJson(row.event_json));
    return { status: 200, body: { rows } };
  }

  if (req.method === 'POST' && url.pathname === '/api/task-intervals') {
    const { sessionId, event } = await readJson(req);
    db.prepare('INSERT INTO task_intervals (session_id, t, event_type, callout_id, event_json) VALUES (?, ?, ?, ?, ?)')
      .run(sessionId, event?.t ?? 0, event?.eventType ?? '', event?.calloutId ?? null, toJson(event ?? {}));
    return { status: 201, body: { ok: true } };
  }

  const intervalsMatch = url.pathname.match(/^\/api\/sessions\/([^/]+)\/task-intervals$/);
  if (req.method === 'GET' && intervalsMatch) {
    const rows = db.prepare('SELECT event_json FROM task_intervals WHERE session_id = ? ORDER BY t ASC, id ASC')
      .all(decodeURIComponent(intervalsMatch[1]))
      .map(row => fromJson(row.event_json));
    return { status: 200, body: { rows } };
  }

  if (req.method === 'POST' && url.pathname === '/api/assessments') {
    const { sessionId, result } = await readJson(req);
    db.prepare('INSERT INTO assessments (session_id, assessment_type, completed_at, result_json) VALUES (?, ?, ?, ?)')
      .run(sessionId, result?.assessmentType ?? '', result?.completedAt ?? new Date().toISOString(), toJson(result ?? {}));
    return { status: 201, body: { ok: true } };
  }

  const assessmentsMatch = url.pathname.match(/^\/api\/sessions\/([^/]+)\/assessments$/);
  if (req.method === 'GET' && assessmentsMatch) {
    const rows = db.prepare('SELECT result_json FROM assessments WHERE session_id = ? ORDER BY id ASC')
      .all(decodeURIComponent(assessmentsMatch[1]))
      .map(row => fromJson(row.result_json));
    return { status: 200, body: { rows } };
  }

  if (req.method === 'POST' && url.pathname === '/api/pattern-log/batch') {
    const { rows = [] } = await readJson(req);
    const insert = db.prepare(`
      INSERT INTO pattern_log_entries (session_id, execution_id, pattern_id, t, kind, entry_json)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    withTransaction(db, () => {
      for (const row of rows) {
        insert.run(row.sessionId, row.executionId, row.patternId, row.t, row.kind, toJson(row.entry ?? {}));
      }
    });
    return { status: 200, body: { inserted: rows.length } };
  }

  if (req.method === 'GET' && url.pathname === '/api/pattern-log') {
    return { status: 200, body: { rows: queryPatternLog(db, url.searchParams) } };
  }

  if (req.method === 'GET' && url.pathname === '/api/scenarios') {
    const rows = db.prepare('SELECT * FROM scenarios ORDER BY last_modified_at DESC').all().map(scenarioRow);
    return { status: 200, body: { rows } };
  }

  const scenarioMatch = url.pathname.match(/^\/api\/scenarios\/([^/]+)$/);
  if (scenarioMatch) {
    const id = decodeURIComponent(scenarioMatch[1]);
    if (req.method === 'GET') {
      const row = db.prepare('SELECT * FROM scenarios WHERE id = ?').get(id);
      return { status: 200, body: { row: row ? scenarioRow(row) : null } };
    }
    if (req.method === 'PUT') {
      const { params } = await readJson(req);
      const now = new Date().toISOString();
      const existing = db.prepare('SELECT created_at FROM scenarios WHERE id = ?').get(id);
      db.prepare(`
        INSERT INTO scenarios (id, created_at, last_modified_at, params_json)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET last_modified_at = excluded.last_modified_at, params_json = excluded.params_json
      `).run(id, existing?.created_at ?? now, now, toJson(params ?? {}));
      return { status: 200, body: { ok: true } };
    }
    if (req.method === 'DELETE') {
      db.prepare('DELETE FROM scenarios WHERE id = ?').run(id);
      return { status: 200, body: { ok: true } };
    }
  }

  // ── Experiment runs ────────────────────────────────────────────────
  if (req.method === 'POST' && url.pathname === '/api/experiment-runs') {
    const { run } = await readJson(req);
    const createdAt = run.createdAt ?? new Date().toISOString();
    db.prepare(`INSERT INTO experiment_runs
      (id, participant_id, status, modality_order_json, trial_sequence_json, ranking_json, created_at, completed_at)
      VALUES (?, ?, 'in_progress', ?, ?, NULL, ?, NULL)`)
      .run(run.id, String(run.participantId), JSON.stringify(run.modalityOrder), JSON.stringify(run.trialSequence), createdAt);
    return { status: 201, body: { id: run.id } };
  }

  if (req.method === 'GET' && url.pathname === '/api/experiment-runs') {
    const status = url.searchParams.get('status');
    const rows = (status
      ? db.prepare('SELECT * FROM experiment_runs WHERE status = ? ORDER BY created_at DESC').all(status)
      : db.prepare('SELECT * FROM experiment_runs ORDER BY created_at DESC').all()
    ).map(experimentRunRow);
    return { status: 200, body: { rows } };
  }

  const runMatch = url.pathname.match(/^\/api\/experiment-runs\/([^/]+)$/);
  if (runMatch) {
    const id = decodeURIComponent(runMatch[1]);
    if (req.method === 'GET') {
      const row = db.prepare('SELECT * FROM experiment_runs WHERE id = ?').get(id);
      return { status: 200, body: { row: row ? experimentRunRow(row) : null } };
    }
    if (req.method === 'PATCH') {
      const patchBody = await readJson(req);
      // Fail closed on an unknown run id so a misrouted PATCH can't silently
      // no-op (an UPDATE matching zero rows reports success otherwise).
      const exists = db.prepare('SELECT 1 FROM experiment_runs WHERE id = ?').get(id);
      if (!exists) {
        return { status: 404, body: { error: 'not_found', message: 'Experiment run not found' } };
      }
      if (patchBody.status !== undefined)      db.prepare('UPDATE experiment_runs SET status = ? WHERE id = ?').run(patchBody.status, id);
      if (patchBody.ranking !== undefined)     db.prepare('UPDATE experiment_runs SET ranking_json = ? WHERE id = ?').run(JSON.stringify(patchBody.ranking), id);
      if (patchBody.completedAt !== undefined) db.prepare('UPDATE experiment_runs SET completed_at = ? WHERE id = ?').run(patchBody.completedAt, id);
      return { status: 200, body: { ok: true } };
    }
  }

  return null;
}

function queryPatternLog(db, params) {
  const clauses = [];
  const values = [];
  if (params.has('sessionId')) {
    clauses.push('session_id = ?');
    values.push(params.get('sessionId'));
  }
  if (params.has('patternId')) {
    clauses.push('pattern_id = ?');
    values.push(params.get('patternId'));
  }
  if (params.has('kind')) {
    clauses.push('kind = ?');
    values.push(params.get('kind'));
  }
  if (params.has('tFrom')) {
    clauses.push('t >= ?');
    values.push(Number(params.get('tFrom') ?? MIN_INDEXEDDB_NUMBER));
  }
  if (params.has('tTo')) {
    clauses.push('t <= ?');
    values.push(Number(params.get('tTo') ?? MAX_INDEXEDDB_NUMBER));
  }
  const limit = params.has('limit') ? Math.max(0, Math.floor(Number(params.get('limit')))) : null;
  const sql = [
    'SELECT * FROM pattern_log_entries',
    clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '',
    'ORDER BY t ASC, id ASC',
    limit === null ? '' : 'LIMIT ?',
  ].filter(Boolean).join(' ');
  if (limit !== null) values.push(limit);
  return db.prepare(sql).all(...values).map(patternLogRow);
}

export async function readJson(req, { maxBytes = MAX_BODY_BYTES } = {}) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      // Drain the rest of the stream so the socket can close cleanly,
      // then bail. We do not append further chunks to keep memory bounded.
      req.resume();
      throw new PayloadTooLargeError(maxBytes);
    }
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (!text) return {};
  return JSON.parse(text);
}

function withTransaction(db, fn) {
  db.exec('BEGIN;');
  try {
    fn();
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

function sessionRow(row) {
  return {
    id: row.id,
    createdAt: row.created_at,
    params: fromJson(row.params_json),
    summary: row.summary_json ? fromJson(row.summary_json) : undefined,
  };
}

function experimentRunRow(row) {
  return {
    id:            row.id,
    participantId: row.participant_id,
    status:        row.status,
    modalityOrder: JSON.parse(row.modality_order_json),
    trialSequence: JSON.parse(row.trial_sequence_json),
    ranking:       row.ranking_json ? JSON.parse(row.ranking_json) : null,
    createdAt:     row.created_at,
    completedAt:   row.completed_at ?? null,
  };
}

function scenarioRow(row) {
  return {
    id: row.id,
    createdAt: row.created_at,
    lastModifiedAt: row.last_modified_at,
    params: fromJson(row.params_json),
  };
}

function patternLogRow(row) {
  return {
    id: row.id,
    sessionId: row.session_id,
    executionId: row.execution_id,
    patternId: row.pattern_id,
    t: row.t,
    kind: row.kind,
    entry: fromJson(row.entry_json),
  };
}

function createId() {
  return `local-${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`;
}

function toJson(value) {
  return JSON.stringify(value);
}

function fromJson(value) {
  return JSON.parse(value);
}
