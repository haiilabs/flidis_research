# ADR 0038 — Voice grain correction: Set 2 count and structural Set 3 duration

**Status:** Accepted — 2026-07-03.
**Amends:** [ADR 0037](0037-prediction-sets-2-3-procedural-and-tonic.md) (Prediction Sets 2 & 3: procedural-count and tonic occupancy) — corrects voice's Set 2 count and replaces voice's Set 3 duration with a structural model. Set 1, touch, and joystick are unaffected.
**Relates:** [docs/platform/reference/flidis-predictor.md](../platform/reference/flidis-predictor.md) (reference doc, updated with this ADR); `docs/superpowers/specs/2026-07-03-voice-grain-set2-set3-correction.md` (the design note this ADR ratifies).

## Context

ADR 0037 shipped Set 2 (procedural count) and Set 3 (tonic occupancy) with
voice frozen at `N = 3` and a subjective 12–24 s a-priori duration band. On
review, both of those voice inputs turned out to rest on a **grain
inconsistency** — not a data-fit problem, but a structural modelling error
caught in design review.

**The inconsistency, concretely.** Touch and joystick's Set 2 counts are built
from **discrete operator acts**: every tap is one execution, every hat-press
is one execution. Voice's `N = 3` was instead built from **interpreter
atoms**: wake `mode_activation`, one `value_entry`, one `confirmation` — three
atoms, regardless of how many digits the value carries. But the protocol
*enforces* segmentation on voice exactly as it enforces discrete taps or
hat-presses: participants speak `AIRCRAFT · SET · <TARGET> · d₁ … d_D ·
CONFIRM` sequentially, digit by digit, with enforced inter-segment gaps (the
"to" bridge instructed omitted). One `value_entry` *atom* was quietly
absorbing an entire segmented spoken command — five digits collapsed into a
single count unit that a five-digit touch entry or joystick entry would never
get. Under threaded cognition (Salvucci & Taatgen, 2008) the procedural
resource is amodal: each spoken segment is its own discrete plan → articulate
→ await-parser cycle, the same grain as a keystroke. Counting voice at the
atom grain while counting touch/joystick at the operator-act grain compared
two different units of measurement under one column header.

**This was caught in design review, before any Set-2-vs-data analysis.** No
participant data existed yet at any point in this correction — this is not a
fit to pilot results, and no pilot or study data was consulted in deriving it.
The correction is exactly as a-priori and structural as the scheme ADR 0037
shipped; it corrects the *grain* the a-priori rule was applied at, not the
a-priori-vs-fitted status of the rule itself.

> **Correction (2026-08-11):** the categorical sentence above — "No participant
> data existed yet at any point in this correction" — is inaccurate as an
> existence claim and is corrected by the dated amendment
> "[Correction of the data-existence claim](#amendment-2026-08-11-correction-of-the-data-existence-claim)"
> at the end of this ADR. The substantive claim (no collected data was
> consulted) stands.

Separately, Set 3's voice duration was already flagged in ADR 0037 §4 as "the
one non-structurally-computed input in the whole scheme" — a subjective
12–24 s band grounded only in a native-vs-non-native speech-rate intuition,
not derived from the interaction grammar the way the manual KLM durations
are. Once the Set 2 grain was corrected to segment-level, the same segment
grammar makes a structural, KLM-class duration model possible for voice too,
closing that flagged gap in the same change.

**Grain rule (now explicit, governing both Set 2 and Set 3's segment
structure):**

> one Set 2 execution = one discrete, operator-initiated act — a press or a
> spoken segment — as instructed by the protocol.

## Decision

### 1. Set 2 correction — `N = D + 4`

`executionCount('voice.handsfree', digits)` = **digits.length + 4**.

| Segment | Count | Note |
|---|--:|---|
| wake word | 1 | parser activation |
| SET | 1 | command word |
| target word | 1 | field name (ALTITUDE / SPEED / HEADING) |
| digits | `D` | one execution per spoken digit |
| confirm | 1 | CONFIRM utterance |
| **N** | **D + 4** | |

