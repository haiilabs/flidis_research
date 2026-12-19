# ADR 0007 - Primary control task model

**Status:** Accepted - 2026-05-17.

## Context

FLIDIS v2.2 already had a PFD shell, modality registry, structural pattern
catalog, transactional interpreter, and IndexedDB persistence path. The primary
continuous-control task, however, was still mostly a shell: keyboard/gamepad
input could move pitch and roll, but there was no real task model, no target
sequence, no disturbance generator, no phase model, and no useful tracking
sample stream for analysis.

The paper demo context calls for three primary task types:

- regulator: keep attitude near a target under disturbance
- attitude tracking: follow a moving pitch/roll target
- precision acquisition: acquire a fixed target and hold within tolerance

These tasks are continuous simulator/runtime concerns. They are not
transactional modality patterns and should not be forced through the
interpreter cursor model.

## Decision

Build a dedicated primary-control task model under `src/app/sim` and make the
PFD tracking overlay consume it.

The accepted model is:

```ts
type PrimaryTaskKind =
  | 'regulator'
  | 'attitude-tracking'
  | 'precision-acquisition';
```

Each task kind has a typed config:

- `RegulatorPrimaryTask`: fixed target pitch/roll plus deterministic
  sum-of-sines disturbance preset/seed/onset.
- `AttitudeTrackingPrimaryTask`: moving pitch/roll target with background
  condition (`null`, `coupled`, `decoupled`), plant gain, amplitudes, and
  period.
- `PrecisionAcquisitionPrimaryTask`: fixed pitch/roll target, hold tolerance,
  and hold duration.

`TrackingTask` remains the runtime adapter. It:

- samples the active target and disturbance each animation frame
- writes stick input to the existing flight plant
- emits `TrackingSample` rows through the existing DB buffer
- computes RMSE, NRMSE, control effort, and ECS-style correction metrics
- logs task kind, task phase, disturbance rates, and hold progress
- renders a target reticle and compact HUD metrics over the PFD

The initial local scenario catalog exposes one runnable practice scenario per
task kind until the generated scenario API exists.

## Consequences

**Continuous control stays separate from the interpreter.** The interpreter
continues to own transactional modality behavior. Primary control owns frame
sampling, target state, disturbance, and task phases.

**The sample stream becomes the analysis boundary.** Continuous-task analysis
can start from `TrackingSample` rows keyed by session and time. Transactional
secondary-task analysis continues to use interpreter log entries. Later metrics
can join the two by `sessionId` plus time window.

**Task configs are now scenario data.** Scenarios can select the primary task
kind and parameters without changing the PFD host. The current local scenarios
are placeholders for generated scenarios, not a final scenario API.

**The first precision-acquisition model is attitude-based.** This keeps all
three task kinds inside the same pitch/roll plant and visual overlay. It is a
practical first slice, but future study design may require axis-specific or
instrument-specific acquisition targets.

**`TrackingTask` has more responsibility.** The component now bridges input,
task resolution, metrics, sampling, persistence callbacks, and overlay render.
This is acceptable for the first feature, but the next material change should
extract a runtime hook to keep the component readable.

## Alternatives considered

- **Run primary control through the structural interpreter.** Rejected. The
  interpreter models transactional atom sequences; primary control is a
  continuous frame loop. Forcing continuous tasks into cursor/log semantics
  would make both systems less clear.
- **Wait for the generated scenario API before implementing tasks.** Rejected.
  The task model can be built and tested locally now. Local practice scenarios
  provide a reviewable bridge and keep the eventual API honest.
- **Implement only the regulator until the simulator is final.** Rejected.
  The three task kinds shape the sample schema and UI overlay. Building all
  three at a thin but real level reveals the right shared abstractions.
- **Store separate task-specific sample tables.** Rejected. Optional fields on
  `TrackingSample` keep the DB boundary stable, and task-kind/phase fields are
  enough to segment analysis.
- **Use altitude/airspeed for precision acquisition immediately.** Rejected for
  this slice. The current plant is pitch/roll; attitude acquisition gives a
  complete loop without adding a second instrument-side control law.

## Follow-ups

- Add generated scenario support for task blocks, seeds, participant assignment,
  randomization, and practice/experiment variants.
- Calibrate disturbance presets, tracking target amplitudes, target periods,
  hold tolerances, and task durations against the paper/study design.
- Extract the frame-loop/runtime logic from `TrackingTask` into a
  `usePrimaryControlTask` hook.
- Add visual/browser regression checks for the target reticle and HUD across
  desktop and mobile PFD sizes.
- Decide whether precision acquisition should stay attitude-based or move to a
  dedicated instrument/axis acquisition task.

## Related

- [ADR 0005 - Interpreter design for transactional patterns](0005-interpreter-design.md)
- [ADR 0006 - v2.2 persistence: IndexedDB-backed, interpreter log as schema](0006-indexeddb-persistence.md)
- [Feature retro - Primary control task](../retros/0003-primary-control-task.md)
