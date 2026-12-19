# ADR 0011 — Scenario engine rebuild: run-to-completion lifecycle, IDB persistence, authoring UI, reactive triggers

**Status:** Accepted — 2026-05-20.

## Context

The scenario engine has been load-bearing since Sprint 0 but
mechanically frozen — flat time-driven events, hardcoded
`LOCAL_SCENARIOS`, play / pause / reset runtime. Sprint 006 closed
with the user flagging three friction points that
[docs/scoping/scenario-engine-rethink.md](../scoping/scenario-engine-rethink.md)
captured:

1. **Authoring** is code-only.
2. **Runtime control** is play / pause / reset with no completion
   semantics for the data layer.
3. **Sequencing** is time-only — no reactive / state-conditional
   events.

Two further items landed at the close of Sprint 006 and were carried
into the scoping doc:

- **Run-to-completion lifecycle preference.** The user prefers a
  single Start button; once running, the scenario runs to its
  configured `task_duration` and ends. Any interruption is
  recorded as incomplete and filtered out of default analysis. This
  removes pause / resume entirely.
- **Auto-restart loop bug.** `pendingPlayRef.current` isn't cleared
  on completion, so `fullReset`'s zero-timer triggers the auto-play
  effect again. One-line hotfix exists; bundled here because the
  auto-play / pause / reset coupling is exactly what the new
  lifecycle dismantles.

The scoping conversation on 2026-05-20 resolved two pivotal
scoping questions:

- **Shape:** Shape C — unified ADR + vertical slice across all three
  axes. Shapes A and B can't cover the lifecycle carry-over without
  scope expansion anyway.
- **Audience:** developer-researcher only. Editor is utilitarian;
  code-authoring stays as an escape hatch. Non-developer / multi-PI
  audiences are Sprint 008+ concerns.

Sprint 007 ships a vertical slice covering the three friction points
+ the lifecycle carry-over + the bug fix. Reactive sequencing lands
as one proof-of-concept trigger rather than a full DSL — the slice
demonstrates the shape; the catalogue grows in follow-up sprints
when concrete authoring needs surface.

## Decision

### Decision 1 — Run-to-completion lifecycle

**Replace `play` / `pause` / `reset` with `start` / `abandon`.**

The model:

| State                | Allowed transitions                                       |
|----------------------|-----------------------------------------------------------|
| `idle`               | → `running` via `start()` (requires a scenario picked)    |
| `running`            | → `completed` automatically at `t >= task_duration`       |
|                      | → `abandoned` via `abandon(reason)`                       |
|                      | → `orphaned` if the page unloads mid-run (resolved at next boot) |
| `completed` / `abandoned` / `orphaned` | terminal — pick a new scenario to reset |

Concrete changes:

