# ADR 0008 — Continuous-pattern execution emission

**Status:** Accepted — 2026-05-17.

## Context

Sprint 002 + 003 each closed with the same explicitly-deferred item: emit
`pattern_executions` rows for **continuous patterns** (`physical.joystick.regulator`,
`physical.joystick.attitude-tracking`, `physical.joystick.precision-acquisition`)
so post-hoc analysis can see when a continuous primary task was running.
Both retros wrote it the same way:

> *"Sprint 003 emits `pattern_executions` rows for continuous patterns
> from the scenario engine, not from the interpreter."* — [ADR 0006](0006-indexeddb-persistence.md), Follow-ups

The hook didn't exist after Sprint 003: the interpreter only owns
transactional patterns and refuses to `createExecution` on a continuous
one ([ADR 0005](0005-interpreter-design.md)); the scenario engine logs
`task_intervals` for callouts but doesn't have a per-execution emit
path. After Sprint 003 + the primary-control feature ([ADR 0007](0007-primary-control-task-model.md))
landed, both halves are in place:

- The `pattern_log_entries` IndexedDB store + the `DB.logPatternEntry`
  API exist ([docs/persistence.md §2.6](../platform/reference/persistence.md)).
- The primary-control runtime produces per-frame samples, computes
  metric accumulators (RMSE, ECS, control effort), and already calls
  `onSessionEnd(summary)` at the `running → stopped` transition.

Sprint 004 closes the loop: when a continuous primary task runs, emit
**one execution-row group** into `pattern_log_entries` so the existing
`/results` view picks it up alongside transactional patterns, and so
Sprint 005's Wickens-MRT attribution layer can join the windows
against secondary-task executions.

## Decision

**Reuse `pattern_log_entries` with just `execution_start` + terminal
entries per continuous-task window.** Same store, same indexes, same
`utils/metrics.ts` consumers — no new schema, no second query path.

A continuous-task "window" maps to one execution:

| When | Log entry | Notes |
|---|---|---|
| Scenario `tracking` status transitions `stopped → running` | `execution_start` | `patternId` is derived from the task kind (see below); `executionId` is generated at this transition and held in `PFDHost` until window close |
| Window completes (`running → stopped`, session end, scenario end) | `execution_commit` | `payload` carries the metric summary (`{ rmseMean, rmseFinal, controlEffortTotal, ecsFinal, taskKind, finalPhase, durationS }`) |
| Window aborts (participant reset, scenario abandoned) | `execution_abort` | `reason` is one of `'user_reset'`, `'scenario_end_no_metrics'`, `'page_unload'`; `durationMs` carries elapsed wall-clock |

**No atom-flow log entries** (`atom_received`, `atom_match`,
`cursor_advance`, etc.) are emitted between start and terminal —
continuous patterns don't have a cursor, an accumulator, or per-event
matching. The "log body" is empty by design; the start/terminal pair
is sufficient.

### Pattern-id mapping

```ts
const PRIMARY_TASK_PATTERN_ID: Record<PrimaryTaskKind, string> = {
  'regulator':              'physical.joystick.regulator',
  'attitude-tracking':      'physical.joystick.attitude-tracking',
  'precision-acquisition':  'physical.joystick.precision-acquisition',
};
```

These ids match the pattern-catalog entries from Sprint 001 — the
catalog already lists them as `kind: 'continuous'`, which makes the
interpreter throw if anything tries to `createExecution` on them.
That throw stays in place; this ADR adds a sibling path that doesn't
go through the interpreter at all.

### Emit-site: PFDHost, not TrackingTask

The runtime that detects the lifecycle transition is `TrackingTask`
(or its extracted `usePrimaryControlTask` hook in Ticket 01).
TrackingTask **does not** own persistence — by [ADR 0007](0007-primary-control-task-model.md)
its boundary is the sample stream + the existing `onSessionEnd`
callback. We add a parallel callback:

```ts
type PrimaryTaskWindowEvent =
  | { kind: 'open';  taskKind: PrimaryTaskKind; t: number }
  | { kind: 'close'; taskKind: PrimaryTaskKind; t: number; metrics: PrimaryTaskWindowMetrics }
  | { kind: 'abort'; taskKind: PrimaryTaskKind; t: number; reason: string; partialMetrics?: PrimaryTaskWindowMetrics };

interface PrimaryTaskWindowMetrics {
  durationS:           number;
  rmseMean:            number;
  rmseFinal:           number;
  controlEffortTotal:  number;
  ecsFinal:            number;
  finalPhase:          'baseline' | 'pre-acquisition' | 'active-acquisition' | 'sustained-hold';
}
```

PFDHost subscribes to `onPrimaryTaskWindow` and translates events to
`DB.logPatternEntry` calls. The executionId is generated at `open` and
held in a ref until `close` / `abort`. This keeps:

- TrackingTask focused on simulation + sample emission (its ADR 0007
  remit)
- PFDHost as the single persistence-write site, matching how
  transactional patterns already flow through `host.registerLogSource`
  → `pattern_log_entries`

### Metrics-view consumption

`utils/metrics.ts` works unchanged. The `/results` per-pattern table
gains three new pattern rows (one per continuous task kind) as they
get exercised. Renaming concerns:

- The "commit-latency" column for continuous patterns reads as "window
  duration." Same data, different semantic. Acceptable for Sprint 004;
  if researchers find it confusing we can rename the column or split
  the table into "transactional" / "continuous" sections in a follow-up.
- The "abort reasons" detail panel for continuous patterns shows
  user-reset / page-unload / scenario-end-no-metrics. Useful as-is.

### `payload` schema versioning

