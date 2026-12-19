# Structural specification language for FLIDIS modalities

A summary of the spec language adopted by [ADR 0004](../../adr/0004-adopt-structural-spec-language.md), distilled from v2.1 ADRs 0011–0013 and the ICMI'26 paper *A Composable Specification Language for Structural Description of User Interactions in Multimodal Interaction Research*. This is the page to read first if you need to understand what a `Pattern` is in this codebase.

The argument the paper makes — and that the codebase operationalises — is that flat modality labels (`voice`, `touch`) hide structural variation that drives performance and interference. Two interactions that share a label can differ in activation, mechanism, mapping, encoding, temporal profile, feedback, confirmation strategy, and channel-load. A study that aggregates over them aggregates over patterns that load resources differently. The spec language fixes that by describing each interaction structurally so claims about "voice did X" become claims about "this specific pattern with this specific composition did X."

---

## Three layers

The language stacks three layers, each defined by what it composes from.

### Layer 1 — Modality channel

The input surface, not the body part. **Three values:**

| Channel | Meaning | v2.2 surfaces |
|---|---|---|
| `touch` | input via the touchscreen surface — display doubles as input device | PFD touch, on-screen keypad, slider drags, tape gestures |
| `voice` | vocalised input parsed by speech recognition into typed structure | push-to-talk, wake-word continuous listening |
| `physical` | dedicated hardware controls that are not the touchscreen — buttons, hat switches, joystick axes | joystick (Thrustmaster Airbus Edition) for primary control + physical-keypad data entry |

Channels are defined by surface, not body part — the same finger taps a touchscreen and presses a button, but only the touchscreen closes a loop between input and display. Specific devices (e.g. the Thrustmaster Airbus Edition) live one level deeper as **mechanism families**, not as their own channels — `joystick` is a mechanism within `physical`, not a separate modality.

### Layer 2 — Atom

An **atomic interaction** is the smallest cohesive sub-action: one modality, one role, one mechanism, one outcome. Atoms compose into patterns; a pattern's load is the union of its atoms' loads, but pattern-level alone hides the temporal distribution.

```ts
interface Atom {
  modality: 'touch' | 'voice' | 'physical';
  role: 'regulation' | 'pursuit' | 'acquisition'
      | 'target_select' | 'value_entry' | 'navigation'
      | 'confirmation' | 'mode_activation' | 'dismiss';
  signal_structure: 'discrete' | 'continuous';
  mechanism: <modality-specific enum, see below>;
  mapping?: 'absolute' | 'relative' | 'rate';        // continuous-control input
  encoding?: 'symbolic' | 'numeric' | 'categorical' | 'natural_language' | 'constrained_language';
  temporal_profile: 'instant' | 'sustained' | 'hold-release' | 'wake-listen';
  feedback: { channel: 'visual' | 'auditory' | 'proprioceptive' | 'none';
              timing:  'immediate' | 'on-completion' | 'continuous' | 'delayed' };
  confirmation_strategy: 'implicit-by-effect' | 'implicit-by-feedback' | 'explicit-non-modal' | 'explicit-modal';
  // Note: Wickens 4D channel_load is NOT an authored field on Atom;
  // it is derived deterministically via deriveAtomChannelLoad(atom) (ADR 0027).
}
```

#### `role` — what the atom does in a transaction

- `regulation` — continuously hold a controlled variable at a goal state against external disturbance (compensatory tracking; the regulator).
- `pursuit` — continuously hold a moving target on a fixed reference point (pursuit tracking; attitude-tracking task).
- `acquisition` — bring a state from rest to a target value and stabilise there (precision acquisition).
- `target_select` — choose which setpoint (IAS / ALT / HDG / VS) to edit.
- `value_entry` — produce the numeric value.
- `navigation` — reposition a selector without entering data (e.g., joystick hat-switch cursor movement across the keypad).
- `confirmation` — commit the entered value.
- `mode_activation` — open a sub-mode (wake the listener, open the keypad).
- `dismiss` — cancel without commit.

`regulation`, `pursuit`, `acquisition` are the **continuous-kind** roles — they have no commit, no dismiss, no transactional boundary; they run for the running window. The other six are transactional.

