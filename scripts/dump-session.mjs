/**
 * Diagnostic: dump one session's raw rows from the local SQLite DB — the
 * session summary, its executions (pattern_log_entries grouped by executionId),
 * and its task_intervals (callouts) — on a shared timeline so you can see what
 * the /results timeline is built from. Read-only; safe to run against the live
 * DB (WAL allows concurrent readers).
 *
 * Usage:
 *   node scripts/dump-session.mjs <sessionId>
 *   node scripts/dump-session.mjs            # lists recent sessions to pick from
 *   FLIDIS_DB_PATH=path/to.sqlite node scripts/dump-session.mjs <sessionId>
 */

import { DatabaseSync } from 'node:sqlite';
import { resolveDatabasePath } from '../src/server/database.mjs';

const sessionId = process.argv[2];
const dbPath = resolveDatabasePath();

let db;
try {
  db = new DatabaseSync(dbPath, { readOnly: true });
} catch (err) {
  console.error(`Could not open ${dbPath} read-only: ${err.message}`);
  console.error('Pass FLIDIS_DB_PATH or check the server has created the DB.');
  process.exit(1);
}

const fmt = t => (typeof t === 'number' && Number.isFinite(t) ? `${t.toFixed(2)}s` : '—');
const parse = s => { try { return JSON.parse(s); } catch { return s; } };

if (!sessionId) {
  const rows = db.prepare(
    'SELECT id, created_at, json_extract(summary_json, \'$.outcome\') AS outcome FROM sessions ORDER BY created_at DESC LIMIT 15',
  ).all();
  console.log(`DB: ${dbPath}\nRecent sessions (pass an id):\n`);
  for (const r of rows) console.log(`  ${r.id}  ${r.created_at}  outcome=${r.outcome ?? 'unknown'}`);
  process.exit(0);
}

const session = db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId);
if (!session) { console.error(`No session ${sessionId} in ${dbPath}`); process.exit(1); }

console.log(`DB: ${dbPath}`);
console.log(`\n── Session ${sessionId} ──`);
console.log('params :', parse(session.params_json));
console.log('summary:', session.summary_json ? parse(session.summary_json) : '(none — not finalised)');

// ── Executions (pattern_log_entries grouped by execution_id) ──
const logRows = db.prepare(
  'SELECT execution_id, pattern_id, t, kind, entry_json FROM pattern_log_entries WHERE session_id = ? ORDER BY t',
).all(sessionId);

const byExec = new Map();
for (const r of logRows) {
  if (!byExec.has(r.execution_id)) byExec.set(r.execution_id, { patternId: r.pattern_id, entries: [] });
  byExec.get(r.execution_id).entries.push(r);
}

console.log(`\n── Executions (${byExec.size} via ${logRows.length} log rows) ──`);
const execs = [];
for (const [executionId, { patternId, entries }] of byExec) {
  const start = entries.find(e => e.kind === 'execution_start');
  const term  = entries.find(e => e.kind === 'execution_commit' || e.kind === 'execution_abort');
  execs.push({ executionId, patternId, startT: start?.t ?? entries[0]?.t, endT: term?.t, kind: term?.kind ?? 'open', term });
}
execs.sort((a, b) => (a.startT ?? 0) - (b.startT ?? 0));
for (const e of execs) {
  const reason = e.term ? parse(e.term.entry_json)?.reason : undefined;
  console.log(
    `  ${e.patternId.padEnd(28)} ${fmt(e.startT)} → ${fmt(e.endT)}  ${e.kind}` +
    `${reason ? ` (${reason})` : ''}  [${e.executionId}]`,
  );
}

// ── Task intervals (callouts etc.) ──
const intervals = db.prepare(
  'SELECT t, event_type, callout_id, event_json FROM task_intervals WHERE session_id = ? ORDER BY t',
).all(sessionId);

console.log(`\n── Task intervals (${intervals.length}) ──`);
for (const r of intervals) {
  const v = parse(r.event_json);
  const extra = r.event_type === 'callout_issued' ? `  "${v?.value ?? ''}"` : '';
  console.log(`  ${fmt(r.t)}  ${r.event_type.padEnd(18)} ${r.callout_id ?? ''}${extra}`);
}

// ── Cross-check: executions with no callout within ±2 s of their start ──
const issued = intervals.filter(r => r.event_type === 'callout_issued').map(r => r.t);
const loose = execs.filter(e =>
  e.patternId !== 'physical.joystick.regulator' &&
  !issued.some(it => Math.abs((e.startT ?? 0) - it) <= 2 || ((e.startT ?? 0) >= it && (e.startT ?? 0) <= it + 10)),
);
console.log(`\n── Secondary executions with no nearby callout_issued (${loose.length}) ──`);
for (const e of loose) console.log(`  ${e.patternId} ${fmt(e.startT)} → ${fmt(e.endT)} ${e.kind}  [${e.executionId}]`);

db.close();
