# ADR 0030 — MRT predictor: owned conflict parameterisation, cognition reinstated on both task sides

**Status:** Accepted — 2026-06-15.
**Supersedes:** [ADR 0010](0010-wickens-predictor-export-chart.md) (the predictor's conflict matrix and its "literal Wickens 2008" attribution).
**Amends:** [ADR 0027](0027-derived-channel-load.md) (the cognition-stage scoring-exclusion of P5; adds P6), [ADR 0028](0028-demand-weighted-predictor-and-robustness.md) (the cognition-include and matrix-variant rows of the knob table become implemented defaults).

> **Superseded in part by [ADR 0031](0031-flidis-predictor-deknobbed-and-renamed.md)** (2026-06-17): the `WICKENS_2002_ADDITIVE` knob (§4) is **removed** (a uniform-coefficient swap inside the mean-over-pairs architecture is not a genuine cMRT comparison); the amodal `sensory` rule (§2) is **generalised to all inapplicable axes**, including `visual_processing` (both contribute the *average* of their same/cross coefficients); and the module is **renamed `flidisPredictor`** (type `WickensConflictMatrix` → `FlidisConflictMatrix`). The `FLIDIS_CONFLICT` scores recorded here (2.108 / 2.000 / 1.700) are **re-frozen by ADR 0031 to 2.0875 / 2.0 / 1.6167** under the unified inapplicable-axis rule — see the §4/§5 forward-notes below.

## Context

A 2026-06 review of the MRT operationalisation surfaced two related problems that
had hardened into the frozen prediction matrix (2.30 / 2.20 / 1.70):

1. **The conflict matrix was mis-attributed.** ADR 0010 records the coefficients
   as the "literal Wickens 2008 conflict coefficient matrix," and the constant
   was named `WICKENS_2008_CONFLICT`. This attribution is false. Wickens (2008),
   *Multiple resources and mental workload*, is a workload review and contains **no
   conflict-coefficient matrix**. The numerically-additive conflict scheme MRT's
   computational versions use is discussed in Wickens (2002) (and Horrey &
   Wickens, 2003) as the *0.2 baseline + 0.2 per shared dimension* additive rule —
   which produces uniform per-dimension values, not the graded `sensory 0.9/0.5,
   code 0.7/0.1, …` table FLIDIS ships. FLIDIS's same/cross values are therefore
   **an owned parameterisation** that encodes MRT's ordinal commitments (same >
   cross on every axis; sensory hardest; code most separable); they were never a
   literal reproduction of any single published table. The code claimed an
   authority it did not have.

2. **Cognition was wrongly omitted from a task the literature loads.** P5
   (ADR 0027) recorded a cognition-stage working-memory dimension for verbal
   value entry but then *filtered it out of the score* (`stage === 'cognition'`),
   routing it entirely to the rival interruption / threaded-cognition account. And
   the continuous tracking task carried **no** cognition dimension at all. Both
   El Iskandarani, Wickens, Bolton & Riggs (2025) and Ahmad et al. (2021) assign a
   cognition resource to a tracking/driving task in their cMRT operationalisations;
   omitting it made the FLIDIS predictor *less* faithful to canonical 4-D MRT, not
   more conservative. The "filter cognition before scoring" choice was a
   half-instantiation: it represented cognition structurally but refused to let it
   compete, which the cognition-in-tracking literature does not support.

The fix is to instantiate canonical 4-D MRT faithfully — cognition scored on both
sides, amodally — and then document FLIDIS's deviations explicitly, rather than
quietly dropping a dimension MRT contains.

## Decision

### 1. Cognition is reinstated on both task sides and scored

`getPatternInputDimensions` no longer filters `stage === 'cognition'`. The score
is the mean pairwise conflict over **all** input dimensions, cognition included.
Cognition enters via a **two-trigger rule** in the derivation
(`deriveAtomLoad.ts`):

- **P5 (verbal cognition).** A verbal-coded `value_entry` atom (`encoding` ∈
  {numeric, symbolic, natural_language, constrained_language}) carries
  `COGNITION_VERBAL` — the WM/encode cost of resolving and holding the value. (As
  before; the only change is that it is now *scored*, not filtered.)
- **P6 (spatial cognition, new).** A continuous-control atom (a `CONTINUOUS_ROLES`
  role — regulation / pursuit / acquisition) or a `navigation` atom carries
  `COGNITION_SPATIAL` — the visuospatial WM/estimation load of holding a
  control-loop estimate or a selector position.