The bridge word "to" is **instructed-omitted** per protocol and is not
counted (it is never spoken, not merely unscored).

**Per study value** (voice scenarios ltsksB/htsksb; `D = 3, 5, 3` low, `3, 5,
3` high): `N = 7, 9, 7, 7, 9, 7`.

`predictProceduralCount('voice.handsfree')` = mean of those six values =
`46/6 = 23/3 ≈ 7.6667`.

**New Set 2 ranking:** `joystick 76/6 ≈ 12.67 > voice 23/3 ≈ 7.67 > touch
17/3 ≈ 5.67`. Voice **overtakes** touch on count under the corrected grain —
this is the one ordering that moves. The joystick-tops-count /
voice-tops-time inversion (ADR 0037 §5, the count-vs-time spotlight) is
**unchanged**: joystick still tops Set 2, voice still tops Set 3 (§2 below).
Touch and joystick `N` are **untouched** by this correction — only voice's
counting grain was wrong.

### 2. Set 3 correction — structural voice duration (replaces the 12–24 s band)

No established KLM-class operator index previously existed for voice; the
corrected Set 2 segment grammar now supplies one directly, using
Card/Moran/Newell's own **response (R)** operator — the system-response wait
their 1980 model already defines alongside K (keystroke) and M (mental
preparation). This is not a new operator invented for FLIDIS: R is native to
the same KLM paper Set 3's manual durations already cite for K and M (ADR
0037 §4, Card, Moran & Newell, 1980).

```
voiceDuration(D) = ΣS + (D+1)·G + R_wake + R_preview + R_confirm + 2M
```

| Operator | Range (s) | Applies to | Provenance |
| --- | --- | --- | --- |
| S_short | 0.3–0.5 | SET, CONFIRM, each digit | speech-rate literature (~150 wpm) |
| S_long | 0.5–0.8 | wake word, target word | same |
| G ×(D+1) | 0.3–0.8 | enforced inter-segment gaps | protocol constant (briefing) |
| R_wake | 0.5–2.0 | parser wake ack | recognizer characterization (interim: researcher-observed) |
| R_preview | 1.5–2.5 | STT preview renders | same |
| R_confirm | 0.5–1.0 | parser acks confirm | same |
| M ×2 | 1.35 | decide before wake; verify preview read | Card et al. 1980 (same convention as manual) |

The `M` row is the same KLM mental-operator convention ADR 0037 already
applies to touch and joystick (decide-before, verify-after — one `M` each).
The three `R` rows are **also** Card, Moran & Newell's own operator set: KLM
defines `R` as the system-response wait whenever the interface, not the
operator, is the pacing element — exactly voice's parser-wake
acknowledgement, its speech-to-text preview render, and its confirm
acknowledgement. Using `R` here is an application of an existing KLM operator
FLIDIS had not yet needed, not an addition to the model.

**Segment counts per value:** `2×S_long` (wake, target) + `(2+D)×S_short`
(SET, confirm, digits).

**Boundary accounting — why the gap count is `D+1`, not `D+3`.** The token
string `wake · SET · target · d₁ … d_D · confirm` has `D+4` tokens and
therefore `D+3` inter-token boundaries, while the formula prices only
`(D+1)` gaps. This is deliberate: Set 2 counts **tokens** (`N = D+4`
executions), the duration model prices **boundaries**, and each of the
`D+3` boundaries is priced exactly once, partitioned by what fills it —
- `wake → SET` is **R_wake** (the operator waits for the parser's wake
  acknowledgement before speaking the command; a system wait, not a
  protocol-enforced articulation gap);
- the `D+1` boundaries inside the command utterance
  (`SET → target`, `target → d₁`, and the `D−1` inter-digit boundaries)
  are the protocol's **enforced G gaps** — the "≤500 ms between each
  segment" instruction applies within the command;
- `d_D → confirm` is **R_preview + M** (wait for the speech-to-text
  preview to render, read it, then speak the confirmation).

`1 + (D+1) + 1 = D+3` — no boundary is double-counted or omitted; the
Set 2 token tally and the Set 3 boundary tally differ by construction,
not by error.

