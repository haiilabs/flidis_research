# ADR 0028 — Demand-weighted MRT predictor (renamed Prediction Set 3) and knob-robustness pre-registration

**Status:** Accepted; **the exposure-weighted predictor is now IMPLEMENTED, as Prediction Set 3** (renamed — see banner below). Amended 2026-06-15 by ADR 0030, 2026-06-17 by ADR 0031, and 2026-07-02 by ADR 0037 (rename + implementation banner) — see amendment notes below.
**Date:** 2026-06-10.
**Refines:** [ADR 0009](0009-wickens-mrt-attribution.md) / [ADR 0010](0010-wickens-predictor-export-chart.md) (predictor), [ADR 0027](0027-derived-channel-load.md) (derived channel-load, P1–P5).
**Relates:** [docs/platform/reference/flidis-predictor.md](../platform/reference/flidis-predictor.md) (reference doc, shipped with this ADR).

> **Amendment (2026-07-02, [ADR 0037](0037-prediction-sets-2-3-procedural-and-tonic.md)) — rename + implementation status.**
> The exposure-weighted predictor this ADR calls **"Prediction Set 2"** throughout
> is **renamed Prediction Set 3 (tonic occupancy)** and **is now implemented** —
> shipped as `predictTonicOccupancy` in `src/app/utils/predictionSets.ts`
> (re-exported from `flidisPredictor.ts`), tested in
> `predictionSets.set3.test.ts`. Every "Prediction Set 2" reference below
> (including the `E(m, l) = score(m) × f(m, l)` formulation, the §Implementation
> plan, and the 2026-06-19 "NOT yet implemented" status note) now refers to
> **Set 3**. The name **Set 2** is reassigned to a new, different predictor — the
> **procedural-count / threaded-cognition layer** (`predictProceduralCount`,
> counting discrete operator executions, not exposure time) — defined in ADR
> 0037, not in this ADR. The **implemented** Set 3 formulation differs from the
> bench-capture path this ADR originally specified: rather than measuring
> per-(modality × load)-cell mean onset→commit durations from scripted bench
> executions, the shipped predictor computes duration **a-priori** — KLM
> operator-time composition for the manual modalities, a literature-grounded
> 12–24 s band for voice — so it ships **before** pilots without needing bench
> capture, and **no dual-task scale factor** is applied (the inflation is
> reported as a finding; ADR 0037 §4). This ADR's **abandon-handling note**
> (§"Duration definition", `t_commit − t_callout_onset`, capped at window
> expiry) described the *bench-capture, observed-duration* path; it is
> **superseded** by the shipped a-priori Set 3, which needs no abandon-handling
> rule because it computes duration structurally rather than from observed
> timestamps. **Completion rate remains a separate, reported measure**, exactly
> as this ADR intended (§"Duration definition"; not folded into duration). The
> load × modality interaction remains untested at prediction time in Set 3, as
> here (ADR 0037 §2: load is the *primary* task's, not an input to any secondary-
> modality prediction). See ADR 0037 for the full definitions, frozen values,
> and citations.

