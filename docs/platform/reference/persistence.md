# Persistence — IndexedDB schema, async semantics, and the interpreter→DB pipeline

> Sprint 011 note: this document records the historical IndexedDB contract.
> Runtime persistence now flows through the local SQLite API described in
> [ADR 0022](../../adr/0022-local-sqlite-persistence.md) and
> [Local SQLite Operations](local-sqlite-operations.md). The IndexedDB adapter
> remains as a test adapter and possible explicit migration source.

The contract document for FLIDIS v2.2's persistence layer (Sprint 003,
[ADR 0006](../../adr/0006-indexeddb-persistence.md)). The `DB` module is the
single boundary between every consumer (PFDHost, modalities, scenario
engine, assessment overlay, `/results` view) and IndexedDB. This page
specifies the schema, the async semantics, the migration strategy, and
how the interpreter's structured log flows into queryable rows.

Anyone adding a new persisted entity, reading the `/results` view, or
debugging a write failure should be able to find the precise semantic
they need here without reading the implementation.

---

## 1 — Overview

### 1.1 The boundary

```
PFDHost / modalities / scenario engine / assessment overlay / results view
                              ▼
                       utils/db.ts (DB)
                              ▼
                      IndexedDB ('flidis-v2.2')
```

The original eight write-path methods from
[ADR 0002](../../adr/0002-stubbed-backend-boundary.md)'s stub remain stable.
Sprint 003 replaced the body with IndexedDB, and later sprints added
read helpers, scenario persistence, persistence-status inspection, and
startup orphan recovery:

```ts
DB.createSession(params)                → Promise<string>      // returns sessionId
DB.getPersistenceStatus()               → PersistenceStatus
DB.logTracking(sessionId, sample)       → void                 // buffered, batched
DB.flushTracking()                      → Promise<void>
DB.logDataEntry(sessionId, event)       → Promise<void>
DB.logTaskInterval(sessionId, event)    → Promise<void>
DB.submitAssessmentResult(sessionId, r) → Promise<void>
DB.finaliseSession(sessionId, summary)  → Promise<void>
DB.markOpenSessionsOrphaned()           → Promise<number>
DB.logPatternEntry(sessionId, entry)    → void                 // buffered
DB.flushPatternLog()                    → Promise<void>
DB.getSession(sessionId)                → Promise<SessionRow | undefined>
DB.listSessions()                       → Promise<SessionRow[]>
DB.getDataEntries(sessionId)            → Promise<DataEntryEvent[]>
DB.getTaskIntervals(sessionId)          → Promise<TaskIntervalEvent[]>
DB.getAssessmentResults(sessionId)      → Promise<AssessmentResult[]>
DB.getTrackingSamples(sessionId)        → Promise<TrackingSample[]>
DB.queryLogEntries(filter?)             → Promise<PatternLogEntryRow[]>
DB.listScenarios()                      → Promise<ScenarioRow[]>
DB.getScenario(id)                      → Promise<ScenarioRow | undefined>
DB.saveScenario(params)                 → Promise<void>
DB.deleteScenario(id)                   → Promise<void>
```

`logTracking` keeps its sync signature (per the stub) — it buffers
in-memory and a batch flush writes asynchronously to IndexedDB.
`logPatternEntry` follows the same pattern for high-volume interpreter
log writes. The async methods await their write before resolving so the
caller can chain.

### 1.2 What lives in IndexedDB

Seven object stores under one database:

| Store | One row per | Primary key | Indexes |
|---|---|---|---|
| `sessions` | `createSession` call | `id` (string) | `createdAt`, `params.scenarioId` |
| `tracking_samples` | `logTracking` call (flushed) | auto-increment | `sessionId`, `[sessionId, t]` |
| `data_entries` | `logDataEntry` call | auto-increment | `sessionId`, `[sessionId, tConfirm]` |
| `task_intervals` | `logTaskInterval` call | auto-increment | `sessionId`, `[sessionId, t]` |
| `assessments` | `submitAssessmentResult` call | auto-increment | `sessionId` |
| `pattern_log_entries` | `logPatternEntry` call (flushed) | auto-increment | `sessionId`, `executionId`, `kind`, `[sessionId, t]`, `[patternId, kind]` |
| `scenarios` | authored/generated scenario | `id` (string) | `scenarioType`, `lastModifiedAt` |

