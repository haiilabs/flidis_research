# ADR 0027 - Channel-load: annotated → derived-and-validated

Status: Accepted (amended 2026-06-15 by ADR 0030 — see amendment note below)
Date: 2026-06-07 (P5 cognition-stage refinement added 2026-06-07)

Refines: ADR 0004 (structural spec language), ADR 0009 / ADR 0010 (Wickens-MRT
attribution + predictor), ADR 0018 (auditory feedback load modeling).

> **Amendment (2026-06-15, [ADR 0030](0030-mrt-parameterisation-owned-cognition-reinstated.md)).**
> Two changes to the cognition-stage treatment described below:
>
> - **P5's scoring-exclusion is REVERSED.** The text below states the MRT
>   predictor *excludes* cognition-stage dimensions (`flidisPredictor.ts` filters
>   `stage === 'cognition'`) and that P5 "changes no predicted score." That is no
>   longer true. Cognition is now **scored**, *amodally* — for any dimension pair
>   involving a cognition channel the sensory axis is averaged (cognition has no
>   sensory modality, per Wickens) rather than compared. The frozen prediction
>   matrix consequently moved from 2.30/2.20/1.70 to 2.108/2.000/1.700 (ordering
>   preserved). Read every "EXCLUDED from the MRT score" / "byte-for-byte
>   unchanged" statement below as superseded.
> - **P6 added (cognition-spatial).** A new derivation rule emits
>   `COGNITION_SPATIAL` for continuous-control atoms (the `CONTINUOUS_ROLES`
>   tracking estimate-observe-adjust loop) and for `navigation` atoms (holding a
>   selector position). This gives the continuous regulator task a
>   cognition-spatial demand and the joystick a cognition-spatial demand (hat
>   navigation) on top of its cognition-verbal (numeric entry). The two-trigger
>   cognition rule is now P5 (verbal) + P6 (spatial). See ADR 0030 §1.

## Context

Every atom in the spec language carries a Wickens 4D `channel_load` record
(`input` + `feedback` lists of `WickensDimension`). Until now these were
**hand-authored per atom**. The pattern-level `channel_load_summary` is the
deduped union over atoms, and the Wickens-MRT predictor
(`flidisPredictor.ts`) consumes `channel_load_summary.input` as each
pattern's demand vector.

This creates a circularity in the MRT operationalisation test (RQ2: does the
predicted interference ranking match observed dual-task interference?). If
`channel_load` is a free per-atom judgement, the author can — even
unintentionally — shape the annotations toward the interference pattern they
expect, and the predictor then "confirms" annotations rather than structure.
The predictor would be fitting the author's intuition, not the designed
interface. For the test to mean anything, channel-load must be a function of
the interface's *designed structure*, fixed before any interference data
exists.

## Decision

Make `channel_load` a **deterministic function of the atom's structural
fields**, retain the authored literal, and **validate** the literal against
the derived value (the same store-derive-validate philosophy already used for
`channel_load_summary` and `modality_signature` in `derive.ts`).

- New module `src/app/spec/deriveAtomLoad.ts` exports
  `deriveAtomChannelLoad(atom): ChannelLoad`, composed of small contribution
  tables (each with a one-line Wickens justification).
- `validate.ts` adds error code `channel_load_not_derived`: for every atom,
  `deriveAtomChannelLoad(atom)` must deep-equal the authored `channel_load`,
  order-insensitive on each dimension list (matching how `derive.ts`
  dedupes).
- The literal is now a *provable* function of structure + one frozen rule —
  that is the circularity fix even with the literal kept.

### The rule

Inputs read: `modality`, `role`, `mechanism`, `mapping`, `encoding`,
`feedback.channel`, `temporal_profile`, `signal_structure`. In this catalog
the load is fully determined by `modality`, `role`, and `feedback.channel`;
the other fields are available to the rule but currently add nothing (see
parameter P2).