**Closed forms**, folding the per-operator ranges into `D`-parameterised
bounds:

- `min(D) = 7.1 + 0.6·D`
- `max(D) = 11.6 + 1.3·D`

**Worked check — the D=5 floor.** `min(5) = 7.1 + 0.6×5 = 7.1 + 3.0 = 10.1 s`.
This reproduces the ≈10 s floor previously only asserted qualitatively as
part of the 12–24 s band's lower reach — the structural model now derives
that floor from the operator composition rather than stating it as a
bracket endpoint.

**Voice tonic occupancy** — `E = Set1 × f`, mean over the six study values
(`D̄ = 11/3`, mean over `D = 3, 5, 3, 3, 5, 3`):

- mean duration: **9.3 s → 16.3667 s** (min-composition mean → max-composition mean)
- `f = duration / 60`: **0.155 → 0.272778**
- `E_voice = 1.6444… × f ≈ 0.254889 → 0.448568`

This replaces the old a-priori band `0.32889–0.65778` (ADR 0037 §4).

**Ranking robustness check.** `voice > joystick > touch` on time remains
robust across the *whole* corrected band, not just at its mean: comparing the
band's **low** end against joystick's point value, `voice.low 0.2549 >
joystick 0.1821` — the new, narrower voice band does not cross joystick's
Set 3 value anywhere in its range, so the Set 3 ranking is unchanged by this
correction even though the numbers themselves moved substantially.

Manual (touch, joystick) KLM durations are **unaffected** — this correction
touches voice only. `klmDuration` **still throws** for voice (it remains a
manual-only function); `VOICE_DURATION_BAND` is **removed**, replaced by
`VOICE_OPERATORS` (the operator table above) and `voiceDuration(digits)` (the
composition function).

### 3. What is explicitly unmoved

- **Set 1 is untouched**: `joystick 2.0875 > touch 2.0 > voice
  1.6444444444444444` stands exactly as ADR 0032 froze it. This correction
  touches Set 2 and Set 3 only.
- **Touch and joystick Set 2 `N`, and touch and joystick Set 3 durations, are
  untouched.** Only the voice grain was wrong; the touch and joystick counts
  were already built at the correct operator-act grain.
- **No dual-task scale factor** is introduced anywhere by this correction.
  Load-invariance is preserved exactly as ADR 0037 §2 committed: the
  corrected voice duration model, like the original band it replaces, takes
  no load input and applies no multiplier for dual-task conditions. This
  remains a structural, load-invariant, a-priori correction, not a
  data-fitted one.

### 4. Interim status of the `R` ranges and the bench-characterization follow-up

The `R_wake`, `R_preview`, and `R_confirm` ranges in the operator table are
**interim, researcher-observed** values, not yet characterized against the
actual speech-recognition/parsing pipeline's measured latency distribution.
They are structurally motivated (they slot into Card/Moran/Newell's `R`
operator at the correct points in the interaction) but their specific
numeric bounds are a placeholder pending instrumentation.

The named, concrete follow-up is **bench characterization via execution-log
timestamps**: once the interpreter emits per-segment timestamps for the voice
pattern (see §5 below), the wake-ack, preview-render, and confirm-ack
latencies can be measured directly from bench runs and the `R` ranges
re-frozen from measured data rather than researcher observation. This is
tracked as follow-up work, not blocking this correction — the interim ranges
are structurally sound placeholders, exactly as Set 3's original 12–24 s band
was flagged as an interim input in ADR 0037.

### 5. Companion work — voice-pattern regraining (named, out of scope here)

This ADR corrects the **prediction-side** counting and duration model only.
It does not touch `voice.handsfree.ts`, which currently still models an
entire spoken command as **one `value_entry` atom** at the interpreter/pattern
level — the same atom-level grain this ADR identifies as the root cause of
the Set 2 miscount (§Context). The deeper, spec-level fix — restructuring the
voice pattern so `N` is grammar-derived directly from the pattern's own atom
sequence (rather than computed out-of-band in `predictionSets.ts`), and
adding per-segment execution-log timestamps that would also retire the
interim `R` ranges (§4) — is a **separate, companion feature**: its own
brainstorm → spec → plan, deliberately not bundled into this docs-only
correction. This ADR corrects the *prediction*; the pattern-level regraining
that would make the prediction fall directly out of the shipped pattern
structure remains future work.