The channel → cognition map that results:

| Channel | Cognition dimension(s) |
|---|---|
| regulator (continuous control) | cognition-spatial |
| `touch.keypad` (numeric value entry) | cognition-verbal |
| `voice.handsfree` (numeric value entry) | cognition-verbal |
| `physical.joystick.keypad` (hat navigation + numeric entry) | cognition-spatial **and** cognition-verbal |

### 2. Amodal cognition — the sensory axis is averaged for any cognition pair

Per Wickens, cognitive resources have no auditory/visual sensory modality. In
`pairwiseConflict`, whenever either dimension is `stage === 'cognition'`, the
sensory term is the **average** of the matrix's same/cross sensory coefficients
rather than a same/cross comparison of the nominal sensory codes. (The `sensory`
field on `COGNITION_VERBAL` / `COGNITION_SPATIAL` is a phonological-loop /
visuospatial-sketchpad convention only; it satisfies the 4-field type and gives
the two cognition dimensions distinct dedup identities, and is never read by the
score.)

### 3. Joystick spec fixed so it commits

The `physical.joystick.keypad` pattern was corrected: the hat-switch is a
`navigation` role (positioning a selector, no data entry), button-1 carries the
action roles (`mode_activation` / `target_select` / `confirmation` / `dismiss`),
and `value_entry` is a numeric button press. With a real `target` accumulator
field and a `confirmation` that reads target + digits, the pattern now **commits**
(previously its value-entry path could not produce a committable accumulator
state). This also makes the joystick carry cognition-verbal (numeric entry) on top
of its cognition-spatial (hat navigation), which is structurally correct for a
hat-driven keypad.

### 4. The conflict matrix is honestly owned, with an additive sensitivity knob

- `WICKENS_2008_CONFLICT` is **renamed `FLIDIS_CONFLICT`** — an owned same/cross
  parameterisation (values unchanged: sensory 0.9/0.5, code 0.7/0.1, stage
  0.7/0.2, visual_processing 0.7/0.2). The false "literal Wickens 2008" claim is
  removed from the source and from ADR 0010.
- A second matrix, `WICKENS_2002_ADDITIVE`, is provided as a sensitivity knob: the
  Wickens (2002) additive scheme (0.2 baseline + 0.2 per shared dimension)
  expressed in same/cross form as a uniform **0.25 / 0.05** on every axis. It
  isolates the *coefficient choice* inside FLIDIS's mean-over-pairs architecture;
  it is not a literal reproduction of Wickens' task-level computation.

> **Forward-note ([ADR 0031](0031-flidis-predictor-deknobbed-and-renamed.md), 2026-06-17).**
> The `WICKENS_2002_ADDITIVE` matrix and its column in the §5 table are **retired**.
> A uniform-coefficient swap inside FLIDIS's mean-over-pairs architecture is **not**
> a genuine cMRT comparison (a real one needs the full demand-vector + additive
> demand+conflict per task pair, Schieber 2019 / Wickens 2002), and benchmarking
> FLIDIS against canonical theory is not a goal of the instrument. FLIDIS owns one
> parameterisation, `FLIDIS_CONFLICT`.

### 5. New frozen scores (regulator × secondary)

Recomputed and re-frozen from the live predictor (golden procedure,
`predictor_table.json` + `flidisPredictor.fixture.test.ts`):

| Secondary × regulator | FLIDIS_CONFLICT | WICKENS_2002_ADDITIVE (knob) |
|---|--:|--:|
| `physical.joystick.keypad` | **2.108** | 0.633 |
| `touch.keypad` | **2.000** | 0.589 |
| `voice.handsfree` | **1.700** | 0.500 |

> **Forward-note ([ADR 0031](0031-flidis-predictor-deknobbed-and-renamed.md), 2026-06-17).**
> The `WICKENS_2002_ADDITIVE` column is **retired** (see §4 forward-note). The
> `FLIDIS_CONFLICT` scores above are **re-frozen** by ADR 0031 to
> **2.0875 / 2.0 / 1.6167** (joystick / touch / voice) under the unified
> inapplicable-axis averaging rule (`visual_processing` n/a now averages its
> same/cross coefficients rather than scoring the same-pole 0.7). The recorded
> 2.108 / 2.000 / 1.700 numbers are kept as the point-in-time ADR 0030 record;
> they are not silently rewritten. Ordering and robust partial order unchanged;
> pre-data re-freeze.