The `execution_commit.payload` for transactional patterns is the
pattern's accumulator state (e.g. `{ target: 'ALT', digits: [...] }`).
For continuous patterns it's a metric summary (`{ rmseMean, ... }`).
Consumers that read payloads need to discriminate; the patternId is
the discriminator. We **don't** add a `payloadSchema` field — the
patternId already keys to the expected shape, and adding a schema tag
would invite the temptation to over-engineer payload validation
across the wire.

## Consequences

**Single query path.** `DB.queryLogEntries({ patternId: 'physical.joystick.regulator' })`
returns continuous-pattern rows alongside transactional ones. No
branch in the metrics layer. `deriveExecutionHeader` works for both
because it only reads the start + terminal entries.

**Schema is stable.** The pattern_log_entries store doesn't change.
Existing data, existing indexes, existing migrations. No `db.version`
bump.

**Continuous patterns are 2-row windows in the log.** A 60-second
regulator run produces 2 rows in `pattern_log_entries`. The
`pattern_log_entries` row count for a typical research session falls
heavily on transactional patterns (40–80 rows per keypad commit; see
docs/persistence.md §4.2). Continuous adds <10 rows per session.
Negligible.

**Sprint 005 has the join surface it needs.** Wickens-MRT attribution
joins primary windows (`execution_start` + terminal pairs for
continuous patterns) against secondary-task executions (full log
groups for transactional patterns) by `sessionId` + time-window
overlap. Both sides are in the same store, same shape headers. The
join is a JS reduce after two `queryLogEntries` calls.

**TrackingTask gets a new callback.** Adds `onPrimaryTaskWindow?:
(event: PrimaryTaskWindowEvent) => void` to its props. Optional so
existing call sites (smoke tests, the participant-window scenario
view) don't break. Ticket 01's `usePrimaryControlTask` hook surfaces
the same event shape as part of its return value.

**The "pattern_executions" name from prior retros becomes a misnomer.**
There was never going to be a separate `pattern_executions` table;
the right name throughout has been `pattern_log_entries` row groups.
Future retros / docs should use the latter.

**Risk: aborted-but-no-metrics windows.** If TrackingTask's status
transitions stopped → stopped without ever going running (the user
opens a modality, never starts the scenario, then leaves), no
window opens and no rows are emitted. This is correct behavior — no
continuous-task execution actually happened. The results view
correctly shows zero rows for that pattern.

**Risk: page-unload mid-window.** If the browser closes while a
window is open, the `close` event never fires. The `pattern_log_entries`
store has the orphaned `execution_start` but no terminal. The metrics
view's `groupByExecution` reducer handles this gracefully — the
returned header has `terminalKind: null` and is excluded from
per-pattern stats. A follow-up sprint could add a "previous session
left this open" cleanup at startup; not blocking for Sprint 004.

## Alternatives considered

- **Sibling `pattern_window_summaries` store.** One row per window
  with all metrics flat. Pros: schema reflects the "windows aren't
  events" semantic; smaller storage footprint. Cons: two query paths
  in `utils/metrics.ts`; two stores for the results view to fold
  together; future joins (Sprint 005's Wickens-MRT) become explicit
  joins instead of a single-table reduce. Rejected — the single-store
  win is bigger than the cosmetic semantic.
- **Emit from TrackingTask directly.** Pros: shorter wire. Cons:
  TrackingTask's ADR 0007 boundary is the sample stream + the existing
  `onSessionEnd`; persistence is currently PFDHost's job. Crossing
  that boundary couples TrackingTask to IDB. Rejected — consistency
  with how transactional patterns already flow through PFDHost wins.
- **Reuse the existing `onSessionEnd` callback.** Pros: zero new
  callback surface. Cons: `onSessionEnd` only fires at the end; we
  need an `open` event for the executionId + `execution_start`
  emission. Could overload `onSessionEnd` with a "session-started"
  variant, but that's a worse boundary than a dedicated
  `onPrimaryTaskWindow`. Rejected — small dedicated callback wins.
- **Persist nothing for continuous patterns until Sprint 005.** Pros:
  zero work. Cons: Sprint 005's Wickens-MRT layer would need to
  introspect the simulator state retroactively, which means the
  simulator becomes the source of truth for "what windows existed,"
  which couples the analysis layer to a runtime concern. The point
  of `pattern_log_entries` is that persistence is the source of
  truth; analysis reads from there. Rejected — defeats the purpose
  of having a persistence layer.

## Follow-ups (Sprint 005+)

- **Wickens-MRT attribution.** Join primary windows × secondary
  executions by `sessionId` + time-window overlap. The `/results`
  view gains a "concurrent secondaries during this primary" detail
  panel.
- **Orphan-window cleanup at session start.** Find unterminated
  `execution_start` rows from prior sessions; emit a
  synthetic `execution_abort` with `reason: 'page_unload'` and
  `durationMs: null`. Or just leave them visible in the metrics
  view as "incomplete." Sprint 005 decision.
- **Per-pattern columns in `/results`.** Continuous patterns might
  benefit from showing "mean RMSE" / "mean ECS" instead of
  "commit-latency p50/p90." Add a payload-aware per-pattern detail
  view.

## Related

- [ADR 0005 — Interpreter design](0005-interpreter-design.md) — the transactional side
- [ADR 0006 — IndexedDB persistence](0006-indexeddb-persistence.md) — the store this writes to
- [ADR 0007 — Primary control task model](0007-primary-control-task-model.md) — the runtime that produces the window events
- [docs/persistence.md](../platform/reference/persistence.md) — schema this builds on (see also new §2.6.3 note added in this sprint)
- [Sprint 002 retro](../retros/0002-interpreter.md) — earlier deferral
- [Sprint 003 retro](../retros/0004-persistence.md) — explicit pre-look at Sprint 004