> **Amendment (2026-06-15, [ADR 0030](0030-mrt-parameterisation-owned-cognition-reinstated.md)).**
> Two rows of the knob table are now implemented, with their *defaults* changed:
>
> - **Cognition include/exclude → include is now the default.** This ADR (and
>   ADR 0027 P5) assumed cognition-stage dimensions are filtered before scoring
>   (see the "cognition dims are filtered before scoring" note in §"Where the time
>   weights actually bite"). ADR 0030 reverses that: cognition is **scored**, on
>   both task sides, amodally. **Correction to the first draft of this note:**
>   within-pattern atom-occupancy weighting is **no longer strictly inert**. Only
>   `value_entry` atoms carry cognition-verbal; `target_select` / `confirmation` /
>   `dismiss` / `navigation` atoms do not, so atoms within a pattern no longer
>   share a single dimension set. The effect is **small** — the value-entry atoms
>   dominate occupancy and approximate the pattern union — so the **live Set 2
>   remains the cell-exposure formulation** (§"Where the time weights actually
>   bite"), with `score(m)` = the cognition-reinstated Set 1 (**2.108 / 2.000 /
>   1.700**, joystick / touch / voice). Atom-occupancy weighting is retained only
>   as a minor sensitivity knob.
> - **Matrix knob → implemented as `FLIDIS_CONFLICT` vs `WICKENS_2002_ADDITIVE`.**
>   The "Wickens 2008 vs Wickens 2002" matrix row of the knob table is now realised
>   in code as the owned `FLIDIS_CONFLICT` (the renamed former
>   `WICKENS_2008_CONFLICT`; "Wickens 2008" was a mis-attribution — see ADR 0030)
>   versus `WICKENS_2002_ADDITIVE`. The robust partial order pre-registered here
>   ({joystick, touch} > voice) holds under both; under the new frozen scores
>   (2.108/2.000/1.700) joystick > touch additionally does **not** flip between the
>   two matrices.

> **Amendment (2026-06-17, [ADR 0031](0031-flidis-predictor-deknobbed-and-renamed.md)).**
> The knob table (§2) is reduced to **two** rows:
>
> - **Demand side** — input-only (current) vs input + feedback dimensions.
> - **Weighting** — Set 1 (time-collapsed union) vs Set 2 (cell-exposure, still gated on bench-capture).
>
> The **Aggregation** row (mean / sum / max), the **Matrix** row (Wickens 2008 /
> Wickens 2002, realised in ADR 0030 as `FLIDIS_CONFLICT` vs
> `WICKENS_2002_ADDITIVE`), and the **visual_processing** n/a-handling row are
> **retired**:
>
> - *Aggregation* and the *additive matrix* are removed outright. Mean-over-pairs
>   *is* the scoring rule (not a knob); and a uniform-coefficient swap inside that
>   architecture is not a genuine cMRT comparison, so `WICKENS_2002_ADDITIVE` is
>   deleted (ADR 0031 §1–2). FLIDIS owns one parameterisation, `FLIDIS_CONFLICT`.
> - *visual_processing* is folded into the **unified inapplicable-axis averaging**
>   rule (ADR 0031 §3): both inapplicable axes — `sensory` for cognition and
>   `visual_processing` for `n/a` — now contribute the *average* of their
>   same/cross coefficients, so n/a-handling is no longer a knob.
>
> The original §2 table is preserved below (these are pre-registration records);
> the retired rows are annotated inline. Under the resulting single-matrix model
> the frozen scores are re-frozen to **2.0875 / 2.0 / 1.6167** (joystick / touch /
> voice; ADR 0031 §5); the robust partial order {joystick, touch} > voice and the
> full ordering joystick > touch > voice are preserved.

## Context

The canonical predictor ([`flidisPredictor.ts`](../../src/app/utils/flidisPredictor.ts))
scores a pattern pair as the **mean pairwise conflict** between the two
patterns' **time-collapsed** demand vectors (`channel_load_summary.input`,
cognition-stage filtered, per ADR 0027 P5), using the literal Wickens (2008)
coefficients (ADR 0010). The pre-registered prediction matrix for the
measurement set is **joystick 2.30 > touch 2.20 > voice 1.70**, frozen
2026-06-07 (ADR 0027 re-freeze note).

Two weaknesses limit how cleanly this separates the modalities:

1. **Time-collapse discards occupancy.** An atom occupying ~200 ms of an
   execution contributes to the demand vector identically to one occupying
   ~4 s. The structural information needed to do better — per-atom
   timestamps — is already captured by the interpreter's execution log; we
   are simply not using it at prediction time. The joystick–touch gap
   (0.10 on a pair-score scale bounded [1.0, 3.0]) sits below the
   predictor's own modelling uncertainty, and occupancy weighting is the
   principled way to widen or collapse it *from structure*, not from fitting.
2. **A single point score overstates precision.** The score depends on
   named construction choices — the input-only rule, the aggregation
   operator, the matrix variant. The 2026-06-06 methodological review
   identified these knobs as the strongest sceptic attack surface: the
   ordering should be claimed only to the extent it survives the knob space.
   *(Forward-note, [ADR 0031](0031-flidis-predictor-deknobbed-and-renamed.md):
   the aggregation operator and the matrix variant are no longer live knobs —
   mean-over-pairs is the scoring rule and the additive matrix is removed; the
   surviving construction knobs are the input-only rule (demand side) and the
   Set 1 / Set 2 weighting. The robust-partial-order framing below is unchanged.)*