Database name: `flidis-v2.2`. Current version: `2`.

### 1.3 What lives in memory only

Sprint 003 persists the artefacts the `/results` view needs. A few things
remain in-memory:

- **The interpreter's live `Execution` state** — the cursor stack,
  accumulator, timer manager. These are runtime state; only the
  emitted `LogEntry` records are persisted.
- **In-flight buffers** — `logTracking` and `logPatternEntry`
  buffer in-memory before batch-flushing. A page close mid-flush
  loses the un-flushed tail; for a research instrument with
  participant-controlled session boundaries this is acceptable. The
  `beforeunload` handler attempts a synchronous-best-effort flush
  (§3.4).
- **Per-render React state** — staging masks, scratchpads, mode
  highlights. Not persisted; recreated on remount.

---

## 2 — The schema

### 2.1 `sessions`

One row per participant session. Created by `DB.createSession`; updated
by `DB.finaliseSession`.

```ts
interface SessionRow {
  id:        string;              // primary key; format: 'local-N-<base36>'
  createdAt: Date;
  params: {
    participantId?:    string;
    sessionLabel?:     string;
    sessionType:       SessionType;
    interactionStyle:  InteractionStyle;
    controlPanelSide?: 'left' | 'right';  // handedness covariate; absent ⇒ legacy 'right'
    scenarioId?:       string;
    scenarioName?:     string;
    disturbancePreset?: string;
  };
  summary?: {                     // populated by finaliseSession
    endedAt:              Date;
    durationS:            number;
    rmseMean?:            number;
    controlEffortTotal?:  number;
    ecsFinal?:            number;
    ecsDcSum?:            number;
    ecsCeSum?:            number;
    disturbanceOnsetT?:   number;
    nrmseFinal?:          number | null;
    outcome?:             'completed' | 'abandoned' | 'orphaned';
    abandonReason?:       string;
  };
}
```

Indexes:

- `createdAt` — list sessions in chronological order (for the `/results`
  session picker).
- `params.scenarioId` — group sessions by scenario.

### 2.2 `tracking_samples`

One row per `TrackingSample`. Volume: ~60 Hz × session duration. Buffered
in memory; batch-flushed.

```ts
interface TrackingSampleRow {
  id:        number;   // auto-increment
  sessionId: string;   // FK → sessions.id
  sample: TrackingSample;  // (the existing 19-field shape)
}
```

Indexes:

- `sessionId` — pull all samples for a session.
- `[sessionId, t]` — range query within a session by sim-time.

Per [ADR 0006](../../adr/0006-indexeddb-persistence.md), the `TrackingSample`
shape may evolve in Sprint 004 when the simulator is rebuilt. Existing
rows become partial-shape; the `/results` view doesn't read the
simulator-specific fields.

### 2.3 `data_entries`

One row per confirmed-or-abandoned modality data-entry event. Written
synchronously by `host.logDataEntry`; researcher-facing record of "what
the participant tried to enter."

```ts
interface DataEntryRow {
  id:        number;
  sessionId: string;
  event: DataEntryEvent;   // (the existing 14-field shape)
}
```

Indexes:

- `sessionId`
- `[sessionId, tConfirm]` — chronological within a session.

### 2.4 `task_intervals`

One row per scenario-engine event (callout issued, response, expired,
resolver auto/manual, sensitivity change, disturbance profile).

```ts
interface TaskIntervalRow {
  id:        number;
  sessionId: string;
  event: TaskIntervalEvent;
}
```

Indexes:

- `sessionId`
- `[sessionId, t]`

### 2.5 `assessments`

One row per assessment-overlay result.

```ts
interface AssessmentRow {
  id:        number;
  sessionId: string;
  result: AssessmentResult;
}
```

