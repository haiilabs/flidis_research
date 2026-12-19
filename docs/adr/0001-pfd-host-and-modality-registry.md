# ADR 0001 — PFDHost + Modality Registry

**Status:** Accepted — 2026-05-10

## Context

v1 (`flightdecksim`) had six PFD pages — `SliderPFD`, `KeypadPFD`,
`SpeechPFD`, `HandsFreePFD`, `MultimodalPFD`, `DirectPFD` — totalling
**4006 lines**. The first ~200 lines of each were identical scaffolding:
DB / metric refs, the same hook calls (`useFlightPhysics`,
`useScenarioEngine`, `useResearcherBroadcast`, `useParticipantAutoStart`),
the same `fullReset` / `startDBSession` / `handleSessionChange` /
`handleTrackingSample` / `handleSessionEnd` / `logCalloutResponse`
helpers, and the same `<SessionBar>` → `<PrimaryFlightDisplay>` →
`<AssessmentOverlay>` render shell. Only the control panel to the left
of the PFD differed per modality.

Two new control task types are coming, and the existing modalities will
be redesigned. Forking the scaffolding once again would lock in 30%+
duplication forever.

## Decision

A single host component with a pluggable modality registry.

[`PFDHost`](../../src/app/components/pfd/PFDHost.tsx) owns:

- Session / metric refs (`sessionIdRef`, `latestRmseRef`, …).
- All hooks (physics, scenario engine, researcher broadcast, participant
  auto-start).
- The DB session lifecycle (`startDBSession`, `fullReset`,
  `handleSessionChange`, `handleTrackingSample`, `handleSessionEnd`).
- The `<SessionBar>` → `<PrimaryFlightDisplay>` → `<AssessmentOverlay>`
  layout.
- The default `activeTargets` derivation (physics-vs-target diff). The
  modality contributes a *staging mask* that's OR-merged in.

Each modality is a `React.FC<ModalityProps>` exported from
[`components/pfd/modalities/`](../../src/app/components/pfd/modalities/)
that:

- Owns its internal state (active mode, scratchpad, speech phase, …).
- Reads `host.flightData`, `host.targets`, `host.timeElapsed`,
  `host.activeCallout`, `host.activeScenario`.
- Calls `host.setTarget(...)` to commit values.
- Calls `host.logDataEntry(...)` and `host.logCalloutResponse(...)` for
  logging.
- Pushes overlays via `host.setStagingMask(...)`,
  `host.setStagedValues(...)`.
- Optionally registers tape pointer handlers
  (`host.registerTapeHandlers`) for tape-driven modalities (Direct).
- Optionally injects extra widgets into SessionBar
  (`host.setSessionBarExtra`) for modalities that need a per-mode toggle
  (Slider's multi/single switch).
- Registers an on-reset callback (`host.registerOnReset`) so PFDHost can
  clear modality-local state during `fullReset`.

[`MODALITY_REGISTRY`](../../src/app/components/pfd/modalities/index.ts)
lists each modality (`id`, `label`, `icon`, `accent`, `description`,
`interactionStyle`, `Controls`, optional `panelWidth`). The router
collapses to one route — `/pfd/:modalityId` — and the sidebar nav and
home page cards iterate the registry.

## Consequences

**Net effect.** PFD pages: 4006 lines → ~1480 lines (PFDHost ~330 + five
modalities ~150–300 each). 63% reduction with no UX change. Adding a
new modality is one new file plus one registry entry; router, sidebar,
and home cards pick it up automatically.

**Risk: contract is load-bearing.** `ModalityProps` / `HostContext`
changes ripple through every modality. Mitigation:
[`modalities.test.ts`](../../src/app/components/pfd/modalities/modalities.test.ts)
locks the registry shape, and
[`PFDHost.test.tsx`](../../src/app/components/pfd/PFDHost.test.tsx)
iterates the registry and proves every modality mounts. New modalities
get test coverage without writing a new test.

**Risk: re-render loops if host setters aren't stable.** Modalities call
`host.setStagingMask({})` etc. inside `useEffect`s. If those setters
aren't `useCallback`-stable, listing `host` in deps triggers infinite
re-renders. Mitigation: PFDHost wraps the overlay setters in
structural-equality bail-outs, and
[`useFlightPhysics`](../../src/app/hooks/useFlightPhysics.ts) returns
all its setters via `useCallback`. Two render-loop bugs were caught and
fixed during Sprint 00.

## Alternatives considered

- **Keep one page per modality** (status quo from v1). Rejected: 4006
  lines of duplication, fragile to fan-out.
- **HOC wrapping each modality** (`withPFDHost(Modality)`). Less
  flexible — wrapped components can't easily push overlays back to the
  host — and TypeScript ergonomics are worse.
- **Render-prop pattern** (`<PFDHost render={(host) => <SliderControls
  host={host} />}>`). Equivalent in power but uglier at every call site.
