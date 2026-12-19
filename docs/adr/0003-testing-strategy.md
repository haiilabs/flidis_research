# ADR 0003 — Testing strategy: Vitest with selective v2.1 adoption

**Status:** Accepted — 2026-05-10

## Context

v2.1 (`flidis-v2.1`) had a comprehensive multi-tier testing suite:
~51 Vitest unit-test files spread across pnpm-workspace packages,
Playwright e2e (`health.spec.ts`, `pfd-trial.spec.ts`,
`failure-paths.spec.ts`), opt-in visual-regression screenshot baselines,
and an opt-in `@axe-core/playwright` colour-contrast smoke. The infra
around it (Turborepo, two preview servers, a deterministic SQLite test
DB provisioned by `tests/e2e/global-setup.ts`) was load-bearing for the
monorepo.

v2.2 is a single React app with no monorepo, no backend yet
(see ADR 0002), and a UI that's about to change with the modality
redesign and two new control task types. We need enough test coverage
that the upcoming work doesn't silently break what we just ported, but
not so much that we maintain tests that don't apply.

## Decision

Adopt the unit-test layer; defer everything else.

### Adopted

- **Vitest + jsdom + `@testing-library/react` + `@testing-library/jest-dom`.**
  Single config ([`vitest.config.ts`](../../vitest.config.ts)), not
  per-package — we're not a monorepo.
- **A small [`src/test/setup.ts`](../../src/test/setup.ts)** for
  jest-dom matchers and jsdom polyfills (`matchMedia`,
  `setPointerCapture`, `AudioContext`, `requestAnimationFrame` —
  jsdom polyfills RAF as `setTimeout`, which keeps animation loops
  alive across tests; we stub it as a no-op).
- **Co-located `*.test.{ts,tsx}` files** next to source. Same
  convention as v2.1's `packages/ui-pfd/src/instruments/AirspeedTape.test.tsx`.
- **Snapshot tests** for the four instruments
  ([`instruments.test.tsx`](../../src/app/components/pfd/instruments.test.tsx))
  — cheap structural lockfile.
- **Reference-equal-props memoization sanity checks** — same render,
  same HTML, no displayName drift.
- **A `MODALITY_REGISTRY` contract test** — analogous to v2.1's
  `modality-contract.test.ts`. Locks IDs unique, shape complete,
  `interactionStyle` valid.
- **Pure-function tests** — `parseSpokenNumber`, `parseATCCommand`,
  `computeSusScore`, `tickAttitude`, `resolveSessionType`.
- **A smoke test that iterates `MODALITY_REGISTRY`** and proves every
  modality mounts under a router. New modalities get smoke coverage
  without writing a new test.

### Deferred

| Tier | Reason |
|---|---|
| Playwright e2e | No backend to point it at. Returns when ADR 0002 is superseded. |
| Visual regression (screenshot baselines) | UI is about to change with the modality redesign; baselines would churn. Revisit after the redesign settles. |
| `@axe-core/playwright` colour-contrast | Can't compute in jsdom; needs a real browser. |
| Sum-of-sines determinism / golden / mean-zero / Nyquist tests | Simulator-specific. Return with the new simulator. |
| Turborepo / monorepo orchestration | Irrelevant for a single-app repo. |

## Consequences

**Coverage where the next sprint will touch.** 63 tests across 10 files,
~25s wall-clock. The modality registry, the host contract, the speech
parsers, and the instrument visuals are all locked in.

**Latent bugs surfaced.** Writing the smoke render test caught five
real bugs that masked in production:

- `parseATCCommand` misclassified "vertical speed" as IAS because the
  IAS pattern matched first.
- `parseATCCommand` returned the wrong value for word-form numbers
  ("speed two five zero" → 7) because param keywords leaked into the
  digit-aggregation phase.
- `useFlightPhysics` returned `setTarget` / `setStickInput` /
  `stepAttitude` / `setDisturbanceRate` / `resetPhysics` as fresh
  function refs every render, breaking any consumer's `useCallback`
  deps.
- PFDHost's overlay setters (`setStagingMask`, `setStagedValues`)
  accepted any new object reference, so modalities calling them in
  idle effects burned re-renders at `flightData` rate.
- All five modalities had `host` in `useEffect` deps, which combined
  with the above caused infinite re-render loops in tests and 60fps
  render storms in production (masked by RAF rate-limiting).

The first two were inherited from v1 unchanged. The latter three were
introduced by the PFDHost refactor and would have surfaced as jank once
the simulator started feeding real disturbance updates.

**Risk: snapshot rot.** Snapshots can age out for legitimate visual
changes. Mitigation: snapshots are committed and require a deliberate
`npm test -- -u` with code review.

**Risk: no e2e coverage.** A regression that only manifests under real
browser concurrent rendering won't be caught. Mitigation: dev server
boot + manual smoke before each sprint commit; e2e returns with the
backend.

## Alternatives considered

- **Skip tests entirely.** The modality redesign and two new control
  task types are exactly the kind of changes where silent regressions
  cost more than the test write-up. Saved more time than it cost (see
  the five bugs above).
- **Adopt Playwright too.** Overkill without a backend. Test surface is
  artificial without a real session lifecycle.
- **Use Jest.** Vitest matches v2.1 (zero-cost migration), is
  ESM-native, and integrates with Vite directly. No reason to diverge.