Indexes:

- `sessionId`

### 2.6 `pattern_log_entries`

One row per `LogEntry` emitted by the interpreter. This is **the**
Sprint 003 addition — it's the queryable representation of every
transactional execution.

```ts
interface PatternLogEntryRow {
  id:          number;        // auto-increment
  sessionId:   string;        // FK → sessions.id
  executionId: string;        // groups entries by execution
  patternId:   string;        // denormalised from execution_start for fast filtering
  t:           number;        // sim-time seconds (mirrors entry.t)
  kind:        LogEntry['kind'];  // denormalised for fast filtering
  entry:       LogEntry;          // the full LogEntry blob (forward-compatible)
}
```

Indexes:

- `sessionId` — all entries for a session.
- `executionId` — all entries for one execution lifecycle.
- `kind` — filter by entry kind across sessions.
- `[sessionId, t]` — time-range within a session.
- `[patternId, kind]` — the `/results` view's primary access path
  (e.g. `WHERE patternId='touch.keypad' AND kind='execution_commit'`).

#### 2.6.1 Why `patternId` and `kind` are denormalised

The `/results` view's hottest queries are "give me every `execution_commit`
for `touch.keypad`" and "give me every `execution_abort` reason across
the cohort." Pulling these out into indexed columns avoids reading the
whole `entry` JSON for every row. The `entry` blob is still authoritative;
the columns are projections.

#### 2.6.2 Header view: deriving `pattern_executions` on read

The `/results` view reconstructs a per-execution header by grouping rows
by `executionId` and picking the start/end entries:

```ts
function deriveExecutionHeader(rows: PatternLogEntryRow[]): ExecutionHeader {
  const start = rows.find(r => r.kind === 'execution_start')!;
  const end   = rows.find(r =>
    r.kind === 'execution_commit' ||
    r.kind === 'execution_dismiss' ||
    r.kind === 'execution_abort');
  return {
    executionId: start.executionId,
    patternId:   start.patternId,
    sessionId:   start.sessionId,
    startedAt:   start.t,
    endedAt:     end?.t ?? null,
    terminalKind: end?.kind ?? null,
    durationMs:  (end?.entry as any)?.durationMs ?? null,
    payload:     end?.kind === 'execution_commit' ? (end.entry as any).payload : null,
    abortReason: end?.kind === 'execution_abort'  ? (end.entry as any).reason  : null,
  };
}
```

If derived-view read cost becomes a problem later (cohort scale), the
table can be materialised in a follow-up sprint without breaking the
log-entry contract.

#### 2.6.3 Continuous patterns as 2-row execution windows

Continuous patterns (`physical.joystick.regulator`,
`physical.joystick.attitude-tracking`,
`physical.joystick.precision-acquisition`) are simulator-driven —
they have no cursor, no accumulator, no per-atom matching. They live
in the same `pattern_log_entries` store as transactional patterns
but contribute just **two rows per execution window**: an
`execution_start` at window-open and a terminal
(`execution_commit` / `execution_abort`) at window-close. There are
no atom-flow entries between them.

The `execution_commit.payload` for a continuous pattern carries a
metric summary (not the accumulator state that transactional commits
carry):

```ts
{
  taskKind:           'regulator' | 'attitude-tracking' | 'precision-acquisition',
  durationS:          number,
  rmseMean:           number,
  rmseFinal:          number,
  controlEffortTotal: number,
  ecsFinal:           number,
  finalPhase:         'baseline' | 'pre-acquisition' | 'active-acquisition' | 'sustained-hold',
}
```

Consumers discriminate by `patternId`: any of the three continuous-
pattern ids signals the metric-summary payload shape; transactional
patternIds signal the accumulator-shaped payload. See
[ADR 0008](../../adr/0008-continuous-pattern-execution-emission.md) for the
rationale and emit-site details.

`deriveExecutionHeader` (above) works on both kinds without changes —
it only reads the start + terminal entries, never the body in
between, so continuous executions surface as header rows with empty
log bodies. The `/results` view's per-pattern table folds them in
automatically; per-pattern detail panels read the payload shape that
matches their patternId.

