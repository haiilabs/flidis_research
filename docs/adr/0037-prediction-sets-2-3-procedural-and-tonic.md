# ADR 0037 — Prediction Sets 2 & 3: procedural-count (threaded cognition) and tonic occupancy, renaming ADR 0028's "Set 2"

**Status:** Accepted — 2026-07-02.
**Amends:** [ADR 0027](0027-derived-channel-load.md) (derived channel-load, the structural basis both new sets read from), [ADR 0028](0028-demand-weighted-predictor-and-robustness.md) (renames its "Set 2 = exposure" to **Set 3**; see the ADR 0028 amendment banner).
**Supersedes:** ADR 0028's naming of the exposure-weighted predictor as "Prediction Set 2" — that predictor is now implemented as **Set 3** (tonic occupancy); the name **Set 2** is reassigned to the new procedural-count layer defined here.
**Relates:** [docs/platform/reference/flidis-predictor.md](../platform/reference/flidis-predictor.md) (reference doc, updated with this ADR).

> **Amended by [ADR 0038](0038-voice-grain-correction-structural-duration.md)
> (2026-07-03):** voice Set 2 count corrected 3 → D+4 (grain rule); voice
> Set 3 band (12–24 s a-priori) replaced by structural KLM+R composition.
> Voice values quoted below (N=3; duration band 12–24s / E 0.32889–0.65778)
> are superseded — see ADR 0038 for corrected values. Touch, joystick, and
> Set 1 are unaffected and stand as written.

## Context

Set 1 (`predictInterference`, ADR 0009/0010/0027/0030/0031/0032) is a shipped,
structural, load-invariant score for how strongly a secondary modality's
resource channels overlap the flying task: **joystick 2.0875 > touch 2.0 >
voice 1.6444444444444444**. It answers *how bad per moment* — resource-conflict
**intensity** — but it is blind to two further, orthogonal, and equally
structurally-derivable properties of a secondary modality's demand on the
operator:

1. **How many discrete procedural steps** a value entry costs. Each operator
   act (a hat-press, a tap, an utterance) is a serial grab of the procedural /
   threaded-cognition bottleneck (Salvucci & Taatgen, 2008) — a **count**,
   contended in short, discrete bursts against the primary control loop.
2. **How long the channels are held.** Intensity says nothing about duration;
   a high-intensity, half-second interaction and a lower-intensity,
   twenty-second interaction impose very different tonic loads on the shared
   session clock.

