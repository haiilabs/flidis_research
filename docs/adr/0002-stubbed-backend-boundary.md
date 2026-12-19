# ADR 0002 — Stubbed backend boundary for Sprint 00

**Status:** Superseded by [ADR 0006](0006-indexeddb-persistence.md) (persistence)
and [ADR 0022](0022-local-sqlite-persistence.md) (current canonical store).
Originally Accepted 2026-05-10 as a Sprint 00 frontend-only port.

> **Forward note (2026-05-23):** The stubbed in-memory `Map` body described
> below was replaced by real IndexedDB persistence in ADR 0006, and IndexedDB
> was in turn superseded by the local SQLite API in ADR 0022. The `DB`
> public surface this ADR established (the "port") survived both swaps intact,
> which is exactly the cheap-migration outcome the decision aimed for. This
> ADR is retained for the historical rationale; the live persistence contract
> is ADR 0022.

## Context

v1's frontend was tightly coupled to a Flask + SQLite backend
(`/api/sessions`, `/api/tracking/batch`, `/api/data-entry`,
`/api/scenarios`, `/api/researcher/session-state`) and to a
sum-of-sines disturbance generator + ECS metrics engine
(`components/pfd/sumOfSines.ts`, `utils/metrics.ts`). The simulator
drove `TrackingTask`'s per-frame disturbance and metrics logging, and
`useScenarios` / `useResearcherBroadcast` / `useParticipantAutoStart`
all assumed the API was reachable.

The user is rebuilding both the simulator and the backend with new
empirical requirements. Sprint 00 is a frontend-only port; both layers
are out of scope this sprint.

## Decision

Preserve the **interface** of every backend-coupled module; replace the
**body** with a stub.

- [`utils/db.ts`](../../src/app/utils/db.ts) keeps the public surface
  (`createSession`, `logTracking`, `logDataEntry`, `logTaskInterval`,
  `submitAssessmentResult`, `finaliseSession`, `flushTracking`,
  `ScenarioAPI`) but writes to an in-memory `Map<string, SessionRecord>`
  and logs to console in dev. A `_getRecord(id)` test helper exposes
  the in-memory state.
- [`useScenarios()`](../../src/app/hooks/useScenarios.ts) returns `[]`.
  `SessionBar` already handles the empty case gracefully ("sandbox
  mode").
- [`useResearcherBroadcast`](../../src/app/hooks/useResearcherBroadcast.ts)
  is a no-op that keeps its prop contract.
- [`useParticipantAutoStart`](../../src/app/hooks/useParticipantAutoStart.ts)
  stays wired but only fires when scenarios load — which they never do
  under the stub.
- [`TrackingTask`](../../src/app/components/pfd/TrackingTask.tsx) keeps
  its prop contract (`TrackingConfig`, `onTrackingSample`,
  `onSessionEnd`, plant API: `setStickInput` / `setDisturbanceRate` /
  `stepAttitude` / `stickXRef` / `stickYRef`) but drops sum-of-sines
  disturbance and metrics math. Keyboard / gamepad → `setStickInput` →
  `stepAttitude` integration is preserved so attitude still responds to
  user input. The HUD shows `—` for RMSE and ECS.
- DevLock and `AppModeContext` (the v1 password-gated researcher mode)
  are dropped entirely — they're backend-coupled and add complexity
  the new auth model will replace.

## Consequences

**Cheap migration path.** When the new backend / simulator lands, only
these specific files change. PFDHost and modalities are untouched.
Tests for the stub
([`db.test.ts`](../../src/app/utils/db.test.ts)) become tests for the
real backend's API surface once the body is swapped.

**Module boundary doubles as a port-in-the-hexagonal-architecture
sense.** The stub is the contract; the real backend implements it.

**Risk: simulator-shaped types.** `TrackingSample` carries
simulator-specific fields (`nrmse`, `ecs`, `dcContrib`, `ceContrib`,
`ecsDcSumTotal`, …) that may not survive the redesign. Modalities don't
read those (they read `pitch` / `roll` / `stickX` / `stickY` / `t`
only), so renames don't cascade. `TrackingSample` will get an explicit
refactor when the new simulator types its outputs.

**Risk: stub silently masks regressions.** Code paths that depend on
real DB behaviour (e.g. retry on 5xx, batch-flush back-pressure) aren't
exercised. Mitigation: when the backend lands, reintroduce the v1
failure-paths spec equivalent.

**Cosmetic.** TrackingTask's HUD shows `—` for metric values. Reads
fine; will populate once the simulator returns.

## Alternatives considered

- **Strip the backend hooks entirely.** Cleaner short-term but every
  modality would need rewiring once the backend lands. Keeping the call
  sites makes the swap mechanical.
- **Skeleton the new backend in parallel with Sprint 00.** Out of scope
  for this sprint and being designed as a separate stream.
