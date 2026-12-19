# ADR 0039 — Prediction Set 4: SEEV attention allocation (ordinal EV reduction)

**Status:** Accepted — 2026-07-03.
**Relates:** [ADR 0037](0037-prediction-sets-2-3-procedural-and-tonic.md) (Sets 2 & 3, the LIA's count and time layers, amended by [ADR 0038](0038-voice-grain-correction-structural-duration.md)), [ADR 0032](0032-voice-verification-read.md) (Set 1's P7 voice verification read, the intensity-side ancestor of this ADR's D3/D4 claims), [docs/platform/reference/flidis-predictor.md](../platform/reference/flidis-predictor.md) (reference doc, updated with this ADR).
**Scope:** change set 1 of 2 (the prediction layer, the Callout-banner AOI hardening, this ADR, and docs). Change set 2 (the Python gaze-analysis lens that bins observed dwell and runs claims D1–D5) follows under its own spec and its own ADR.

## Context

Sets 1–3 (ADR 0009–0032, 0037, 0038) instantiate three layers of the Layered
Interference Account (LIA) — resource-conflict **intensity** (Set 1, per
collision), procedural-bottleneck **count** (Set 2, per execution), and
**tonic occupancy** (Set 3, intensity re-expressed on the session clock). None
of the three says anything about *where visual attention actually goes*. All
three nonetheless presuppose an answer: Set 1's contested channel is
**visual-focal** (the PFD tapes, the keypad/panel, the on-screen transcript),
so the mechanism carrying every one of the other layers' predicted
interference is a scan pattern across a small set of screen regions. Set 4
supplies that missing layer — **allocation**: which region the operator's
gaze visits, and with what predicted priority, per modality condition and per
task state, before any human data exists. It is the fourth and final LIA
layer:

Set 1 intensity (what conflicts) · Set 2 count (how often) · Set 3 time (how
long) · **Set 4 allocation (where attention goes — the mechanism the other
three flow through, since the contested channel is visual-focal).**

## Decision

### 1. The model — ordinal EV reduction of SEEV

Set 4 predicts attention allocation using the **ordinal EV reduction of SEEV**
(Wickens): `P(attend AOI) ∝ Expectancy × Value`, parameterised with
**lowest-ordinal integer ranks fixed from task structure** (event rates from
the scenario design for Expectancy; briefed task priority for Value), not
continuous probabilities fitted to any data. Two of SEEV's four canonical
terms are deliberately dropped from the prediction:

- **Salience (S) — dropped.** The PFD's scan pattern is trained, top-down,
  and briefed (participants are told what to monitor and why); nothing in the
  display competes for attention on bottom-up visual salience alone. The one
  candidate visual-capture event — the callout chime — is **auditory**
  alerting, not a visual-salience claim, so it plays no role in an
  attention-allocation model scoped to *where the eyes go*.
- **Effort (Ef) — dropped from the prediction and measured as a finding.**
  Effort is not treated as unknowable; it is treated as *observed behaviour*,
  not *a-priori structure* — exactly the same methodological move ADR 0037
  makes for the joystick's navigation-inefficiency excess (§3 there). The
  Set 4 analogue is **PFD↔panel transition rate** per modality: how often the
  operator's gaze actually switches between the primary display and the
  secondary control surface, over and above what the EV ranks alone would
  predict. This is measured, not predicted, and reported in change set 2.

This reduction — Expectancy × Value on fixed, low-cardinality ordinal ranks,
salience and effort deliberately out of the prediction — preserves the
project's standing methodological stance across all four LIA layers: **the
predictions are ordinal and structural, fixed from design before data
collection; inference about effort, navigation excess, and dual-task
inflation lives entirely in the observed behaviour**, never fed back into a
prediction input. Set 4 does not introduce a new epistemic posture; it
applies the one Sets 1–3 already committed to, to a fourth, previously
unmodelled quantity.

### 2. Regions and states

**Regions** (coarse-workable AOIs, all usable in every collected gaze
session): `Attitude` · `Tapes` (IAS ∪ ALT ∪ HDG, one region) · `Callout
banner` · `Control panel` (for voice, the transcript/targets panel — same
coarse label as the manual modalities' entry surface).

**Two states**, split by `task_intervals`:

- **tracking-only** — no callout in play. One prediction, identical across
  modalities by construction (there is no secondary-modality structure to
  differentiate while no callout is active).
- **callout-handling** — the interval from `callout_issued` to
  commit/timeout.

The tracking-only state is a **built-in discriminant-validity null**: because
it is identical across modalities by construction, observing it diverge in
collected gaze data would indict something other than the modality
manipulation (instrument bias, AOI mis-registration, a participant-level
scanning idiosyncrasy) — see claim D1, §4.

### 3. Frozen rank tables

**Ex** (Expectancy) is fixed from **designed event rates**: how often a
region's content changes under the scenario's own timing, independent of any
participant. **V** (Value) is fixed from the **briefed task priority**:
tracking is the briefed primary task throughout. Both ranks are **fixed
before any gaze data is collected** and are **load-invariant** — the
disturbance manipulation raises Attitude's event rate in both load cells
uniformly, without reordering anything (exactly the load-invariance
commitment ADR 0037 §2 makes for Sets 2 and 3).

| State | Region | Ex | V | EV |
| --- | --- | --:| --:| --:|
| tracking-only (all modalities) | Attitude | 3 | 3 | **9** |
| | Tapes | 1 | 1 | **1** |
| | Callout banner | 0 | – | **0** |
| | Control panel | 0 | – | **0** |
| callout — manual (touch & joystick, same table) | Attitude | 3 | 3 | **9** |
| | Control panel | 3 | 2 | **6** |
| | Callout banner | 2 | 2 | **4** |
| | Tapes | 1 | 1 | **1** |
| callout — voice | Attitude | 3 | 3 | **9** |
| | Callout banner | 2 | 2 | **4** |
| | Control panel (transcript) | 2 | 2 | **4** |
| | Tapes | 1 | 1 | **1** |

**Provenance lines (Ex and V, as argued by the researcher):**

- **Ex** — disturbance is continuous (**3**, the highest event-rate class:
  the attitude target is always in motion, so Attitude always has fresh
  content); the manual entry surface changes with every input act (**3**: a
  tap or hat-press regenerates the panel's state on every act); banner and
  transcript are one onset then static (**2**: a single state change per
  callout, then no further change until the next callout); tapes change at
  commit only (**1**: IAS/ALT/HDG update once per accepted value, otherwise
  static); idle regions score **0** (no content, nothing to expect).
- **V** — briefed priority: tracking is primary (**3**, the highest priority
  class, briefed explicitly to every participant); required secondary
  read/entry surfaces are **2** (the panel and, for voice, the transcript —
  both are mandatory to complete a callout); commit verification is **1**
  (the tapes' post-commit read-back is a lower-priority confirmatory glance,
  not a required act).

**Touch and joystick share one table by construction** — Set 4 has no input
that distinguishes them (both are manual, direct-entry-surface modalities at
this coarse region grain); any dwell difference between them is a claim
imported from elsewhere in the LIA, not from this table (see D2b, §4).

**The voice banner/transcript tie at EV 4 is intended, not an oversight.**
Both regions are single-event, required-read surfaces under the same
Ex = 2, V = 2 pair; no D-claim depends on ordering them relative to each
other. Ties keep the frozen table order (banner listed before transcript);
`predictAttentionRanks` returns arrays in this fixed order, and the stable
tie order is itself golden-tested.

### 4. The claims (all ordinal, tested in change set 2)

- **D1 (built-in null):** tracking-only dwell rank-order is identical across
  the three conditions: Attitude > Tapes > (banner ≈ panel ≈ 0). Divergence
  here indicts something other than the modality manipulation — the state is
  identical by construction across modalities, so it is the discriminant-
  validity check for the whole Set 4 lens.
- **D2a (within-EV):** callout-state PDT(Control panel): **manual > voice** —
  directly derivable from the EV tables (manual panel EV 6 vs. voice
  transcript EV 4).
- **D2b (cross-layer claim — imported from Set 2, NOT encoded in the EV
  tables):** callout-state PDT(Control panel): **joystick > touch**. This is
  **not derivable from Set 4's own EV tables** — touch and joystick share one
  table by construction (§3) and are therefore EV-indistinguishable on this
  claim. D2b is imported wholesale from Set 2's structure: hat-cursor
  navigation requires continuous foveal guidance to locate the next target
  key, while direct taps do not need the same sustained visual lock. This is
  a deliberate **cross-layer coherence claim** between Set 2 (procedural
  count / navigation structure) and Set 4 (attention allocation) — it is
  labeled as such here precisely so it is never mistaken for an EV-table
  prediction when the change-set-2 lens reports it.
- **D3:** callout-state PDT(Attitude): **voice > touch ≥ joystick** — the
  allocation-layer expression of Set 1's "voice is least visually demanding"
  finding (ADR 0032): voice preserves primary-task (Attitude) monitoring
  during callout-handling better than the manual modalities, because it does
  not require a hand-eye entry act on the panel.
- **D4:** voice Control-panel dwell **> 0, time-locked to the
  command→confirm window** — the direct behavioural test of P7's transcript
  verification read (ADR 0032): the operator must foveate the on-screen
  transcript to verify the recognised value before confirming — "hands-free,
  not eyes-free." A null dwell here would falsify P7's premise that this read
  actually occurs.
- **D5:** per state × modality, Spearman rank correlation between observed
  PDT (percentage dwell time) and the EV ranks — the omnibus ordinal-fit
  check across every cell of §3's tables at once.
- **Finding (not a prediction):** PFD↔panel transition rate per modality —
  the excluded Effort term, measured, not predicted (§1).

### 5. Callout-banner AOI hardening (this change set)

The banner was tagged (`data-gaze-aoi="Callout banner"`) but only on the
**conditionally rendered** visible banner element (`{calloutText && …}`,
`PrimaryFlightDisplay.tsx`). Because the gaze-AOI snapshot mechanism
(`measureGazeAois`) is **last-measure-wins**, a conditionally-mounted tag is
almost never the one captured at snapshot time — the banner AOI was recorded
in **0 of 30** sessions to date. This is fixed per the file's own
Attitude-AOI pattern (an `aria-hidden`, invisible, always-mounted marker div
carrying the AOI tag, distinct from the visible content it measures):

- A **persistent, invisible, always-mounted placeholder div** now sits at the
  banner's fixed screen position, carrying `data-gaze-aoi="Callout banner"`
  (level `coarse`, unchanged) and an explicit `h-16` height approximating the
  rendered banner's box, unconditionally. The visible banner element continues
  to render conditionally on `calloutText`, untagged — the placeholder is
  content-invariant precisely so the AOI persists whether or not a callout is
  currently in play.
- **Temporal gating rule for binning (change set 2):** because the placeholder
  is always mounted, a raw gaze hit on it does not by itself mean the
  participant was reading a callout. Binning gates banner-hits **temporally**
  to `callout_issued → cleared` windows; outside those windows, a hit on the
  placeholder's screen region falls through to the underlying region (i.e. is
  attributed to whatever region actually occupies that screen space when no
  callout is showing) rather than being counted as banner dwell.
- **Post-hoc rect reconstruction for already-collected sessions.** Sessions
  collected before this hardening landed have no persisted banner rect (the
  0/30 gap above). For those, the banner's AOI rect is **reconstructed
  analytically** from the deterministic layout rule (the same
  `calloutPositionClass` / `calloutWidthClass` logic that positions the
  live element), rather than discarded. This reconstruction is **validated
  against the first post-change session's actually-persisted rect** — the
  analytic reconstruction must reproduce the real, measured placeholder
  rect for the session immediately following the fix, giving a concrete
  correctness check rather than an unverified analytical assumption. This is
  a dated instrument note, the same class of fix as the Attitude-AOI
  container correction it follows the pattern of.

### 6. Load-invariance

Set 4, like Sets 1–3, takes **no load input**. The Ex/V ranks in §3 are fixed
from event-rate and priority structure alone; the disturbance manipulation
changes Attitude's *effective* event rate in both load cells but does not
reorder any rank, in either state, for any modality. Load remains a property
of the primary regulator task, never an input to any prediction layer — the
load × modality interaction is read from the data, not baked into the
prediction (ADR 0037 §2).

### 7. The two-change-set separation is pre-registration hygiene

This ADR and the change set it documents (change set 1) **compute no
observed dwell aggregate whatsoever**. `predictAttentionRanks` is a pure
function of `(state, secondaryId)`, reading only the frozen tables in §3; it
never touches a gaze sample, a session recording, or any binned dwell
quantity. The Python gaze-analysis lens that bins raw gaze samples into
per-session PDT vectors, applies the temporal gating rule (§5), and runs
claims D1–D5 against those observed values is **entirely separate work**,
under its own spec and its own ADR (change set 2). This separation is not an
implementation convenience — it is **itself part of the pre-registration
story**: the prediction-side code that fixes the EV ranks and the
analysis-side code that reads observed dwell against them are architecturally
incapable of leaking into each other, because they do not yet coexist in a
single change set.

### 8. Honesty caveat (standing, as in ADRs 0037/0038)

The ranks in §3 were **fixed in derivation before any dwell aggregate was
computed**. Gaze data already exists on disk for prior sessions (informing
the 0/30 banner-capture finding that motivated §5's hardening), but **no
gaze aggregate — no dwell percentage, no PDT value, no rank derived from
observed data — informed the Ex/V ranks or the EV tables in §3**. The
existing gaze data was consulted only for an instrumentation defect (the
banner AOI's capture rate), never for the content of a prediction. This is
stated explicitly, in the same place and the same style as ADRs 0037 and
0038 state their equivalent caveats, precisely so it cannot be read as an
implicit claim otherwise.

## Provenance / citations

Wickens (2002, 2008), Horrey & Wickens (2003), and Sarno & Wickens (1995)
already appear in `docs/thesis/methods.md` §8 (cited from §2.4's Wickens-MRT
attribution) and are reused here without duplication — SEEV is Wickens'
attention-allocation elaboration of the same multiple-resource programme Set 1
already draws on. Three further entries, confirmed present in the
researcher's Mendeley library, are added to methods.md §8 by this change:

- Horrey, W. J., Wickens, C. D., & Consalus, K. P. (2006). Modeling drivers'
  visual attention allocation while interacting with in-vehicle technologies.
  *Journal of Experimental Psychology: Applied, 12*(2), 67–78.
  doi:10.1037/1076-898X.12.2.67 — the canonical SEEV validation (bandwidth ×
  priority predicting scanning / PDT); also the literature precedent for
  dropping Salience and Effort from an applied SEEV reduction, which this
  ADR's §1 follows.
- Steelman, K. S., McCarley, J. S., & Wickens, C. D. (2011). Modeling the
  control of attention in visual workspaces. *Human Factors, 53*(2), 142–153.
  doi:10.1177/0018720811404026 — SEEV-lineage attention-model validation,
  grounding the ordinal EV reduction's applicability outside driving.
- Helleberg, J. R., & Wickens, C. D. (2003). Effects of data-link modality
  and display redundancy on pilot performance: An attentional perspective.
  *The International Journal of Aviation Psychology, 13*(3), 189–210.
  doi:10.1207/S15327108IJAP1303_01 — aviation scanning under modality
  manipulation, the closest published analogue to this study's
  modality-conditioned scan-pattern prediction.

## Implementation

`src/app/utils/predictionSets.ts`: frozen `SEEV_EV` tables (`tracking` +
`callout` keyed by `secondaryId`) and `predictAttentionRanks(state: 'tracking'
| 'callout', secondaryId): Array<{ region, ev }>`, sorted in frozen table
order (ties keep table order — the voice banner/transcript tie, §3). Pure,
structural, load-invariant; touches no gaze data. Re-exported from
`flidisPredictor.ts` as `predictAttentionAllocation`. Golden tests
(`predictionSets.set4.test.ts`): tables, orderings, the manual/voice table
contrast, and tie behaviour. Table seam: `docs/reports/predictor_table.json`
carries a `predictionSets.set4` block (tracking + per-modality callout
tables), golden-pinned and drift-guarded by
`flidisPredictor.fixture.test.ts` exactly as the Set 2/3 blocks are — the
change-set-2 lens reads this seam rather than re-deriving the tables.
`PrimaryFlightDisplay.tsx` carries the persistent Callout-banner placeholder
described in §5.

## Consequences

- **A fourth, pre-registered LIA layer exists before any human data**: the
  allocation layer's EV rank tables (§3), fixed the same way Sets 1–3 are
  fixed — from structure, not from data.
- **D2b is a documented cross-layer dependency.** Change-set-2's report must
  not present D2b as if it followed from Set 4's own tables; it is Set 2's
  navigation-structure claim, tested on Set 4's dwell measure.
- **The banner AOI's 0/30 capture defect is fixed going forward and
  reconstructable backward** (§5), so the change-set-2 lens has a usable
  banner signal for every session, past and future, not only sessions
  collected after this change.
- **No dwell aggregate exists yet.** Change set 2 is required before D1–D5 can
  be evaluated against real data; this ADR documents the prediction and the
  instrumentation fix only.
- **Docs propagated**: `docs/thesis/methods.md` gains §2.4.4;
  `docs/platform/reference/flidis-predictor.md` gains a Set 4 section and its
  LIA summary table gains the allocation column; `docs/adr/README.md` gains
  this ADR's index row.

## Alternatives considered

### Score Salience and Effort as additional EV terms (full SEEV, not a reduction)

Rejected. Salience has no genuine bottom-up visual-capture candidate in this
display (the one alerting event, the callout chime, is auditory); scoring a
Salience term with no principled non-zero value across regions would be
decorative, not structural. Effort is exactly the kind of learned,
individual-difference-laden quantity the project's other layers (the
joystick navigation excess, ADR 0037 §3; the dual-task inflation, ADR 0037
§4) already treat as a measured finding rather than a prediction input —
scoring it a-priori here would break that consistency for no evidentiary
gain, since no participant data exists yet to grade Effort against.

### Continuous EV probabilities instead of lowest-ordinal integer ranks

Rejected, per the researcher's standing ordinal-stance argument that runs
through Sets 1–3 as well: this project's predictions are pre-registered as
**ordinal and structural**, fixed before data collection, with quantitative
inference reserved for what is actually observed. A continuous EV model would
invite exactly the kind of point-estimate precision the ranks are not
warranted to support at this stage — the claims tested (D1–D5) are all rank-
order or rank-correlation claims, not magnitude claims, so a continuous
parameterisation would not buy any additional falsifiability while
introducing unjustified precision.

### Fold D2b into the EV tables by giving joystick and touch different Control-panel ranks

Rejected. Set 4 has no structural, a-priori basis to differentiate touch and
joystick on the Control-panel region at this coarse AOI grain — both are
direct manual entry to the same panel. Manufacturing a rank split to make D2b
"fall out" of the table would misrepresent the claim's actual provenance
(Set 2's navigation structure) as if it were Set 4's own EV-derived
prediction. Labeling D2b explicitly as a cross-layer import (§4) is more
honest and keeps the EV tables a faithful record of what Set 4 alone can
derive.

## Related

- [ADR 0037](0037-prediction-sets-2-3-procedural-and-tonic.md) — Sets 2 & 3;
  the joystick navigation-inefficiency-as-finding precedent this ADR's
  Effort-as-finding treatment follows, and the source of D2b's cross-layer
  claim.
- [ADR 0038](0038-voice-grain-correction-structural-duration.md) — the voice
  grain correction; unaffected by this ADR.
- [ADR 0032](0032-voice-verification-read.md) — Set 1's P7 voice
  verification read; the intensity-layer ancestor of this ADR's D3/D4 claims
  and of the "voice least visually demanding, not eyes-free" framing.
- [docs/platform/reference/flidis-predictor.md](../platform/reference/flidis-predictor.md)
  — reference doc, updated with this ADR.
- `docs/superpowers/specs/2026-07-03-set4-seev-attention-allocation-design.md`
  — the design note this ADR ratifies.