ADR 0028 anticipated the second of these — it called it "Prediction Set 2" —
but froze it as a design decision only ("Prediction Set 2 is NOT yet
implemented", per its 2026-06-19 status note) pending bench-capture of
per-execution durations. Since then a fuller three-layer scheme was worked out
(2026-07-02 brainstorm; `docs/superpowers/specs/2026-07-02-prediction-sets-2-3-procedural-and-tonic.md`)
that separates **count** from **time** as two distinct, independently
motivated, independently interesting layers — both implementable *now*,
structurally, without bench capture, because both are computable a priori from
the interaction grammar and established human-performance literature rather
than from measured occupancy fractions. ADR 0028's exposure formulation
(`E(m,l) = score(m) × f(m,l)`) is the ancestor of the *time* layer defined
here, refined and renamed. This ADR ratifies both layers as implemented,
tested code (`src/app/utils/predictionSets.ts`, `keypadLayout.ts`,
re-exported from `flidisPredictor.ts`) and renumbers them to remove the
naming collision with ADR 0028.

## Decision

### 1. The three-layer scheme

| Set | Name | What it measures | Mechanism | Status |
|---|---|---|---|---|
| **Set 1** | Intensity | Resource-channel overlap per moment | Wickens/FLIDIS conflict matrix, union demand vector | Shipped (ADR 0009–0032) |
| **Set 2** | Procedural count (threaded cognition) | Discrete operator-initiated executions `N` to complete one value entry | Threaded cognition — each execution is a serial grab of the procedural bottleneck (Salvucci & Taatgen, 2008) | Shipped, this ADR |
| **Set 3** | Tonic occupancy | How long the channels are held, `E = Set1 × f` | Set 1 intensity weighted by session time-fraction | Shipped, this ADR (renamed from ADR 0028's "Set 2") |

Together these instantiate a **Layered Interference Account (LIA)**: Set 1 is
the resource-conflict intensity term (`I_MRT`), Set 2 is the procedural-
bottleneck count term (`I_TC`, threaded-cognition), and Set 3 is tonic
occupancy — intensity re-expressed on the session clock (`I_MRT × time`). The
three layers are not competing predictors of the same thing; they are
orthogonal readings of the same designed structure, at three different
grains (per-collision, per-execution, per-session).

### 2. Load-invariance

**Both new sets are load-invariant**, exactly as Set 1 is. Load (`low` /
`high` disturbance) is a property of the **primary** regulator task, not of
the secondary modality — it is not an input to any of the three prediction
sets. This is a deliberate modelling commitment, not an oversight: baking a
load-dependent multiplier into a modality's prediction would pre-suppose the
very **load × modality interaction** the study exists to test. All three sets
therefore predict *modality* structure only; the interaction — whether high
load amplifies the modality gaps more than low load does — is a property of
the *data*, tested empirically (methods.md §2.4, §6), never a prediction
input. (Set 2's `N` is meaned over the study's low+high callout values because
those are the only frozen callout targets on record, not because load enters
the formula — the six values collapse to per-modality means precisely because
`N` does not vary systematically with load; see §4.)

### 3. Set 2 — procedural count `N`

`N(secondary)` = the number of discrete **operator-initiated executions**
required to enter one value. An execution is any atomic act that grabs the
serial procedural resource: wake-word, utterance, tap, hat-press, select,
confirm. Perceptual reads are not executions (they belong to the tonic/Set 3
side). `N` is computed structurally from the atom grammar and is therefore
**load-invariant** and computable **a priori**, before any human data:

- **voice** = `3` (wake-word + one command-utterance carrying the whole value
  + confirm/reject). Fixed regardless of the value spoken.
- **touch** = `digits + 2` (one target-select + one direct tap per digit +
  one confirm). Position-independent, because touch targets are reached by
  direct tap.
- **joystick** = `1 (activate) + Σ_digits[ hatSteps(prev→digit) + 1 (select) ]
  + hatSteps(last→ENT) + 1 (confirm)`, where `hatSteps` is the **Manhattan
  distance** (`|Δrow| + |Δcol|`) between keypad keys under the interface's
  real 4-way, no-wrap, edge-blocked hat navigation
  (`useJoystickKeypadNavigation` / `spatialNavigation.ts`), from a fixed
  start cursor (digit `1`). ENT is a column-spanning button, reachable in
  `|ENT_ROW − row|` steps from any column — the one geometric special case
  (`keypadLayout.ts`).

**Joystick: the shortest-path IDEAL, not observed navigation.** The joystick
`N` above is a **deterministic, a-priori shortest-path ideal** — the minimum
number of hat-presses a perfectly-informed navigator would need. It is
**not** how any given participant actually navigates. A real operator's path
is always ≥ the ideal; the excess is a genuine **navigation-inefficiency
finding**, measured separately and post-hoc, never fed back into the
prediction. Grounding from the current interpreter log: observed joystick
executions run **~68 per session** (`cursor_advance` ≈ 47 hat-steps +
`accumulator_write` ≈ 14 selects + commits/activates ≈ 7 — hat-steps and
selects are logged as **separate** events, not lumped), against a
shortest-path ideal of ~35–45 per session for the same callouts — **real ≈
1.7× ideal**. Using the ideal is the conservative choice: it is a structural
lower bound, so joystick's true procedural burden is *higher* than Set 2
credits it, which only strengthens (never inflates) its top ranking. The
excess itself is threaded-cognition-relevant (it is additional bottleneck
contention the ideal does not capture) and is reserved as a reported finding,
not a prediction input (`keypadLayout.ts` module doc; `predictionSets.ts`).

**Frozen values (golden-pinned, verbatim from the live predictor and its
tests):**

| Modality | `N` (mean over the 6 frozen low+high study values) | Exact form |
|---|--:|---|
| joystick | **≈ 12.6667** | `76/6` |
| touch | **≈ 5.6667** | `17/3` |
| voice | **3** | fixed |

Per-value joystick `N` (shortest-path ideal, per field): low **IAS 10 / ALT
12 / HDG 12**; high **IAS 13 / ALT 16 / HDG 13**. Touch `N = digits + 2`: IAS
**5**, ALT **7**, HDG **5** (digit counts 3/5/3). Voice `N = 3` for every
field (wake + utter + confirm).

**Ranking: joystick > touch > voice on count.** This is the bursty,
step-locked, procedural-bottleneck ordering — joystick's spatial hat
navigation multiplies its execution count well past touch's direct-tap
economy, and voice collapses an entire value into a single utterance.

### 4. Set 3 — tonic occupancy `E`

`E(primary, secondary) = Set1(primary, secondary) × f(secondary)`, where
`f(secondary) = (3 callouts × per-callout duration_s) / 180 s` (the study's
3-callout, 180 s session clock — methods.md §2.1/§4). Load-invariant, for the
same reason as Set 2 (§2): `f` is the modality's own duration structure, not a
function of primary-task load.

**Duration provenance differs by modality, and this is deliberate:**

- **touch, joystick (manual)** — duration is **computed from the action
  structure**, a-priori, via the Keystroke-Level Model: `duration = N × K +
  2 × M`, where `N` is the Set 2 execution count for that value, `K = 0.2 s`
  is the KLM keystroke/tap operator (Card, Moran & Newell, 1980), and `2M`
  (`M = 1.35 s`) covers two KLM mental operators (decide + verify) per entry.
  Manual duration is therefore the **same executions Set 2 counts**, weighted
  by their literature operator-times — Set 2 is the unweighted count, Set 3's
  manual `f` is that count costed in seconds. (The keystroke/tap operator
  basis generalises KLM to touchscreens per the Touch-Level Model, Rice &
  Lartigue, 2014; the joystick's spatial hat-to-hat traversal is a pointing
  act whose time law is refined by Fitts, 1954, and its two-dimensional
  extension MacKenzie & Buxton, 1992 — the shortest-path step count from Set 2
  stands in for the target-acquisition term here, so no separate Fitts index
  is computed on top of it.)
- **voice** — no established KLM-class operator index exists for a
  recogniser round-trip + confirm loop, so duration is an **a-priori 12–24 s
  band** (native-fluent operator → non-native / slower speech), a
  common-sense bracket, **not** estimated or fitted from any participant
  data. This is the one non-structurally-computed input in the whole scheme,
  and it is flagged as such rather than hidden inside a point estimate.

**No dual-task scale factor.** The manual durations above are **single-task**
literature floors (KLM assumes an unencumbered, well-practised operator).
Real dual-task entry will almost certainly take longer than the single-task
floor — but that inflation is not multiplied into the prediction. It is
reserved as a **reported finding** (`observed ÷ predicted`, read against the
dual-task literature — Wickens' MRT dual-task decrement; He et al., 2014,
speech-vs-manual entry while driving; El Iskandarani et al. (2025,
"Multitasking Tug-of-War"), task modality × load level dual-task
interference), exactly parallel to the joystick count-excess treatment in §3. This
keeps Set 3, like Set 2, an a-priori structural prediction rather than a
model fit to the very data it is meant to predict.

**Frozen values (golden-pinned, verbatim from the live predictor and its
tests; primary = `physical.joystick.regulator`):**

| Modality | `f` basis | Tonic occupancy `E` |
|---|---|--:|
| touch | KLM floor, mean duration **3.8333 s** | **≈ 0.12778** |
| joystick | KLM floor, mean duration **5.2333 s** | **≈ 0.18208** |
| voice | a-priori 12 s → 24 s band | **≈ 0.32889 → 0.65778** |

Manual values are degenerate points (`low == high`); voice is reported as a
band. Constants: `K = 0.2 s`, `M = 1.35 s` (Card, Moran & Newell, 1980);
session clock `180 s`, `3` callouts per session; voice band `12–24 s`; **no**
dual-task scale factor applied to any of the three.

**Ranking: voice > joystick > touch on time.** Voice's slow recogniser
round-trip dominates even though it is cheapest on Set 1 intensity and lowest
on Set 2 count — the tonic layer inverts the count-layer story.

### 5. The count-vs-time spotlight (the cross-validating prediction)

Set 2 and Set 3 produce **opposite orderings on the same shared session
clock**:

- **Count (Set 2):** joystick > touch > voice — bursty, step-locked
  interference; joystick contends the procedural bottleneck most *often*.
- **Time (Set 3):** voice > joystick > touch — tonic, sustained occupancy;
  voice holds the channel *longest* per contention.

This is not an inconsistency to be reconciled — it is the headline structural
finding the two layers exist to expose. Joystick is a *high-frequency, short*
disruptor; voice is a *low-frequency, long* one. A single scalar prediction
(Set 1 alone) cannot distinguish these two interference *shapes*; reading
count and time as separable layers on the same clock does, and gives the
study two independent, falsifiable, structurally-derived predictions instead
of one. Both layers are pre-registered before any human data exists, exactly
as Set 1 is.

### 6. The LIA mapping

| LIA term | Prediction Set | Grain |
|---|---|---|
| `I_MRT` — resource-conflict intensity | Set 1 | per-collision (channel overlap) |
| `I_TC` — procedural-bottleneck count | Set 2 | per-execution (threaded cognition) |
| Tonic occupancy | Set 3 | per-session (Set 1 × time-fraction) |

Set 1 and Set 2 are the two mechanistically distinct interference accounts
(resource conflict vs. serial procedural bottleneck) the literature treats as
separable (Wickens' MRT vs. Salvucci & Taatgen's threaded cognition); Set 3 is
not a third mechanism but a re-expression of Set 1 on the session clock,
which is what makes the count-vs-time contrast (§5) a genuine within-Set-1
finding rather than a confound between two different intensity models.

## Provenance / citations

All confirmed present in the researcher's Mendeley library.

- Card, S. K., Moran, T. P., & Newell, A. (1980). The Keystroke-Level Model
  for User Performance Time with Interactive Systems. *Communications of the
  ACM*. doi:10.1145/358886.358895 — `K`, `M` operator times (Set 3 manual
  duration).
- Rice, A. D., & Lartigue, J. W. (2014). Touch-Level Model (TLM): Evolving
  KLM-GOMS for touchscreen and mobile devices. *ACM SE 2014*.
  doi:10.1145/2638404.2638532 — touch-tap operator basis.
- Fitts, P. M. (1954). The information capacity of the human motor system in
  controlling the amplitude of movement. *Journal of Experimental Psychology*.
  doi:10.1037/h0055392 — pointing-time law (refinement basis for the
  joystick's spatial hat-to-hat traversal).
- MacKenzie, I. S., & Buxton, W. (1992). Extending Fitts' law to
  two-dimensional tasks. *CHI '92*. doi:10.1145/142750.142794 — 2-D targeting
  refinement.
- Salvucci, D. D., & Taatgen, N. A. (2008). Threaded cognition: An integrated
  theory of concurrent multitasking. *Psychological Review*.
  doi:10.1037/0033-295X.115.1.101 — the serial procedural bottleneck; the
  theoretical basis for Set 2 = execution count.
- Brumby, D. P., Howes, A., & Salvucci, D. D. (2007). A cognitive
  constraint model of dual-task trade-offs in a highly dynamic driving task.
  *CHI 2007* — the procedural dual-task time-cost analogue to Set 2's count.
- He, J., Chaparro, A., Nguyen, B., Burge, R. J., Crandall, J., Chaparro, B.,
  Ni, R., & Cao, S. (2014). Texting while driving: Is speech-based text
  entry less risky than handheld text entry? *Accident Analysis &
  Prevention* — dual-task inflation grounding for the Set 3 finding
  (speech-vs-manual entry).
- El Iskandarani, M., Bolton, M., & Riggs, S. L. (2025). Multitasking
  tug-of-war: Exploring the impact of task modality, task load level, and
  task load type on dual-task interference in virtual reality. *Human
  Factors*. doi:10.1177/00187208251396766 — load × modality dual-task-
  interference grounding for the Set 3 dual-task-inflation finding (§4);
  adjacent to, and distinct from, He et al. (2014)'s direct
  voice-duration-inflation support.
- (Optional aviation grounding) van Zon, N. C. M., Borst, C., Pool, D. M., &
  van Paassen, M. M. (2020). Touchscreens for Aircraft Navigation Tasks...
  Using Fitts' Law. *Human Factors*. doi:10.1177/0018720819862146.

## Implementation

`src/app/utils/predictionSets.ts` (+ `keypadLayout.ts` for the joystick
shortest-path geometry), re-exported from `flidisPredictor.ts` as
`predictProceduralCount` (Set 2) and `predictTonicOccupancy` (Set 3). Golden
tests: `predictionSets.set2.test.ts`, `predictionSets.set3.test.ts`,
`keypadLayout.test.ts`. Set 1 (`predictInterference`, `FLIDIS_CONFLICT`) is
untouched by this ADR.

## Consequences

- **ADR 0028's "Set 2" is renamed Set 3** and is now **implemented** — see
  the ADR 0028 amendment banner. Its abandon-handling note (completed-only
  entries + a separately-reported completion rate) is superseded by the
  implementation here: Set 3 duration is computed from the structural
  KLM/voice-band model, not from observed onset→commit timestamps, so the
  abandoned-entry capping question ADR 0028 raised for its bench-capture path
  does not arise for the a-priori Set 3 shipped here. Observed-duration
  bench capture (ADR 0028's original cell-exposure formulation, from measured
  onset→commit durations) remains a *separate*, still-unimplemented,
  data-informed variant, orthogonal to this a-priori Set 3.
- **Two new pre-registered, falsifiable predictions exist before any human
  data**: the Set 2 count ordering (joystick > touch > voice) and the Set 3
  tonic ordering (voice > joystick > touch). Both are reported alongside Set
  1 in methods.md and the reference doc; neither replaces Set 1.
- **The joystick navigation-efficiency excess (~1.7× ideal) is documented as
  a future analysis**, not implemented as a prediction input. Measuring and
  reporting it is separate work.
- **Docs propagated**: `docs/thesis/methods.md` gets a "Prediction sets"
  subsection; `docs/platform/reference/flidis-predictor.md` documents
  `predictProceduralCount` / `predictTonicOccupancy`.

## Alternatives considered

### Fold Set 2 and Set 3 into a single combined score

Rejected. Count and time predict **opposite orderings** (§5) — collapsing
them into one number would erase exactly the structural finding (bursty vs.
tonic interference shape) the two-layer split exists to expose, and would
reintroduce the single-scalar limitation Set 1 already has on its own.

### Estimate Set 3's voice duration from observed pilot data instead of an a-priori band

Rejected as circular for the same reason ADR 0028 rejected weighting from
observed occupancy at prediction time: a duration fitted from the very data
the prediction is tested against is no longer a pre-registered, falsifiable
input. The 12–24 s band is a common-sense a-priori bracket; the dual-task
inflation (observed ÷ predicted) is reported as a finding instead (§4).

### Use observed joystick navigation counts (not the shortest-path ideal) for Set 2

Rejected. Real per-participant navigation is exactly the kind of learned,
individual-difference-laden quantity a *structural, a-priori* prediction
should not depend on — and it is not yet measured before the first
participant runs. The shortest-path ideal is deterministic, computable from
the interface's geometry alone, and conservative (§3); the gap between ideal
and observed is preserved as a reported finding rather than discarded.

## Related

- [ADR 0027](0027-derived-channel-load.md) — derived channel-load; the
  structural atom grammar both new sets read from.
- [ADR 0028](0028-demand-weighted-predictor-and-robustness.md) — the
  exposure-weighted predictor this ADR renames Set 3 and marks implemented;
  its knob-robustness pre-registration is unaffected.
- [ADR 0031](0031-flidis-predictor-deknobbed-and-renamed.md) — the frozen
  Set 1 scores (2.0875 / 2.0 / 1.6167 pre-P7) this ADR's Set 3 multiplies by
  `f`.
- [ADR 0032](0032-voice-verification-read.md) — the current frozen Set 1
  scores (2.0875 / 2.0 / 1.6444444444444444) this ADR's Set 3 actually uses.
- [docs/platform/reference/flidis-predictor.md](../platform/reference/flidis-predictor.md)
  — reference doc, updated with this ADR.
- `docs/superpowers/specs/2026-07-02-prediction-sets-2-3-procedural-and-tonic.md`
  — the design note this ADR ratifies.

## Note (2026-08-11): session timeline at acceptance

At this ADR's acceptance date (2026-07-02), participant sessions for
FLIDIS001–006 already existed in the study database (first sessions
2026-06-30 to 2026-07-01; read-only verification 2026-08-11). Sets 2 and 3
were defined without consulting any collected data — no Set-2/3 analysis
pipeline existed at that date. Any reading of this ADR's a-priori language as
a data-nonexistence claim is corrected here, at the same precision as ADR
0038's amendment of 2026-08-11. Set 1's freeze (ADR 0032, 2026-06-19)
pre-dates all participant data by eleven days.
