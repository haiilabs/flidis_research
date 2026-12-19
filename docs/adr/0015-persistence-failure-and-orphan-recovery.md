# ADR 0015 — Persistence failure and startup orphan recovery

**Status:** Accepted — 2026-05-21.

## Context

Sprint 009 found two stale persistence promises:

- IndexedDB open failure was documented as an in-memory fallback, but the
  runtime actually disabled persistence for the page lifetime.
- ADR 0011 and `PFDHost` comments promised boot-time orphan recovery, but
  only unmount cleanup existed.

Both cases affect researcher trust more than participant runtime flow:
the app should keep the session UI alive, but the stored dataset must
make it clear when data was not durable or a session was interrupted.

## Decision

If IndexedDB open fails, `DB` enters disabled-persistence mode for the
page lifetime. Runtime calls continue to resolve so the active session
does not crash, but writes are not durable and read helpers return
empty/undefined results. Callers can inspect `DB.getPersistenceStatus()`
after a DB operation when they need to warn the researcher.

On app startup, `App` calls `DB.markOpenSessionsOrphaned()` once. The
helper scans `sessions` rows without a `summary` and finalises them with
`outcome: 'orphaned'`. Sessions that already have `completed`,
`abandoned`, or `orphaned` summaries are terminal and left untouched.

## Consequences

- The persistence contract is explicit: there is no pretend in-memory
  durable store.
- Startup recovery is deterministic and testable at the DB boundary.
- `/results` keeps its default completed-only filter while still making
  orphaned sessions available when incomplete sessions are included.
- Future recovery refinements can add richer interruption metadata, but
  the current schema stays unchanged.

## Alternatives Considered

- **Real in-memory fallback.** Rejected because it would preserve data
  only until page close, inviting researcher confusion while still not
  solving durability.
- **Defer orphan recovery.** Rejected because unfinalised session rows
  are easy to detect and ADR 0011 already established `orphaned` as the
  terminal outcome for page unload/crash.
- **Recover inside PFDHost.** Rejected because startup recovery concerns
  persisted rows from the previous page lifetime, not the current host
  instance.