INPUT:

- **input.response** (from `modality`): touch → spatial/tactile;
  physical → spatial/proprioceptive; voice → verbal/proprioceptive. Carries
  the atom's code (spatial vs verbal).
- **input.perceptual-acquisition** (from `modality`): a focal-visual target
  acquisition demand, present for touch and physical (the act is aimed at a
  surface the participant foveates), absent for voice.

FEEDBACK:

- **feedback.visual** (from `feedback.channel`): one visual dimension always;
  AMBIENT when the dominant `feedback.channel` is auditory (a glance, no
  foveated readout), FOCAL otherwise.
- **feedback.auditory** (from `modality` + `role`): voice → verbal-auditory
  (TTS / spoken confirmation); non-voice transactional → spatial-auditory
  (deliberate non-speech cues, per ADR 0018); continuous control atoms → none
  (no sonified feedback path).

INPUT cognition (added 2026-06-07, parameter P5):

- **input.cognition** (from `role` + `encoding`): a verbal-coded `value_entry`
  atom (`encoding` ∈ {`numeric`, `symbolic`, `natural_language`,
  `constrained_language`}) carries a cognition-stage, verbal-code dimension —
  the working-memory / encode cost of resolving and holding the value before
  it is produced. A *spatial* `value_entry` (a continuous `mapping`: drag /
  scroll on a tape or slider, with no verbal encoding) carries **no** cognition
  dimension; its value entry is perceptual-motor, not verbal-WM. Non-`value_entry`
  atoms carry none. **This dimension is recorded in the channel-load but
  EXCLUDED from the MRT predictor's score** (see Consequences / P5).

### Frozen theoretical parameters (the rule's commitments)

These are the named, documented choices that make the rule a *commitment*
rather than a curve-fit. They are frozen **before** any interference data
(pre-registration). They are recorded in the `deriveAtomLoad.ts` header as
P1–P4:

- **P1** — Input visual-focal acquisition is present iff the participant must
  foveate a target to act (touch, physical) and absent for voice.
- **P2** — The verbal/spatial *code* is carried by the response dimension;
  `encoding` (numeric / natural_language / …) describes the value produced,
  not a separate *perceptual* input channel. Value readback/check lives on the
  feedback side, not input. So `encoding` adds no *perception*-stage input
  dimension, and `mapping` adds no input dimension. *(Revised by P5: `encoding`
  does add a* cognition*-stage input dimension — the WM/encode cost — for
  verbal-coded `value_entry` atoms. P2 still holds for the perception stage.)*
- **P3** — Feedback visual processing is AMBIENT when `feedback.channel` is
  auditory, FOCAL otherwise.
- **P4** — Feedback auditory load: verbal-auditory for voice; spatial-auditory
  for non-voice transactional atoms; none for continuous control atoms
  (continuous-ness read from `role`).
- **P5** (added 2026-06-07) — `encoding` adds a **cognition-stage** input
  dimension (`COGNITION_VERBAL`: stage `cognition`, code `verbal`) for
  verbal-coded `value_entry` atoms (`numeric` / `symbolic` / `natural_language`
  / `constrained_language`) — the working-memory / encode cost of resolving and
  holding the value. A *spatial* `value_entry` (continuous `mapping`, no verbal
  encoding — drag/scroll on a tape/slider) gets none; non-`value_entry` atoms
  get none. **The MRT predictor EXCLUDES cognition-stage dimensions from its
  score** (`flidisPredictor.ts` filters `stage === 'cognition'`); the WM /
  initiation load is interpreted via the rival interruption / threaded-cognition
  account (Altmann & Trafton, 2002; Lu/Riggs), **not** MRT. The `sensory`
  field on `COGNITION_VERBAL` is `auditory` as a phonological-loop convention
  only; it satisfies the 4-field type and is never read by the score. P5 records
  WM load structurally **without changing any predicted score** (the 2.30 /
  2.20 / 1.70 prediction matrix is unchanged — verified in
  `flidisPredictor.test.ts`).