- **`useScenarioEngine`**: drop `paused` from `TrackingState.status`;
  drop the `pause` / `resume` `ScenarioEvent.action` values. Drop
  exported `pause()`. Rename `reset()` → `abandon(reason?: string)`.
  Add `outcome: 'completed' | 'abandoned' | 'orphaned' | null` to
  the engine's exported state. `scenarioCompleted` becomes a
  derived `outcome !== null` for backward-compatible reads (used
  by PFDHost's completion useEffect).
- **`SessionBar`**: one button — `Start` when `outcome === null`
  and a scenario is picked; disabled while running. An explicit
  `Abandon` button is available while running for the cases where
  the researcher needs to end early.
- **`SessionSummary`** (`db.ts`): new field
  `outcome: 'completed' | 'abandoned' | 'orphaned'`. Required on
  every finalised session. `finaliseSession` writes whatever the
  engine emits.
- **`/results`**: filter to `outcome === 'completed'` by default;
  add an "Include incomplete" toggle in the header that loosens
  the filter to all outcomes.
- **Auto-restart bug fix**: `pendingPlayRef.current = false` on
  completion / abandon. Implementation lives inside
  `useScenarioEngine`'s state transitions or PFDHost's
  reset-on-completion effect — wherever cleaner under the new
  state model.

**No auto-start.** Picking a scenario does not begin the run. The
participant always clicks **Start** explicitly so they're in control
of the play sequence. This drops the prior `pendingPlayRef`
auto-play indirection entirely (which was the Sprint 006
auto-restart bug's home). `useParticipantAutoStart` keeps its
URL-driven scenario pre-pick behaviour but no longer triggers
auto-start either — URL just preloads the picker.

Revised mid-Ticket-01 on 2026-05-20 after the user surfaced a
preference for an explicit play sequence. The earlier ADR text
described `setAutoStartRequested(true)` as the practice-scenario
shortcut; that path is gone.

### Decision 2 — Scenarios persisted in IndexedDB

**New `scenarios` object store; `useScenarios` reads from IDB
with `LOCAL_SCENARIOS` as a one-time seed.**

Schema (`pattern_log_entries`'s neighbour):

```ts
// idb.ts — db.version bumps 1 → 2
const scenarios = db.createObjectStore('scenarios', { keyPath: 'id' });
scenarios.createIndex('scenarioType',    'params.scenarioType');
scenarios.createIndex('lastModifiedAt',  'lastModifiedAt');
```

Row shape:

```ts
interface ScenarioRow {
  id:               string;                  // matches GeneratedScenario.id
  createdAt:        Date;
  lastModifiedAt:   Date;
  params:           GeneratedScenario;       // the existing schema, unchanged
}
```

`DB` gains four methods:

```ts
DB.listScenarios():                      Promise<ScenarioRow[]>;
DB.getScenario(id: string):              Promise<ScenarioRow | undefined>;
DB.saveScenario(params: GeneratedScenario): Promise<void>;
DB.deleteScenario(id: string):           Promise<void>;
```

Migration: on first open at `db.version = 2`, if the new store is
empty, seed it with the existing `LOCAL_SCENARIOS` array. The
existing module-level `LOCAL_SCENARIOS` const stays in
`useScenarios.ts` as the seed source; `useScenarios()` reads from
IDB after seeding. The dev escape hatch (edit the const, reset the
DB) stays viable.

`Scenario` keeps its current shape. No schema changes; persistence
is additive.

### Decision 3 — Authoring UI (utilitarian)

**New `/scenarios` route + a new modality-shaped scenario editor
component.** Form-based for the structured fields; raw JSON view
for the events array (because editing 5–10 timed events in a form
is worse than editing JSON for a developer-author).

The route surfaces:

- **List view**: every persisted scenario, columns for `name`,
  `scenarioType`, `task_duration`, `primaryTask.kind`. Actions per
  row: edit, duplicate, delete, export (single-file JSON).
- **Editor view**: form fields for top-level `Scenario` properties
  (`id`, `name`, `scenarioType`, `task_duration`, `primaryTask.*`,
  `disturbance.*`, `sensitivity`, `description`); a CodeMirror-ish
  textarea for the `events` array as JSON with structural
  validation on save.
- **Toolbar**: New, Import (file), Save, Cancel.

Validation is structural (matches the existing `Scenario` /
`GeneratedScenario` types, primary-task kind is one of the known
values) + light correctness (`task_duration > 0`, `events` is a
valid JSON array of `ScenarioEvent` shapes). Because the editor is aimed at
researcher-developers, the bar is utilitarian — error
messages identify the problem clearly but don't hand-hold the
author. The code-authoring path (edit `LOCAL_SCENARIOS`, reseed
the DB via the existing dev tools) stays viable as an escape
hatch.

Sidebar nav gets a new "Scenarios" link next to "Metrics."

### Decision 4 — One reactive event type as proof-of-concept

**Add a `trigger?` field to `ScenarioEvent`.** When absent, the
event fires at `time` (existing behaviour). When present, the event
fires when the trigger condition is met, with `time` acting as a
not-before floor.

Sprint 007 ships exactly one trigger:

```ts
type ScenarioEventTrigger =
  | { kind: 'rmse_exceeds'; threshold: number; sustainedForS: number };
```

Semantics: while the scenario is running, if `latestRmseRef.current`
has been above `threshold` continuously for `sustainedForS` seconds
AND `time` has been reached, the event fires. This is the
"adaptive difficulty" trigger Wickens-MRT research routinely calls
out — it lets a scenario raise sensitivity / introduce disturbance
only when the participant is actually struggling.

Why this trigger first:

- **Self-contained.** Reads from `latestRmseRef` which PFDHost
  already maintains. No cross-system wiring (the interpreter
  doesn't need to expose events to the scenario engine for this
  one).
- **Paper-relevant.** Adaptive difficulty is part of the
  dual-task interference story the v2.2 study is built around.
- **Demonstrates the DSL shape.** A `trigger` discriminated union
  is the right schema for richer triggers later
  (`pattern_committed`, `time_in_phase`, etc.). The slice
  validates the shape without locking the full DSL design.

The reactive-event implementation lives in `useScenarioEngine`'s
tick loop. On every tick, before dispatching time-only events,
check pending events with `trigger`s against the current
ref values + the trigger's sustained-state ref.

### Decision 5 — What we DON'T do in Sprint 007

- **No multi-PI authoring affordances.** No sharing, no attribution,
  no versioning, no scenario library UI beyond list + edit + import
  + export. Per the audience decision: developer-researcher only.
  Multi-PI is a Sprint 008+ concern when the audience expands.
- **No full sequencing DSL.** One trigger ships; the catalogue
  grows when concrete authoring needs surface. Branching, dynamic
  difficulty beyond the one trigger, conditional event chains —
  not in scope.
- **No live updates** in `/results` or `/scenarios`. Refresh
  button stays the model.
- **No mid-scenario controls** beyond Start / Abandon. No skip,
  no preview, no callout override.
- **No predictor sensitivity work** (carried from Sprint 006). Out
  of scope; this sprint is engine + authoring, not analysis.

## Consequences

**`db.version` bumps to 2.** First IDB schema migration in v2.2's
life. The migration is purely additive (new store, no changes to
existing) and idempotent (seeds only if empty), so it's safe to
roll forward and backward. `applyMigrations` already has the
`if (oldVersion < N)` template from ADR 0006.

**`SessionSummary.outcome` becomes required.** Existing sessions
in IDB don't have it — analysis treats them as `outcome:
'orphaned'` for the purposes of the `/results` filter (the safe
default — they predate the lifecycle, can't be claimed as
'completed'). One-time migration on read; no DB rewrite.

**Sprint scope is ~5 tickets** — bigger than past sprints. The
vertical-slice shape demands surface across engine + DB +
authoring UI + reactive trigger + retro. Pure-layer-first ticket
sequencing still applies: lifecycle changes are mostly engine
internals; persistence is pure DB + read helpers; authoring UI
is the last big surface; reactive trigger is a small additive
patch. Each ticket reviewable in isolation.

**Auto-restart bug fixes as a side effect of T01.** Bundled per the
user's call on 2026-05-19. The new state model doesn't have a
`pendingPlayRef` in the same shape, so the original bug evaporates
rather than getting patched.

**`/results` view filters by `outcome === 'completed'` by default.**
This changes existing reads — researchers who previously saw
*all* sessions will now see *completed only* unless they flip the
toggle. The filter is conservative-safe (showing fewer rows by
default is less misleading than showing incomplete data
unlabelled).

**Code-authoring escape hatch stays viable.** `LOCAL_SCENARIOS`
lives on as the seed source; resetting the DB returns to it. This
is the developer-researcher's bail-out when the editor doesn't fit
a use case.

## Alternatives considered

- **Keep pause / resume.** Cleaner from a session-pause perspective
  (interruptions like phone calls, lab equipment swaps mid-run),
  but the data-analysis story is messier (a paused run is neither
  completed nor incomplete cleanly). Rejected per user preference;
  the run-to-completion semantic matches the study's data-integrity
  needs better.
- **Full DSL in Sprint 007.** Branching events, conditional event
  chains, adaptive difficulty curves. Tempting because the
  authoring UI naturally surfaces "what triggers are available?"
  But the DSL design is its own scope — easily eats a whole
  sprint and risks bikeshedding without concrete authoring use
  cases. One trigger validates the shape; the catalogue grows on
  demand.
- **Pattern-commit-triggered events** as the proof-of-concept
  instead of RMSE. Pros: more paper-relevant (dual-task secondaries
  drive the trigger). Cons: requires cross-system wiring — the
  interpreter has to broadcast `execution_commit` to the scenario
  engine. Bigger Sprint 007 surface for marginal gain. Defer to
  Sprint 008 once the `trigger` schema is in place.
- **JSON-only authoring** (skip the form layer). Pros: even faster
  to ship; matches "utilitarian" most literally. Cons: even a
  developer-author would rather not type `kind: 'precision-
  acquisition'` ten times. The form + JSON-events hybrid is the
  right compromise.
- **Defer auto-restart bug** instead of bundling. Pros: clean
  separation between hotfix and refactor. Cons: the new lifecycle
  state model removes the bug's root cause; landing them together
  is the natural touch. User explicitly chose to bundle.

## Follow-ups (Sprint 008+)

- **Full reactive sequencing DSL.** More trigger kinds
  (`pattern_committed`, `time_in_phase`, `previous_event_fired`,
  `metric_below_threshold`); event-to-event references; possibly
  branching (`if-fired-then-X-else-Y`).
- **Non-developer authoring polish.** Validation guardrails,
  preview before save, error explanations, schema-aware
  defaults. Promoted from "out of scope" to "next priority" if/when
  the audience expands.
- **Multi-PI authoring affordances.** Sharing, attribution,
  versioning. Library / catalogue UI.
- **Mid-scenario runtime controls.** Skip, preview timeline,
  callout override.
- **Live `/results` updates** subscribing to IDB writes.
- **PFDHost emit-pipeline integration test.** Still carried from
  Sprint 004's retro. Natural to land alongside T01 since both
  touch PFDHost's lifecycle handlers.
- **Scenario import-from-CSV / template gallery.** Convenience
  authoring affordances that didn't make Sprint 007's cut.

## Related

- [ADR 0001 — PFDHost + Modality Registry](0001-pfd-host-and-modality-registry.md) — the host this rebuild touches
- [ADR 0002 — Stubbed backend boundary](0002-stubbed-backend-boundary.md) — set the DB API surface that IDB extends here
- [ADR 0006 — IndexedDB persistence](0006-indexeddb-persistence.md) — the migration template `applyMigrations` uses
- [ADR 0008 — Continuous-pattern execution emission](0008-continuous-pattern-execution-emission.md) — the `outcome` filter touches the results view
- [docs/scoping/scenario-engine-rethink.md](../scoping/scenario-engine-rethink.md) — the discussion-starter; this ADR is the resolution
- [Sprint 006 retro](../retros/0007-wickens-predictor.md) — surfaced the auto-restart bug + lifecycle preference