## Provenance / citations

No new citations are required beyond what ADR 0037 already cites. The one
addition of substance is that **Card, Moran & Newell (1980)** is now cited
for its **R** (system-response) operator, not only its `K` and `M` operators
as in ADR 0037 §4 — restated here because R is the operator this ADR's
`voiceDuration` composition depends on:

- Card, S. K., Moran, T. P., & Newell, A. (1980). The Keystroke-Level Model
  for User Performance Time with Interactive Systems. *Communications of the
  ACM*. doi:10.1145/358886.358895 — `K`, `M` (manual durations, ADR 0037),
  and now `R` (voice system-response waits: wake ack, STT preview render,
  confirm ack — this ADR).
- Salvucci, D. D., & Taatgen, N. A. (2008). Threaded cognition: An integrated
  theory of concurrent multitasking. *Psychological Review*.
  doi:10.1037/0033-295X.115.1.101 — the serial procedural bottleneck; the
  theoretical basis for reading each spoken segment as its own execution
  (§Context), unchanged from ADR 0037.

## Implementation

`src/app/utils/predictionSets.ts` — voice branch of `executionCount` (now
`digits.length + 4`); `VOICE_OPERATORS` + `voiceDuration(digits)` added;
`VOICE_DURATION_BAND` removed; `tonicOccupancy`'s voice branch uses the mean
structural duration band. Golden tests re-pinned:
`predictionSets.set2.test.ts` (voice `N` per value, mean `23/3`),
`predictionSets.set3.test.ts` (voice duration closed forms, `E` band, both
rankings including the `voice.low > joystick` robustness assertion).
`docs/reports/predictor_table.json`'s `predictionSets` block updated to the
values the fixture tests print, with its `_provenance` string updated to
reference this ADR. Set 1 (`predictInterference`, `FLIDIS_CONFLICT`) is
untouched.

## Consequences

- **Voice overtakes touch on Set 2 count**: the published Set 2 ranking
  changes from `joystick > touch > voice` (ADR 0037) to `joystick > voice >
  touch`. This is a genuine correction to a pre-registered, falsifiable
  prediction, made before any human data — it is disclosed here rather than
  silently re-pinned.
- **Voice's Set 3 band narrows and shifts down**: `0.32889–0.65778` →
  `0.254889–0.448568`. The ranking it supports (`voice > joystick > touch`
  on time) is unchanged and remains robust across the whole new band (§2).
- **Set 3's "one non-structurally-computed input" flag (ADR 0037 §4) is
  retired for voice's duration basis** — voice duration is now a structural
  KLM+R composition, on the same footing as the manual KLM durations, modulo
  the interim status of the `R` ranges specifically (§4), which is a
  narrower, more precise caveat than "the whole duration is a subjective
  band."
- **The `R` ranges are a new, narrower interim-input flag**, replacing the
  old whole-band flag, with a named concrete follow-up (bench
  characterization via execution-log timestamps, §4).
- **Voice-pattern regraining is named as companion work** (§5) — this ADR
  does not close that gap, only the prediction-side counting/duration model
  that sits downstream of it.
- **Docs propagated**: `docs/thesis/methods.md` §2.4.3 and
  `docs/platform/reference/flidis-predictor.md` §3–§6 updated to the
  corrected voice model; ADR 0037 carries an amendment banner pointing here.

## Alternatives considered

### Leave Set 2 voice at N=3 and only fix Set 3's duration band

Rejected. The Set 3 duration fix depends on the same segment grammar that
fixes Set 2 — deriving a structural per-segment duration model while leaving
the segment *count* at the old atom-level `N=3` would be internally
inconsistent (the duration model sums per-segment operator times over `D+4`
segments while the count model claims only 3 executions occurred). Both had
to move together.

### Re-derive voice's grain from the pattern spec now, rather than out-of-band in `predictionSets.ts`