### 2.7 `scenarios`

One row per authored/generated scenario saved from `/scenarios`. Added
in database version 2 (ADR 0011) so researcher-authored scenarios can
round-trip without code edits.

```ts
interface ScenarioRow {
  id:             string;
  createdAt:      Date;
  lastModifiedAt: Date;
  params:         GeneratedScenario;
}
```

Indexes:

- `scenarioType` — group practice vs experiment scenarios.
- `lastModifiedAt` — sort newest-first in the scenario editor.

---

## 3 — Async semantics

### 3.1 Open + ready

`DB` opens the IndexedDB connection lazily on first call. The first
async method awaits the open; subsequent calls reuse the cached
connection. If the open fails (corrupted DB, permission denied), the
module logs to console and marks persistence disabled for that page
lifetime. Runtime calls still resolve so the active session can
continue, but writes are not durable and read helpers return empty
arrays or `undefined`. Callers can inspect `DB.getPersistenceStatus()`
after a DB operation if they need to show a researcher warning.

### 3.2 Batched writes (`logTracking`, `logPatternEntry`)

Both methods are **synchronous in signature**. They push the row onto
an in-memory queue. A `setInterval`-driven flush (every 250 ms) writes
the queue to IndexedDB in one transaction. The queue is also flushed:

- Whenever `flushTracking()` or `flushPatternLog()` is called explicitly.
- On `finaliseSession` (which calls both).
- On `beforeunload` (best-effort; some browsers won't await async IDB
  work in this event).

Buffer cap: 5_000 rows per buffer. If a flush is in-flight when the cap
is exceeded, the oldest rows are dropped and a console warning is
emitted. (At 60 Hz tracking + 20-Hz pattern logging, 5_000 rows ≈ 1 min
buffer headroom — enough to ride out a slow IDB transaction without
data loss in practice.)

### 3.3 Per-write methods (`logDataEntry`, `logTaskInterval`,
`submitAssessmentResult`)

These wait for the IDB transaction to complete before resolving. Volume
is low (single-digit events per minute); the round-trip is harmless.

### 3.4 `finaliseSession`

Final write of the session's `summary`. Sequence:

1. Call `flushTracking()` and `flushPatternLog()` to drain buffers.
2. Write the summary onto the `sessions` row.
3. Resolve.

If any step fails, the rest still attempts to run — partial state in
IDB is better than rolled-back state.

On app startup, `App` calls `DB.markOpenSessionsOrphaned()` once for the
page lifetime. The helper scans `sessions` rows with no `summary` and
finalises them with `outcome: 'orphaned'`. Rows that already have
`completed`, `abandoned`, or `orphaned` summaries are terminal and are
left untouched.

### 3.5 Error handling

Every IDB transaction is wrapped in a try/catch that logs the failure
to console and resolves silently. Rationale (per ADR 0006): this is a
single-user research instrument; surfacing IDB errors to the
participant would degrade the experiment more than the lost row degrades
the dataset. The dev console is the diagnostic surface.

### 3.6 Concurrency

IndexedDB serialises writes within a transaction. The `DB` module uses
one transaction per call (or per batched flush) and never opens
overlapping read/write transactions to the same store. Reads (metrics
view) can run concurrently with writes (live session).

---

## 4 — The interpreter → `pattern_log_entries` pipeline

### 4.1 Where the wiring lives