## Decision

### 1. Demand-weighted predictor — Prediction Set 2

Add an occupancy-weighted scoring path alongside the existing one:

- Each atom contributes its (non-cognition) input dimensions weighted by its
  **expected occupancy fraction** `w_atom` (fractions sum to 1 per pattern).
- Pair score = `Σ_a Σ_b w_a · w_b · pairwiseConflict(dims_a, dims_b)` —
  the occupancy-weighted analogue of the current unweighted mean.
- Occupancy fractions are measured from **scripted researcher bench
  executions** of each measurement pattern (interpreter-log atom
  timestamps; the continuous regulator task is the constant counterpart and
  is unweighted). They are checked in as a frozen constants module
  (`src/app/spec/patterns/atomOccupancy.ts`) whose header records
  provenance: capture date, session ids, number of scripted executions per
  pattern.
- **Freeze deadline: before the first pilot participant.** After that, any
  change to the weights is a new ADR.

### 2. Knob-robustness analysis — pre-register the robust partial order

Enumerate the predictor's construction-knob space and compute the predicted
ordering under every variant:

| Knob | Variants |
| --- | --- |
| Demand side | input-only (current) vs input + feedback dimensions |
| ~~Aggregation~~ | ~~mean over pairs (current) vs sum vs max~~ — **RETIRED (ADR 0031):** mean-over-pairs *is* the scoring rule, not a knob; removed outright. |
| ~~Matrix~~ | ~~Wickens 2008 (current) vs Wickens 2002~~ — **RETIRED (ADR 0031):** realised in ADR 0030 as `FLIDIS_CONFLICT` vs `WICKENS_2002_ADDITIVE`; the additive matrix is **deleted** (a uniform-coefficient swap is not a genuine cMRT comparison). FLIDIS owns one parameterisation. |
| Weighting | Set 1 time-collapsed vs Set 2 occupancy-weighted (cell-exposure) |
| ~~visual_processing on non-visual pairs~~ | ~~n/a-as-same (current: `n/a = n/a` scores the 0.7 same-pole coefficient) vs n/a-as-zero (the axis contributes 0 whenever either side is `n/a`) — added 2026-06-10 after PI review; hand-check shows the measurement-set ordering survives both (2.30/2.20/1.70 → 2.025/1.925/1.25)~~ — **RETIRED (ADR 0031):** folded into the unified inapplicable-axis averaging rule (`sensory` for cognition and `visual_processing` for `n/a` both contribute the *average* of their same/cross coefficients); no longer a knob. |

Implemented as a deterministic golden-table test
(`flidisPredictor.ordering.test.ts`) so the table is reproducible,
diff-reviewable, and breaks loudly if the catalog or rule changes.