Rejected for this change. That is the correct long-term fix (§5) but is a
larger, spec-level restructure of `voice.handsfree.ts` requiring its own
design work. Correcting the out-of-band formula in `predictionSets.ts` now
(as ADR 0037's existing touch/joystick formulas already are) closes the
grain-inconsistency bug immediately without waiting on the larger companion
feature, and is consistent with how touch and joystick's counts are already
computed structurally-but-out-of-band from `STUDY_VALUES`.

### Treat the corrected `R` ranges as final rather than interim

Rejected. No bench data on the actual speech-recognition pipeline's
wake/preview/confirm latencies exists yet. Presenting researcher-observed
ranges as final would misrepresent their provenance; flagging them as interim
with a named follow-up (bench characterization via execution-log timestamps,
§4) keeps the same falsifiable, honest-about-provenance stance ADR 0037 took
with the band it replaces.

## Related

- [ADR 0037](0037-prediction-sets-2-3-procedural-and-tonic.md) — defines Set 2
  and Set 3; amended by this ADR (banner added at the top of that file).
- [ADR 0027](0027-derived-channel-load.md) — derived channel-load; the
  structural atom grammar this correction's grain rule is read against.
- [ADR 0032](0032-voice-verification-read.md) — the current frozen Set 1
  voice score (1.6444444444444444) this ADR's Set 3 correction multiplies by
  the corrected `f`; Set 1 itself is unaffected.
- [docs/platform/reference/flidis-predictor.md](../platform/reference/flidis-predictor.md)
  — reference doc, updated with this ADR.
- `docs/superpowers/specs/2026-07-03-voice-grain-set2-set3-correction.md` —
  the design note this ADR ratifies.

## Amendment (2026-07-03): bench characterization run — interim R ranges retained

### 1. Bench conducted

A bench characterization run was executed on 2026-07-03: 4 sessions × 7
callouts, on the experiment machine/network (per §4's named follow-up). The
measured table, verbatim:

| Series | n | min | P5 | median | P95 | max |
| --- | --: | --: | --: | --: | --: | --: |
| R_wake | 37 | 0.129 | 0.136 | 0.261 | 12.537 | 16.786 |
| R_preview | 33 | 0.000 | 0.000 | 0.021 | 0.308 | 5.162 |
| R_confirm | 35 | 0.064 | 0.129 | 0.237 | 1.068 | 2.776 |

Utterance windows (by phase): standby `n=37` median `1.193`; active `n=33`
median `3.316`, max `5.200`; preview `n=35` median `1.207`. Combined
same-utterance cycles: **0**.

### 2. Decision: interim ranges RETAINED

The `R_wake`/`R_preview`/`R_confirm` ranges in the Decision §2 operator table
(interim, researcher-observed, per §4) are **retained as-is**; the bench
table above is **not** substituted into the operator table. Full rationale:

- **(a) Expert-operator bias.** The researcher running the bench has adapted
  their own speech strategy to the recognizer over repeated exposure — bench
  `R` is a **practiced-user lower bound**, not a naive-participant estimate.
  Substituting it would understate the latencies a first-time participant
  actually experiences.
- **(b) Provenance inversion.** The interim ranges were not an arbitrary
  guess — they came from the researcher **observing participant-condition
  operation**, which is the more ecologically representative source than a
  solo bench run on the experiment machine/network. Replacing a
  participant-grounded estimate with a practiced-operator bench figure would
  invert, not improve, provenance quality.
- **(c) Transparency.** Adopting the bench floor would lower `E_voice.low`
  toward `~0.19`, thinning the Set 3 robustness margin against joystick's
  `0.182` (§2's ranking-robustness check) substantially. The expert-operator
  bias rationale (a) is documented here, at the decision point, precisely so
  this retention cannot be read as claim-protection — the bias argument
  stands on its own regardless of which way it would move the margin.

The bench run is archived as the documented **expert-operator lower bound**;
it does not replace the interim ranges.

### 3. Measurement nuances for any future re-freeze

- The `R_wake` tail (P95 `12.537 s`, max `16.786 s`) is **retry-contaminated**
  — it reflects wake-loss retry cycles (§4 below), not single-shot wake
  latency, and must be filtered before any re-freeze uses it as a latency
  figure.
- Chrome fires `speechend` **≈ at finalization**, so the perceived
  preview-render wait does not live in `R_preview` as measured here — it
  lives in the utterance-window measurement instead. A **component
  re-mapping** (reassigning which measured interval corresponds to which
  operator-table row) is required before any bench values are substituted
  into `VOICE_OPERATORS`.

### 4. Wake-loss glitch quantified

The one-shot recognizer's restart loop produced **163 recognizer restarts
across 4 sessions** (~41/session), median dead-window **0.169 s**, P95
**0.655 s** — **≈10.8 s of mic-deaf time per 180 s session (6%)**, and **27 of
135 heard utterances (20%) produced no result**.

A mid-study reliability fix has shipped: the **mic-state affordance** (Part 1
of the companion design) — the prompt dims and any pulse animation pauses
while the recognizer is dead, using luminance/motion only, no new
participant-facing text, and **zero change to recognition timing**. Because
this fix landed mid-study, a **dated comparability note** applies: sessions
collected before this fix carried the invisible-dead-mic penalty that
sessions collected after it will not, to some degree — this lost-wake penalty
is **instrument noise, not modality cost**, and should be treated as a
potential covariate for the analysis chapter.

The **continuous standby listener** (replacing the restart-loop architecture
outright) is **deferred to post-data-collection**, grouped with the
voice-pattern regrain named in §5.

### 5. Command/confirm timeout — no behavioural change

Per the corrected framing (the original draft of this note incorrectly
described this as a 5 s→10 s *raise*; that framing is retracted): the
production call site (`HandsFreeControls`) has passed `timeoutMs: 10000`
since Sprint 00, so the **effective timeout experienced by every participant
and by the bench was always 10 s**, not the hook's 5,000 ms default. The
bench's own measured max utterance window (5.200 s) had ~4.8 s of headroom
under that 10 s effective timeout; the bench's dropped/no-result utterances
(§4) are attributable to wake-loss and parse failures, **not** to timeout
truncation.

The hook's dead default is harmonized to
`DEFAULT_HANDSFREE_TIMEOUT_MS = 10_000`, matching the call site's existing
literal, so that no future consumer of the hook can silently inherit a
tighter timeout than the one actually studied. This is a dead-default
harmonization, not a behavioural change.

The standby listen duration itself (~8 s Chrome-internal no-speech timeout)
remains outside application control — it is not configurable via the Web
Speech API and is owned by the browser.

## Amendment (2026-08-11): correction of the data-existence claim

The Context section states: "No participant data existed yet at any point in
this correction — this is not a fit to pilot results, and no pilot or study
data was consulted in deriving it."

**The existence half of that sentence is false.** The study database shows
participant sessions collected before this ADR's acceptance date (2026-07-03):
FLIDIS001–004 first sessions on 2026-06-30, FLIDIS005–006 on 2026-07-01, and
FLIDIS007 on 2026-07-02 (verified by read-only query of `data/flidis.sqlite`
`sessions.created_at`, 2026-08-11).

**The consultation half stands, and is the claim that matters.** The corrected
statement of record is:

> At acceptance, sessions for FLIDIS001–007 existed in the study database. No
> collected participant data was consulted in deriving this correction, and no
> Set-2/3-versus-data analysis existed or had been run at that date — the
> Set 2/3 analysis pipeline post-dates this ADR. The correction was caught in
> design review, as the Context section says.

**Why this amendment exists.** The project's epistemic posture rests on dated
declarations (deriveAtomLoad freeze, ADR 0031/0032, ADRs 0037–0039). A
categorical existence claim refutable from the project's own database weakens
that chain; the precise version above is checkable and stronger. Anchor for
the chain: the load-bearing Set 1 rule was frozen by ADR 0032 on 2026-06-19 —
eleven days before the first participant session (FLIDIS001, 2026-06-30) —
and that freeze claim is fully supported by the session timeline. ADR 0037
carries a matching dated note.