### Diff against the authored catalog

The rule reproduces **all 11 patterns' authored atom loads with zero
annotation corrections**. The store-derive-validate guard therefore passes
the entire catalog as authored — the hand annotations were already internally
consistent with a single structural rule. (The only edits were to a
hand-rolled fixture in `validate.test.ts` whose deliberately-minimal
`channel_load` was never a real atom; it was updated to the structurally
correct touch-tap load.)

## Consequences

- `channel_load` can no longer be a free per-atom judgement: the validator
  rejects any atom whose literal diverges from the structural rule. The MRT
  operationalisation test is no longer circular — the predictor's demand
  vectors are a frozen function of designed structure.
- The rule is the unit of theoretical commitment. Changing channel-load now
  means changing the rule (and recording why here), not editing one
  annotation in isolation.
- `flidisPredictor.ts` now **filters `stage === 'cognition'`** out of the
  input demand vector before scoring (P5). Because the only cognition-stage
  dimension is the newly added WM dimension, and it is filtered before scoring,
  the predicted scores are **byte-for-byte unchanged** (the 2.30 / 2.20 / 1.70
  formal prediction matrix holds). The MRT score remains the perception /
  response resource overlap only. The cognition-stage load it carries is the
  province of the rival interruption / threaded-cognition analysis, not the MRT
  predictor.
- The pattern-level `channel_load_summary.input` for the verbal-coded
  data-entry patterns (`touch.keypad`, `voice.ptt`, `voice.handsfree`) now
  includes the cognition dimension; the spatial-entry patterns
  (`touch.slider.single`, `touch.slider.multi`, `touch.gesture.tape`) and the
  `physical.joystick.keypad` (whose `value_entry` is a hat-direction with no
  `encoding`) do not.

## Pre-registration stance

The rule and its parameters P1–P4 are frozen in `deriveAtomLoad.ts` before any
human dual-task interference data exists (bench-test regulator data only, no
secondary-task interference). The rule was never tuned to make a predicted
interference ranking come out a particular way; it encodes structural
commitments only.

**Re-freeze note (2026-06-07, P5).** P5 was added while still pre-data (no
secondary-task interference collected). It is a documented refinement of the
frozen rule: it *adds* a structural record of WM/encode load that was
previously unrepresented (the `stage` axis only ever emitted
perception/response), and explicitly routes that load away from the MRT score
to the rival interruption / threaded-cognition account. Because the predictor
excludes cognition-stage dimensions, P5 changes **no** predicted interference
score; the MRT operationalisation and its pre-registered prediction matrix
(2.30 / 2.20 / 1.70) are untouched. The rule is re-frozen with P1–P5 as the
standing commitment.

## Follow-ups

- **Phase 2 (gated on controller review of this diff): strip the literals.**
  Once the controller accepts the rule, `channel_load` can be dropped from the
  atom files and computed entirely from structure, removing the redundant
  literal. Deliberately deferred so the diff is reviewable first.
- **Related unbuilt item (RQ2 dependency): the §"Co-occurrence and
  interference attribution" per-execution machinery is still unbuilt**
  (`pattern_executions` table + baseline/concurrent attribution, spec-language
  doc §Co-occurrence; Sprint 003). RQ2 — the very test this ADR de-circularises
  — depends on it. Deriving channel-load is necessary but not sufficient for
  RQ2.

## Alternatives Considered

### Leave channel-load as a free annotation

Rejected. It leaves the MRT operationalisation test circular: the predictor
would confirm the author's intuition rather than the interface structure.

### Compute channel-load and delete the literal now

Deferred to Phase 2. Deleting the literal in the same change would hide the
diff the controller needs to review (which annotations the rule reproduces and
whether any had to change). Store-derive-validate keeps the literal visible and
proven in the interim.
