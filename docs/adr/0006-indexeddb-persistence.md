# ADR 0006 — v2.2 persistence: IndexedDB-backed, interpreter log as schema

**Status:** Superseded by [ADR 0022](0022-local-sqlite-persistence.md) — originally Accepted 2026-05-16. **Supersedes** [ADR 0002](0002-stubbed-backend-boundary.md).

> **Forward note (2026-05-23):** The IndexedDB persistence layer described here was superseded by the local SQLite API in ADR 0022. The `db.indexeddb.ts` adapter now serves as the test-only path (active when `MODE === 'test'`); production runtime uses `serverDbClient.ts`. The 8-method `DB` surface established here survived the swap intact. This ADR is retained for historical rationale; the live persistence contract is ADR 0022.

## Context

Sprint 002 closed with every transactional modality routed through the
shared interpreter, emitting a structured log of 20 entry kinds (17
structural + `modality_rejection` + `modality_event` + the implicit
`atom_match`-coverage). The log is the source of truth for what
happened during an execution; the dev panel renders it; researchers
can already export JSON/CSV per session.

Sprint 003's goal is to make those logs **queryable** so per-pattern
interference metrics (commit-latency distributions, abort-rate by
reason, per-pattern execution counts across baseline vs concurrent-
secondary sessions) can land before any remote backend exists.

[ADR 0002](0002-stubbed-backend-boundary.md) deliberately deferred the
backend implementation choice. With Sprint 002 done we now have:
- a stable 8-method `DB` API surface modalities and PFDHost depend on
- a stable 20-kind `LogEntry` union the interpreter emits
- a per-modality `host.registerLogSource(source)` mechanism that
  surfaces every interpreter mutation in one place (PFDHost)

The decision is which storage layer to bind these to.

## Decision

**Same-process IndexedDB.** One database (`flidis-v2.2`), one schema
version, six object stores:

```
sessions             — one row per createSession
tracking_samples     — one row per logTracking (buffered, batch-flushed)
data_entries         — one row per logDataEntry
task_intervals       — one row per logTaskInterval
assessments          — one row per submitAssessmentResult
pattern_log_entries  — one row per LogEntry emitted by the interpreter
```

The eight existing `DB` methods preserve their signatures; only their
bodies change. PFDHost grows a `pattern_log_entries` flush loop wired
off the existing `registerLogSource` pipeline — no modality code
changes for persistence.

The `pattern_executions` table mentioned in the Sprint 002 retro is
**not** a separate physical store. The four lifecycle log entries
(`execution_start`, `execution_commit`, `execution_dismiss`,
`execution_abort`) are sufficient to reconstruct one row per execution
on read; the results view computes this projection in JS. Future
sprints can materialise it as a derived store if read cost matters.

### Why IndexedDB

- **Zero infra.** No backend process to run during dev, no extra port
  to manage, no auth surface to design. The user can demo the metrics
  view on a fresh laptop after `git pull && npm i && npm run dev`.
- **Durable across reloads.** Unlike the in-memory `Map`, sessions
  survive page refreshes — meaningful for multi-hour research runs.
- **Right-sized for the cohort.** The expected dataset is single-
  digits of participants × dozens of sessions × hundreds-of-thousands
  of log entries per session. IndexedDB handles this without a remote
  store. A v1-era SQLite backend would have been the alternative and
  is now genuinely unnecessary.
- **The contract still ports.** When (if) a remote API lands later,
  the same 8-method body swaps to `fetch()`. The schema documented
  here is the schema that API would expose.

### Why a single `pattern_log_entries` store rather than normalised tables

Drafts considered three tables (`pattern_executions` + `pattern_atom_events`
+ `pattern_timer_events`). One-table-per-kind was rejected because:

- The metrics queries Sprint 003 needs reduce to one or two filters
  on `(kind, patternId)` — trivial on a single store with the right
  indexes.
- Reconstruction of per-execution "headers" from the four lifecycle
  entries is straightforward in JS and runs once per metric render.
- Adding a denormalised header store later is a one-direction
  migration; splitting an over-normalised schema isn't.
- Sprint 003's deliverable is metrics that work, not a normalised
  ontology for hypothetical future research.

## Consequences

**Cheap migration from the stub.** Only `utils/db.ts` changes its body;
modalities, PFDHost lifecycle, scenario engine, and assessment
overlay all use the same call signatures.

**The interpreter is the schema author.** Any new `LogEntry` kind
ships into IndexedDB automatically — the `pattern_log_entries` store
takes `entry: LogEntry` opaquely. The results view interprets specific
kinds; everything else is forward-compatible.

**Async surface area expands.** `logTracking` keeps its sync signature
(buffer-then-batch-flush; the stub already does this); the other seven
methods stay `async`. Tests that previously read `DB._getRecord(id)`
synchronously become `async`.

**Migration strategy is YAGNI.** Schema version starts at `1`. The
first migration only lands when shape changes; the contract doc spells
out the migration callback shape so future-us doesn't have to invent
it under pressure.

**Failure modes are best-effort.** A failed IDB write logs to console
and continues; the in-flight session is not aborted. Researchers
discovering a corrupted store can `indexedDB.deleteDatabase(...)` and
restart. This is a single-user research instrument, not a
multi-tenant production system.

**Risk: storage quota.** A high-activity session could produce tens of
thousands of `pattern_log_entries` rows. IndexedDB's default quota is
generous (~tens of MB), but a multi-hour cohort study could
plausibly approach it. Mitigation deferred: surface `navigator.storage.estimate()`
in the results view; if quota becomes a real issue we add a "purge
sessions older than N days" admin action.

**Risk: simulator-shaped `TrackingSample` lives on in storage.** Sprint
004's simulator rebuild may rename / drop fields. We accept this; old
rows become partial-shape; the results view doesn't read those fields
anyway. If a wholesale rename happens, we add a schema migration at
that point.

## Alternatives considered

- **localStorage / sessionStorage** — synchronous API but ~5 MB cap
  and string-only values. Doesn't fit even a single trial's tracking
  buffer. Considered briefly, rejected.
- **SQLite-WASM (sql.js or similar)** — gives us real SQL inside the
  browser. Adds ~1 MB to the bundle, more setup, and no obvious win
  over IndexedDB for the queries Sprint 003 needs (filter + reduce on
  one store). Reconsider if Sprint 005+'s analyses become
  join-heavy.
- **Same-process API server (Node/Express + SQLite)** — closer to
  v1's architecture, but adds a process to manage and the same
  auth/CORS questions the v1 backend ran into. Out of scope.
- **Two-store schema (`pattern_executions` + `pattern_atom_events`)**
  — see "Why a single store" above.

## Follow-ups

- Sprint 004 (planned): simulator rebuild — repopulates the
  `TrackingSample` fields IDB is currently storing as defaults.
- Sprint 005+ (planned): full Wickens-MRT channel-load attribution —
  needs per-frame primary state from the rebuilt simulator overlaid
  on the per-execution secondary log. The IndexedDB schema documented
  here already supports the join (both go through `sessionId` + time
  window).
- Remote backend (no sprint yet): when participant cohorts grow past
  what a single laptop can hold, the 8-method `DB` body swaps to
  `fetch()`. The schema this ADR documents is the schema that backend
  exposes.

See [docs/persistence.md](../platform/reference/persistence.md) for the full schema,
indexes, async semantics, and worked queries.
