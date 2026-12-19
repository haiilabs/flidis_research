# ADR 0014 - Scenario authoring validation

**Status:** Accepted - 2026-05-21.

## Context

Sprint 009 found that authored scenarios could be persisted if the
events field parsed as a JSON array, even when those events advertised
unsupported runtime behavior such as `pause`, `resume`, or `target:
'pfd'`. The schema also carried redundant fields that could diverge:

- `task_duration` and `disturbance.trialDurationS`.
- `disturbance.preset` and regulator `primaryTask.disturbancePreset`.

That made invalid scenarios look saved successfully while the scenario
engine silently ignored or overrode parts of the definition.

## Decision

- `/scenarios` Save and Import must pass through scenario validation
  before persistence.
- Structured scenario fields compile to the canonical event timeline via
  `compileScenario`.
- The raw events JSON editor remains a developer-researcher validation
  surface: invalid imported or hand-authored event JSON is rejected with
  path-specific messages.
- `task_duration` is the canonical trial duration. If legacy
  `disturbance.trialDurationS` is present, it must match.
- `disturbance.preset` is the canonical compiled event-stream preset.
  For regulator scenarios it must match `primaryTask.disturbancePreset`.
- `ScenarioEvent` no longer advertises unsupported `pause`, `resume`, or
  `target: 'pfd'` values.

## Consequences

- Invalid scenarios fail before they can enter IndexedDB.
- Runtime scenario events align with the public TypeScript contract.
- Legacy imported scenarios can still be inspected as unknown JSON and
  receive actionable validation errors.
- Future scenario-editor polish can build on one persistence gate instead
  of duplicating ad hoc checks in UI components.

## Alternatives Considered

### Keep raw events as the persistence source of truth

Rejected. It preserves the old failure mode where structured editor
fields and runtime events diverge silently.

### Delete redundant fields immediately

Rejected for Sprint 009. Keeping optional legacy fields while requiring
agreement gives imported scenarios a clear migration path and avoids a
larger schema migration in the same ticket cluster.

### Let the engine ignore unknown actions and targets

Rejected. Silent no-ops are dangerous in research workflows because the
saved scenario can differ from the trial the participant actually ran.