PFDHost owns the wiring. The modality registers its log source via
`host.registerLogSource(source)` (from Sprint 002 PR #16); PFDHost adds
a flush loop alongside:

```tsx
// In PFDHost:
useEffect(() => {
  if (!logSource || !sessionIdRef.current) return;
  const flush = () => {
    const newEntries = logSource.log.slice(lastFlushedIndexRef.current);
    for (const entry of newEntries) {
      DB.logPatternEntry(sessionIdRef.current!, {
        executionId: logSource.executionId,
        patternId:   modality.spec.id,
        entry,
      });
    }
    lastFlushedIndexRef.current = logSource.log.length;
  };
  flush();
  // re-runs on every modality re-render (which happens on every
  // interp.state.version bump or log.length change via the modality's
  // useEffect → registerLogSource cycle)
}, [logSource, sessionIdRef]);
```

The flush is **incremental** — only entries past `lastFlushedIndex` are
written. Reset to `0` when `executionId` changes (new execution → new
log buffer; clearLog() also resets the cursor).

### 4.2 Per-execution row count

For a typical `touch.keypad` 5-digit commit:
- 1 × `execution_start`
- ~10 × `cursor_advance` (each transition)
- 5 × `atom_received` + 5 × `atom_match` + 5 × `accumulator_write` (digits)
- 5 × `iteration_continue` + 5 × `timer_start`/`timer_cancel` pairs (per digit)
- 1 × `iteration_complete`
- 2 × `cursor_advance` (terminator transition + routed match)
- 2 × `atom_match` (routedToBoth pair)
- 1 × `atom_received` + 1 × `atom_match` (final confirmation tap, routed)
- 1 × `accumulator_action` + 1 × `execution_commit`

≈ 40–50 rows per touch.keypad commit. Across a 10-minute trial with
maybe 30 keypad entries: ~1500 rows. Well within IDB's comfort zone.

For a `physical.joystick.keypad` 5-digit commit (the heaviest pattern):
≈ 70–80 rows per commit.

### 4.3 What does not get persisted

- **Mid-execution UI state** (active mode highlight, staging mask, flash
  states). Not log entries; not persisted.
- **Lifecycle event callbacks** (`onCommit`, `onAbort`, etc.) — these
  fire synchronously inside `fireAtom` and produce side effects (DB
  writes, UI updates). The DB writes themselves persist; the in-process
  callback machinery doesn't.
- **The `Execution` instance** itself — once an execution ends, its
  cursor + accumulator are released. The log entries are what survive.

### 4.4 Per-session vs cross-session queries

Each row carries `sessionId`. A trial-level metric ("commit-latency for
touch.keypad **in session S**") filters on `[sessionId, kind]`. A
cohort metric ("commit-latency distribution for touch.keypad across
all completed sessions") filters on `[patternId, kind]`. Both are
indexed.

---

## 5 — Worked queries (`/results` view)

### 5.1 Per-pattern execution count

```ts
async function countExecutionsByPattern(): Promise<Map<string, number>> {
  const rows = await DB.queryLogEntries({ kind: 'execution_start' });
  const counts = new Map<string, number>();
  for (const r of rows) {
    counts.set(r.patternId, (counts.get(r.patternId) ?? 0) + 1);
  }
  return counts;
}
```

### 5.2 Per-pattern commit-latency distribution

```ts
async function commitLatencies(patternId: string): Promise<number[]> {
  const rows = await DB.queryLogEntries({ patternId, kind: 'execution_commit' });
  return rows.map(r => (r.entry as Extract<LogEntry, { kind: 'execution_commit' }>).durationMs);
}
```

The `/results` view computes p50/p90/p99 + a histogram from this array.

### 5.3 Abort-reason frequency

```ts
async function abortReasonsByPattern(patternId: string): Promise<Map<string, number>> {
  const rows = await DB.queryLogEntries({ patternId, kind: 'execution_abort' });
  const counts = new Map<string, number>();
  for (const r of rows) {
    const reason = (r.entry as Extract<LogEntry, { kind: 'execution_abort' }>).reason;
    // Normalise: collapse "timeout: <path>" / "interval_max: <path>" to the prefix
    const normalised = reason.includes(':') ? reason.split(':')[0].trim() : reason;
    counts.set(normalised, (counts.get(normalised) ?? 0) + 1);
  }
  return counts;
}
```

### 5.4 The query API on `DB`

Sprint 003 adds a single read-side method, `DB.queryLogEntries(filter)`,
that the `/results` view uses. Sprint 009 extends the same read path
with bounded session/time-window queries so drilldown views can stay on
indexed access paths. The filter supports:

```ts
interface LogEntryFilter {
  sessionId?:   string;
  patternId?:   string;
  kind?:        LogEntry['kind'];
  tFrom?:       number;
  tTo?:         number;
  limit?:       number;
  // (combined with AND if multiple set)
}
```

When `sessionId` is paired with `tFrom` and/or `tTo`, the implementation
uses the `sessionId_t` compound index. `limit` is applied after final
filtering so combined filters do not truncate away valid matches before
post-fetch narrowing.

---

## 6 — Migrations

### 6.1 Versioning

`db.version = 2` is current. Version 1 shipped the six Sprint 003 stores;
version 2 added the `scenarios` store for ADR 0011. Future schema
changes increment the version and run an `onupgradeneeded` callback
that runs the migrations from `oldVersion` to `newVersion`:

```ts
function applyMigrations(db: IDBDatabase, oldVersion: number, newVersion: number): void {
  if (oldVersion < 1) {
    // Initial creation: six stores + their indexes (Sprint 003).
  }
  if (oldVersion < 2) {
    // Add scenarios store + indexes (ADR 0011).
  }
}
```

### 6.2 Migration testing

`db.test.ts` exercises the migration path by simulating an open against
an older `db.version`. Each migration ships with a regression test.

### 6.3 Failure recovery

If `onupgradeneeded` throws, IDB aborts the open. The `DB` module
enters disabled-persistence mode for the page lifetime (logging a
console warning) and the researcher can either:
- Continue the session knowing the active session is not durable; or
- `indexedDB.deleteDatabase('flidis-v2.2')` and restart with a fresh DB.

For a single-user research instrument this is acceptable. A
multi-user system would need explicit migration tooling.

---

## 7 — Testing patterns

### 7.1 In-memory IndexedDB via `fake-indexeddb`

Vitest tests use `fake-indexeddb/auto` to provide a real IDB-compatible
implementation that runs in jsdom. Tests open the database, write,
read, and assert — no test-only abstractions on the `DB` module itself.

### 7.2 Per-test isolation

Each test creates a uniquely-named database (`flidis-v2.2-test-<uuid>`)
or deletes the default database in `beforeEach`. The default database
name is configurable via an internal option, exposed for tests only.

### 7.3 Round-trip tests

The Sprint 003 test suite proves the contract by:

1. Writing a session + data entries + tracking samples + log entries.
2. Closing the connection.
3. Re-opening and reading back. Asserting identity.

These tests are the durable artefact of "IDB really does persist";
swapping the body later (e.g. to a `fetch()`-based backend) keeps the
same assertions.

### 7.4 Async expectations

Tests that previously read `DB._getRecord(id)` synchronously become
`await DB.getSession(id)`. The `_getRecord` stub helper is retired.

---

## 8 — Where this contract is enforced

- **Type-level:** `utils/db.ts` exports the `DB` boundary + row types.
  Modalities and PFDHost pass type-checking against this interface; the
  runtime body could be IDB, fetch, or a remote backend without
  consumers noticing.
- **Test-level:** `db.test.ts` rounds-trips every method through real
  IDB (via fake-indexeddb) and asserts the schema in §2.
- **Doc-level:** This page. Every schema decision lives here so the
  `/results` view, future remote-backend swap, and future schema
  migrations have one place to consult.

---

## 9 — Open questions deferred

- **Quota management.** When/how to surface IDB quota usage and offer
  pruning. Probably surfaced in the `/results` header.
- **Cohort-level joins** (per-participant analyses). Probably a sprint
  of its own when the analysis layer wants them.
- **Researcher broadcast revival.** The `useResearcherBroadcast` hook
  is still a no-op. Hooking it up to the `/results` view (live view of
  another tab's session) is a reasonable Sprint 004+ scope.
- **Remote backend swap.** When cohort sizes exceed a single laptop,
  the `DB` body swaps to `fetch()`. This page is the schema
  the remote API exposes.