`regulation` is from McRuer-style manual-control / aviation human-factors ([McRuer & Krendel 1959](https://doi.org/10.1016/0016-0032\(59\)90091-2); [Wickens 2002](https://doi.org/10.1080/14639220210123806)). The other five are Foley's logical tasks ([Foley, Wallace & Chan 1984](https://doi.org/10.1109/MCG.1984.6429355)) collapsed and renamed for FLIDIS scope. `pursuit` and `acquisition` are v2.2 additions that ADR 0004 documents — they don't exist in v2.1's catalog because v2.1 only had the regulator as a primary task.

#### `mechanism` — modality-specific actions

Mechanisms are not orthogonal to modality. The validator rejects e.g. `{ modality: voice, mechanism: tap }`.

| Modality | Discrete mechanisms | Continuous mechanisms |
|---|---|---|
| `touch` | `tap`, `double-tap`, `long-press` | `drag`, `scroll-gesture`, `pinch` |
| `voice` | `wake-word`, `command-utterance`, `digit-utterance`, `confirm-utterance` | (none) |
| `physical` | `button-press`, `hat-direction` | `axis-displacement` |

In v2.2 the only physical device in scope is the Thrustmaster Airbus Edition joystick; that specificity surfaces in the *pattern ID's mechanism level* (`physical.joystick.*`), not in the channel taxonomy.

#### `mapping` vs `encoding`

Two distinct slots, easy to conflate:

- `mapping` — describes continuous control. `absolute` (input position = value position, e.g. tape-as-slider), `relative` (input displacement = value delta), `rate` (input position = rate of value change, e.g. joystick stick).
- `encoding` — describes symbolic / language input. `numeric`, `symbolic`, `categorical`, `natural_language`, `constrained_language`.

`mapping` is for stick / drag / scroll. `encoding` is for keypad / utterance.

#### `temporal_profile`

How the engagement envelope unfolds: `instant` (single event), `sustained` (held throughout), `hold-release` (held to enable input that's then carried by another modality — push-to-talk), `wake-listen` (passive listening triggered by a wake event).

#### `feedback` and `confirmation_strategy`

Feedback separates **channel** (sensory modality of the response) from **timing** (when relative to input). Confirmation strategy distinguishes the four approaches the error-prevention literature treats as meaningfully different: `implicit-by-effect` (the action's outcome is its own confirmation), `implicit-by-feedback` (snackbar / blip), `explicit-non-modal` (inline undo / "are you sure?"), `explicit-modal` (blocking dialog).

### Layer 3 — Pattern

A named, ordered composition of atoms. Patterns are first-class because:

- Researchers configure scenarios in pattern terms ("use the joystick-keypad pattern"), not atom terms.
- Patterns admit Wickens-style channel-load comparisons by holding the *outcome* fixed while varying the *channel mix*.
- Patterns are the unit at which metrics are aggregated.

```ts
interface Pattern {
  id: string;                       // 'touch.keypad', 'voice.ptt', etc.
  display_name: string;             // human-readable
  kind: 'continuous' | 'transactional';
  modality_signature: Set<Modality>;// derived from atoms
  composition: CompositionNode;     // tree of operators with atoms as leaves
  task_config?: Record<string, unknown>;  // pattern-specific levers (continuous-kind)
  accumulator?: AccumulatorSchema;  // transactional only
  abort?: AbortPolicy;              // transactional only
  channel_load_summary: {           // derived; cached for query speed
    input:    WickensDimension[];
    feedback: WickensDimension[];
  };
}
```

Two pattern **kinds**, distinguished by lifecycle:

| Kind | Lifecycle | Termination | Accumulator |
|---|---|---|---|
| `transactional` | one execution per callout | commit, dismiss, abort, session-end | per-pattern schema; reset on commit |
| `continuous` | one execution per running window | running window ends — no commit | none — live state stream |

In v2.2 the **continuous** kind covers the three primary tasks (`physical.joystick.regulator`, `physical.joystick.attitude-tracking`, `physical.joystick.precision-acquisition`); **transactional** covers the seven secondary patterns, including `physical.joystick.keypad` for joystick-button data entry. This is a v2.2 extension to v2.1's trilogy, which only had one continuous pattern — see "v2.2 deviations from the trilogy" below.

---

## Five operators

Patterns are composition trees whose non-leaf nodes are one of five operators. The operator set is minimum-sufficient: enough for current patterns plus the obvious extensions.

| Operator | Children | Semantics | CARE alignment |
|---|---|---|---|
| `sequence` | ordered ≥ 1 | each child completes before next | Assignment / Complementarity |
| `choice` | unordered ≥ 2 | exactly one child fires | Equivalence |
| `iteration` | one child + explicit `terminator` + bounds | repeats until terminator matches, max reached, or interval_max elapses | structural |
| `parallel` | unordered ≥ 2 | concurrent, independent effects | Complementarity |
| `fusion` | unordered ≥ 2 + `fusion_window` | concurrent, single semantic outcome | Complementarity (bound) |

Notes:

- `optional` is not an operator — it's `iteration { min: 0, max: 1 }`.
- `parallel` vs `fusion`: parallel is "do these in any order, each on its own"; fusion is "do these together, treat the combination as one input." Bolt-style "put-that-there" is the canonical fusion example.
- `iteration` requires an **explicit** `terminator` sub-tree, distinct from the parent sequence's next atom. v2.1's grammar argues this avoids the CTT conflation between *what ends a loop* and *what happens after*. The terminator may also be a `choice` between alternatives.

### Timing constraints

| Constraint | Applies to | Status in v2.2 |
|---|---|---|
| `dwell: ms` | atom (leaf) | typed in `AtomTiming` (minimum hold time / debounce; not currently enforced by the interpreter) |
| `fusion_window: ms` | fusion only | required on `FusionNode` (fusion operator is not yet implemented at runtime) |

*Note:* Node-level `timeout` and `interval_max` timer constraints (and `timers.ts`) were removed from the v2.2 runtime on 2026-05-28; `NodeTiming` and `SequenceTiming` remain as empty extension interfaces in `src/app/spec/types.ts`. Callout-window expiry is owned by the scenario engine, not the pattern interpreter.

### Abort and dismiss

A pattern execution ends in one of: **commit**, **dismiss** (participant cancelled), **abort** (system/validation error), or **incomplete** (session ended mid-execution). Every transactional pattern carries an `abort` policy and a `dismiss` path so the participant can exit without committing an unintended value.

### Accumulator

Each transactional pattern carries a per-execution accumulator — runtime state that atoms read and write. The grammar specifies *access conventions*; the schema is per-pattern. Accumulator state is never persisted; only the committed value reaches the data-entry log.

---

## Wickens 4D channel-load

Each atom carries a **Wickens 4D channel-load record** ([Wickens 2002](https://doi.org/10.1080/14639220210123806), [2008](https://doi.org/10.1518/001872008X288394)) separating input demand (channels needed to produce the input) from feedback demand (channels needed to receive the response).

| Dimension | Values |
|---|---|
| `stage` | `perception` \| `cognition` \| `response` |
| `code` | `verbal` \| `spatial` |
| `sensory` | `visual` \| `auditory` \| `tactile` \| `proprioceptive` |
| `visual_processing` | `focal` \| `ambient` \| `n/a` |

Recorded **at the atom level**, not at the pattern level: pattern-level annotation hides temporal distribution. A pattern whose atoms each load the visual channel briefly differs qualitatively from one whose single atom loads it throughout, even when the union is identical.

`channel_load` is **derived deterministically from atom structure** via `deriveAtomChannelLoad(atom)` ([ADR 0027](../../adr/0027-derived-channel-load.md)); authored per-atom `channel_load` literals and the transitional `channel_load_not_derived` validator guard were removed once Phase 2 of ADR 0027 completed. `deriveChannelLoadSummary(composition)` aggregates atom loads across the composition tree, and `validate.ts` verifies that each pattern's cached `channel_load_summary` matches the derived union (`invalid_channel_load_summary`). The rules (P1–P7, including cognition-stage reinstatement per [ADR 0030](../../adr/0030-mrt-parameterisation-owned-cognition-reinstated.md) and voice verification read per [ADR 0032](../../adr/0032-voice-verification-read.md)) live in `src/app/spec/deriveAtomLoad.ts`:

- **input.response** from `modality` — touch → spatial/tactile, physical → spatial/proprioceptive, voice → verbal/proprioceptive.
- **input.visual-focal** from `modality` — present for touch and physical (and voice confirmation verification read per ADR 0032), absent for non-confirmation voice atoms.
- **input.cognition** — reinstated on both primary and secondary sides per ADR 0030.
- **feedback.visual** from `feedback.channel` — ambient when the dominant feedback channel is auditory (a glance), focal otherwise.
- **feedback.auditory** from `modality` + `role` — verbal-auditory for voice (TTS), spatial-auditory for non-voice *transactional* atoms (deliberate non-speech cues, per [ADR 0018](../../adr/0018-auditory-feedback-load-modeling.md)), none for continuous control atoms.

The pattern's `channel_load_summary` is the deduplicated union of derived atom loads, cached on the pattern object for query speed.

---

## Co-occurrence and interference attribution

(Implemented across `src/app/utils/metrics.ts`, `src/app/components/pfd/hooks/useLogPersistence.ts`, and `src/server/schema.mjs`.)

Three components:

1. **Concurrency contract.** The primary continuous pattern runs uninterrupted across the running window. Transactional secondaries fire on callouts and execute concurrently with the primary. Multiple secondaries may co-execute. The primary never pauses for a secondary; the secondary never blocks the primary.
2. **`pattern_log_entries` persistence.** SQLite table recording every pattern execution's structured lifecycle rows (`execution_start`, atom events, and terminal `execution_commit` / `execution_dismiss` / `execution_abort` / `execution_incomplete`), from which per-execution headers are derived on read (`deriveExecutionHeaders`).
3. **Baseline-and-concurrent attribution.** Primary metrics computed in two flavours: **baseline** (no secondary in flight) and **concurrent-with-X** (secondary of kind X in flight). Their difference is the per-pattern interference delta — the quantity the ordinal Wickens predictor scores. Same-channel competition (e.g., `physical.joystick.keypad` vs. `physical.joystick.regulator`) should produce larger deltas than cross-channel (e.g., `voice.handsfree` vs. `physical.joystick.regulator`). *Note: the per-pattern delta is the coarse, time-collapsed view. The where/when **locus** analysis (RQ2) keeps the attribution per-atom and over time — interference read against each atom's derived load as the pattern's execution sequence unfolds, not as one number per pattern.*

---

## v2.2 deviations from the trilogy

The trilogy and the paper are the source of truth for the spec language. v2.2 deviates in **four** places, all recorded in [ADR 0004](../../adr/0004-adopt-structural-spec-language.md):

1. **`voice.ptt` is the touch-scaffolded variant.** v2.1's catalog reserved bare `voice.ptt` for joystick-button-scaffolded PTT; v2.2 collapses the namespace because no joystick-scaffolded PTT exists in scope. Anyone reading the paper's Figure 1 alongside this catalog should know the rebinding.
2. **Three continuous primary tasks**, not one. `regulation`, `pursuit`, `acquisition` are all valid roles for a continuous-kind pattern's single atom; v2.1's grammar required `role: regulation`. The new roles are needed for `physical.joystick.attitude-tracking` (pursuit) and `physical.joystick.precision-acquisition` (acquisition).
3. **Patterns are TypeScript files**, not YAML. Cheaper for a no-Python codebase; unchanged in shape.
4. **ID convention is a three-level dotted hierarchy** `<channel>.<mechanism>.<variant>`. Variant is optional when there's only one variant of a mechanism — hence `touch.keypad`, `voice.ptt`, `voice.handsfree` (two levels) sit alongside `touch.slider.multi`, `physical.joystick.regulator` (three levels). Hyphens are reserved for multi-word names *within a single level* (`attitude-tracking`, `precision-acquisition`). v2.1 used dots within (`touch.slider.single`); the only difference here is that the rule is now explicit, and `voice.handsfree` is treated as one word per user preference where the paper uses `voice.hands-free`.

Channel taxonomy is `{ touch, voice, physical }` — same as v2.1 / the paper. The Thrustmaster Edition is a *mechanism* within physical, not a channel.

## Conflicts surfaced during the import

Two specific items where the trilogy + paper + Sprint 0 work didn't immediately agree, resolved by ADR 0004:

- **The paper's Figure 1 shows `voice.ptt` with a physical button** for activation. v2.2's `voice.ptt` activates via a touchscreen button. This is the same structural pattern *modulo the activation channel*; the paper's modality_signature is `{ voice, physical }`, v2.2's is `{ touch, voice }`. They are *not the same pattern* under the spec language even though they share the label. ADR 0004 names the v2.2 variant as canonical.
- **ADR 0012's continuous-kind validator forbade non-`regulation` continuous roles.** The paper's later task-set snapshot describes three continuous primary tasks (regulator, attitude tracking, precision acquisition), but ADR 0012 was written when only the regulator existed. v2.2 extends the role enum and softens the validator constraint; ADR 0012 stays the v2.1 source of truth for the trilogy as published.

## Where things live in the codebase

- **Types.** `src/app/spec/types.ts`.
- **Derived channel-load.** `src/app/spec/deriveAtomLoad.ts` and `src/app/spec/derive.ts`.
- **Validator.** `src/app/spec/validate.ts`.
- **Pattern catalog.** `src/app/spec/patterns/{pattern-id}.ts` — one file per pattern; `index.ts` exports the 10-pattern catalog and lookup helpers.
- **Modality binding.** `src/app/components/pfd/modalities/index.ts` — `MODALITY_REGISTRY` binds each UI modality to its `spec: Pattern`.
- **Interpreter.** `src/app/spec/interpreter/` (transactional execution engine + React hook).
- **Persistence.** `src/app/components/pfd/hooks/useLogPersistence.ts` → `pattern_log_entries` table in `src/server/schema.mjs`.

## References

- v2.1 ADR 0011 — interaction taxonomy (three-layer model).
- v2.1 ADR 0012 — composition grammar (operators, timing, abort semantics).
- v2.1 ADR 0013 — primary–secondary co-occurrence (concurrency model + persistence + attribution).
- ICMI'26 paper — *A Composable Specification Language for Structural Description of User Interactions in Multimodal Interaction Research*.
- ADR 0004 — adopt the structural-spec language for v2.2 modalities.
- ADR 0001 — PFDHost + modality registry (the surface this language extends).