**The pre-registered primary claim becomes the robust partial order:** any
ordering relation that holds across *all* variants (expected:
`{joystick, touch} > voice`) is a primary prediction; any relation that
flips across variants (expected candidate: joystick vs touch) is explicitly
and permanently labelled exploratory. This converts the strongest sceptic
attack ("your knobs made the ordering") into a derived result ("here is
exactly which claims are knob-independent").

### 3. Prediction Set 1 stays frozen and reported

The time-collapsed 2.30 / 2.20 / 1.70 matrix remains the original
pre-registered prediction and is reported alongside Set 2 in the thesis and
papers. Divergence between the sets is itself informative — it measures how
much of the predicted interference is carried by *occupancy structure*
rather than channel identity. Set 2 does not replace Set 1; pre-registration
continuity is preserved.

### Where the time weights actually bite (raised and ratified 2026-06-10)

Working the Set 2 arithmetic by hand exposed a structural fact: under the
ADR 0027 derivation rule, **every atom within each measurement pattern
carries an identical input-dimension set** (all `physical` atoms → J1+J2,
all `touch` atoms → T1+T2, all `voice` atoms → V1; cognition dims are
filtered before scoring). When all atoms of a pattern have the same
dimension set, `Σ_a Σ_b w_a·w_b·conflict(a,b)` collapses to the unweighted
constant — **within-pattern atom-occupancy weights are inert for the
current measurement set**, and Set 2 as originally drafted would equal
Set 1 exactly.

> **Correction (2026-06-15, ADR 0030).** The inertness above held *only while
> cognition was filtered*. Cognition is now scored, and only `value_entry`
> atoms carry cognition-verbal (the other roles do not), so within-pattern
> atom dimension sets now differ and the occupancy weighting is no longer
> strictly inert. The deviation is small (value-entry atoms dominate occupancy
> and ≈ the union), so it does **not** change the conclusion that the dominant
> time leverage is *between* patterns, at the cell level — the cell-exposure
> formulation below remains the live Set 2, and atom-occupancy stays a minor
> knob.

Where measured time genuinely differentiates the modalities is **between**
patterns, at the **cell** level. **PI refinement (2026-06-10):** sessions
are **180 s** (revised from 240 s — the study is an explicit demonstration,
not a powered test) with **3 callouts per session**, and entry durations
vary with task load (high-load precise values take longer to enter), so the
concurrency fraction must be measured and frozen **per (modality × load)
cell**, not per modality:

```
f(m, l) = (3 × mean exposure duration for modality m at load l) / 180 s
E(m, l) = score(m) × f(m, l)
```

**Duration definition (PI-confirmed 2026-06-10): exposure runs from callout
ONSET to commit** — `t_commit − t_callout_onset`, capped at window expiry
(45 s, revised 2026-06-15 from 50 s) for abandoned entries — not from the
operator's first input atom.
Interference begins when the instruction lands (perception/encoding load
precedes the first motor act), which is also how the RMSE-window DV is
anchored (methods §2.3: `[onset, min(commit, onset + 45 s)]`); prediction
and observation therefore share one clock convention. The onset→first-atom
segment (acquisition/decision latency, a DV in its own right) is *contained*
in the exposure and is not weighted separately at this grain; phase-resolved
weighting (encode vs execute) is RQ2-territory, not Set 2. Note this
definition deliberately includes in-pattern feedback time (e.g. voice's
spoken readback awaiting confirmation): feedback channels are excluded from
the *intensity* score, but the seconds they hold the collision open are
genuine exposure.

Set 2 is therefore the **exposure matrix** — six pre-registered numbers
rather than three — which means it also carries a predicted **load ×
modality interaction shape**: exposure grows with load fastest for the
slow-entry modalities. Set 1 remains the per-moment intensity prediction
(tested against tracking degradation *during* executions); Set 2 matches
the whole-trial DV (trial RMSE_delta responds to intensity *and*
exposure). Both grains are reported.

**Bench-capture requirement (the live Set 2 needs only execution durations).**
Because the live Set 2 is the cell-exposure matrix, the only quantity that must
be measured and frozen is the **mean onset→commit duration per (modality ×
load) cell** — which the interpreter already logs per execution. These six
means → the six `f(m, l)` → the exposure matrix, frozen in `atomOccupancy.ts`
(with provenance: capture date, session ids, n executions per cell) **before
the first pilot participant**, and from *bench* runs, never pilot data
(otherwise testing Set 2 on the pilot data is circular). **Per-atom** durations
are *optional* — needed only if the atom-occupancy sensitivity knob is exercised
(now non-inert, §correction above) or a future heterogeneous pattern (e.g. a
mixed touch+voice modality) enters the catalog.

## Consequences

- **Claim hierarchy changes.** Thesis and papers lead with the robust
  partial order; the within-manual ordering is a per-variant refinement.
  This must propagate to methods.md §2.4 and the conference drafts when
  the table exists.
- **The interpreter log becomes a prediction-time asset**, not only an
  analysis-time record — the same artefact runs the condition, derives the
  hypothesis (ADR 0027), and now times its demand profile.
- **No behaviour change to existing exports.** `predictInterference` and
  `annotateLinks` are untouched; the weighted path and the sensitivity
  table are additive.
- Bench capture of scripted executions (a few researcher sessions per
  measurement pattern) must happen before pilots to freeze
  `atomOccupancy.ts`.

## Implementation plan (pending)

1. `atomOccupancy.ts` — frozen weights + provenance header (after bench
   capture).
2. `predictInterferenceWeighted(primaryId, secondaryId, weights?, matrix?)`
   in `flidisPredictor.ts`, sharing `pairwiseConflict`.
3. `flidisPredictor.ordering.test.ts` — golden variant table.
4. Docs propagation: reference doc §Prediction sets, methods.md claim
   hierarchy, conference drafts.

> **Implementation status — verified 2026-06-19: Prediction Set 2 is NOT yet
> implemented.**
> Set 2 is *decided and ratified in this ADR* — the cell-exposure matrix
> `E(m, l) = score(m) × f(m, l)` (ratified 2026-06-10; formulation corrected
> 2026-06-15 per the ADR 0030 amendment above) — but **no code ships it**. A check
> of the source confirms there is no `atomOccupancy.ts`, no
> `predictInterferenceWeighted`, and the predictor exports only the **unweighted
> Set 1** (`predictInterference`). All four steps above remain outstanding.
> [ADR 0031](0031-flidis-predictor-deknobbed-and-renamed.md) (2026-06-17) reaffirmed
> Set 2 as one of the **two remaining, unimplemented sensitivity knobs** (demand-side;
> weighting). The blocker is the **bench capture** of the six mean onset→commit
> durations per (modality × load) cell, which requires running the measurement trials
> in the fresh database — not yet done. No frozen prediction depends on it: the
> shipped, pre-registered prediction is Set 1 (joystick 2.0875 > touch 2.0 >
> voice 1.6444, per ADR 0031/0032).

> **Implementation status — UPDATED 2026-07-02, [ADR 0037](0037-prediction-sets-2-3-procedural-and-tonic.md):
> implemented, as Prediction Set 3.**
> The predictor described in this ADR (the exposure-weighted score) **is now
> implemented** — `predictTonicOccupancy` in `src/app/utils/predictionSets.ts`,
> re-exported from `flidisPredictor.ts`, golden-tested in
> `predictionSets.set3.test.ts`. It ships under the renamed identity **Set 3**
> (see the amendment banner at the top of this ADR), and via a different route
> than the bench-capture path above: duration is computed **a-priori** (KLM
> operator-time composition for touch/joystick, a 12–24 s literature band for
> voice) rather than measured from scripted bench executions, so the
> `atomOccupancy.ts` bench-capture blocker described above is **moot for the
> shipped Set 3** — no bench capture was needed. The bench-capture,
> observed-duration formulation this ADR originally specified remains a
> separate, still-unimplemented, data-informed variant. Frozen Set 3 values
> (primary `physical.joystick.regulator`): touch ≈ 0.12778, joystick ≈
> 0.18208, voice band ≈ 0.32889 → 0.65778. See ADR 0037 for the full
> definitions, formulas, and citations.
>
> **Further amended by ADR 0038 (2026-07-03):** the voice 12–24 s literature
> band above was replaced by a structural KLM+R composition; the shipped
> voice Set 3 band is now **≈ 0.254889 → 0.448568**. Touch/joystick values
> unchanged.

## Alternatives considered

- **Calibrate the matrix coefficients from study data.** Rejected — the
  3-modality, N≈24–30 design cannot identify per-dimension coefficients
  (retro 0007 reached the same conclusion); one scalar regression slope at
  analysis time is all the data supports, and that is an analysis decision,
  not a predictor change.
- **Replace Set 1 with the weighted score.** Rejected — silently editing a
  frozen pre-registered prediction destroys exactly the falsifiability
  story the platform exists to support.
- **Weight by *observed per-execution* occupancy at analysis time.**
  Deferred — that is the RQ2 locus-attribution analysis (per-atom
  interference read against the execution trajectory), a post-hoc
  attribution role, not a pre-data prediction role. Both can coexist
  precisely because Set 2 freezes *expected* occupancy from bench data.
