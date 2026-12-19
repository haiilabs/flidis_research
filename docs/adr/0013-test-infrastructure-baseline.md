# ADR 0013 - Test infrastructure baseline

**Status:** Accepted - 2026-05-21.

## Context

Sprint 009 started with the full Vitest suite timing out and inherited
two Sprint 008 mitigations:

- `vitest.config.ts` forced the `forks` pool with a 4 GB old-space heap.
- CI split Vitest into three shards to avoid the same heap pressure.

The root causes were test lifecycle issues rather than production heap
requirements:

- Testing Library cleanup was not registered because Vitest runs with
  `globals: false`.
- `useScenarioEngine.test.ts` created fresh ref objects during render,
  causing the running-engine effect to churn.
- Scenario-engine lifecycle tests used real timers, leaving interval
  handles active during grouped runs.

Sprint 009 also moved CI off Node 20. The official Node.js release
schedule marks 20.x as end-of-life on 2026-04-30 and 24.x as Active LTS
until it enters maintenance on 2026-10-20:
https://github.com/nodejs/Release

## Decision

- Register Testing Library cleanup centrally in `src/test/setup.ts`.
- Keep lifecycle hook tests responsible for stable refs and explicit
  fake-timer cleanup.
- Run Vitest with the standard worker-thread pool.
- Run CI on Node.js 24.
- Run CI with one normal `npm test` invocation rather than sharded test
  commands.

## Consequences

- Local and CI test behavior are aligned around the same command:
  `npm test`.
- The suite no longer depends on large per-worker heaps for correctness.
- CI runtime is simpler to read and easier to diagnose when a test fails.
- Future test hangs should be treated as lifecycle cleanup bugs first,
  before adding heap or sharding workarounds.

## Alternatives Considered

### Keep forks and the 4 GB heap

Rejected. The full suite now passes under worker threads after cleanup
fixes, so the heap workaround would preserve stale operational lore.

### Keep CI shards for extra isolation

Rejected for now. Shards add workflow noise and make local/CI parity
weaker. They remain a fallback if a future data-heavy suite genuinely
needs isolation.

### Stay on Node 20 until a dependency forces the move

Rejected. Node 20 is past end-of-life as of 2026-04-30. Node 24 is the
current Active LTS line and matches the local verification runtime used
for this sprint.