**The ordering joystick > touch > voice holds under BOTH matrices.** The robust
partial order pre-registered in ADR 0028 (`{joystick, touch} > voice`) is
preserved, and joystick > touch no longer flips between the two coefficient
schemes.

## Consequences

- **The frozen prediction matrix moved** from 2.30 / 2.20 / 1.70 (cognition
  filtered, old joystick spec) to **2.108 / 2.000 / 1.700**. The 2.30/2.20/1.70
  matrix is retired; any test or doc that pinned it is updated. Pre-registration
  continuity is maintained by recording the change here, pre-data (no
  secondary-task interference collected), and by the fact that the *ordering* —
  the falsifiable anchor — is unchanged and is now robust under the knob.
- **The joystick now commits**, so its value-entry path is a real, scoreable
  pattern rather than a non-committing stub.
- **Deviations from canonical cMRT are retained and documented** (not silently
  dropped): binary channel occupancy (presence/absence, not analyst-rated graded
  demand); conflict-only scoring (no additive demand term); input-only scoring
  (feedback channels are recorded but not scored). These are now stated as
  *explicit deviations from a faithful 4-D base*, the framing §2.4.2 of methods.md
  adopts.
- **Propagation.** `predictor_table.json`, the TS/Python fixture and gating tests,
  `docs/platform/reference/flidis-predictor.md`, methods.md §2.4.1/§2.4.2 and
  Figure 2, and the PhD methods briefing are all updated to the new scores and the
  corrected matrix provenance.

## Alternatives considered

### Keep the partial "unfilter only" — score the existing cognition-verbal, change nothing else

Rejected as theoretically half-baked. Unfiltering only the verbal value-entry
cognition would (a) leave the continuous tracking task with *no* cognition
dimension, contradicting El Iskandarani et al. (2025) and Ahmad et al. (2021) who
both load cognition onto the tracking/driving task, and (b) score cognition
*modally* — comparing the nominal `auditory` sensory tag on `COGNITION_VERBAL` as
if cognition occupied a real sensory channel, which Wickens's amodal-cognition
commitment forbids. Reinstating cognition on both sides (P5 + P6) and averaging
the sensory axis is the only treatment consistent with canonical 4-D MRT.

### Keep the "literal Wickens 2008" framing

Rejected. It is factually wrong (Wickens 2008 has no matrix) and overstates the
authority of the coefficients. Owning the parameterisation as `FLIDIS_CONFLICT`
and offering the genuine Wickens (2002) additive scheme as a knob is the honest
framing and is what makes the knob-robustness claim (ADR 0028) defensible.

## Related

- [ADR 0010](0010-wickens-predictor-export-chart.md) — superseded (predictor design + the original matrix attribution).
- [ADR 0027](0027-derived-channel-load.md) — amended (P5 scoring-exclusion reversed; P6 added).
- [ADR 0028](0028-demand-weighted-predictor-and-robustness.md) — amended (cognition-include default; matrix knob implemented as FLIDIS_CONFLICT vs WICKENS_2002_ADDITIVE).
- [ADR 0031](0031-flidis-predictor-deknobbed-and-renamed.md) — supersedes this ADR in part (removes the WICKENS_2002_ADDITIVE knob; generalises the amodal rule to all inapplicable axes; renames the module to `flidisPredictor`; re-freezes the scores to 2.0875/2.0/1.6167).
- [docs/platform/reference/flidis-predictor.md](../platform/reference/flidis-predictor.md) — reference doc, updated with this ADR.
- Wickens, C. D. (2002). *Multiple resources and performance prediction.* Theoretical Issues in Ergonomics Science 3(2), 159–177. *(the additive conflict scheme.)*
- Wickens, C. D. (2008). *Multiple resources and mental workload.* Human Factors 50(3), 449–455. *(a workload review — contains no conflict matrix.)*
- Horrey, W. J., & Wickens, C. D. (2003). *Multiple resource modeling of task interference in vehicle control, hazard awareness and in-vehicle task performance.*
- El Iskandarani, M., Wickens, C. D., Bolton, M. L., & Riggs, S. (2025). *A computational MRT approach to modeling dual-task interference in VR.* Proc. HFES.
- Ahmad, N., Ghaleb, A. M., Darmoul, S., Alkahtani, M., & Samman, S. S. (2021). *A combined multitasking performance measure involving sequential and parallel task executions.* Cognition, Technology & Work.
- Schieber, F. (2019). *Computational Modeling using Multiple Resource Theory (cMRT).*
