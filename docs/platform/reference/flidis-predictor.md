# FLIDIS predictor — reference

Scope: a-priori structural prediction of dual-task interference in FLIDIS.
Status: experimental research module (implemented and drift-guarded in v2.2; **paused** for the core v1.0 open-source / empirical IJHCI release track while retained for future Blue Sky / methods development). Theory-aligned, not an effect-size model. Predictions are ordinal and load-invariant; the experiment supplies the behavioural test.

---

## 0. Executive summary

FLIDIS converts designed task and interface structure into four a-priori, load-invariant prediction sets. The prediction sets do not estimate the magnitude of observed performance decrement. They define a fixed structural baseline against which observed gaze, interaction timing, RMSE, control response, and recovery behaviour can be tested.

The four sets are:

| Set | Name | Main question | Theoretical basis | Primary output |
| --- | --- | --- | --- | --- |
| **Set 1** | **Structural overlap** | How densely do the primary and secondary task demands overlap in multiple-resource space? | Wickens' Multiple Resource Theory (MRT) | Ordinal resource-overlap score |
| **Set 2** | **Procedural event count** | How many discrete operator-initiated events does the secondary task introduce into the ongoing control episode? | Salvucci & Taatgen's threaded cognition, with Pashler's bottleneck logic applied to selection/commitment moments | Ordinal count of procedural scheduling opportunities |
| **Set 3** | **Secondary-task exposure** | How long does the secondary task remain active and capable of constraining attention, response scheduling, verification, or recovery? | Threaded cognition, KLM/GOMS, and bottleneck-delay interpretation where relevant | Ordinal exposure-duration score or band |
| **Set 4** | **Visual attention allocation** | Where should visual attention be structurally expected to go during tracking and callout handling? | SEEV-style attention allocation | AOI rank table by state and modality |

Together, these sets form the **FLIDIS Layered Interference Account (LIA)**. The account separates four facets of dual-task interference that a single workload scalar cannot distinguish:

```text
Set 1: structural overlap      → how much resource overlap is structurally plausible
Set 2: procedural event count  → how often secondary-task events can interrupt/interleave
Set 3: secondary-task exposure → how long the secondary task remains active
Set 4: visual allocation       → where attention is expected to be allocated
```

The empirical study then asks whether those structural predictions are actually paid for in observed primary-task behaviour.

The central falsifiability rule is:

> **Predictions are derived from designed structure alone. Observed task load, gaze, RMSE, control behaviour, participant skill, recognition latency, or navigation inefficiency are not fed back into the prediction sets. They are analysed as empirical modulators or outcomes.**

This keeps the model falsifiable. A prediction fitted to the observed data can absorb the data. A rank order derived before observation can be contradicted by the data.

---

## 1. What the predictor is, and what it is not

### 1.1 What it is

The FLIDIS predictor is an a-priori structural model. It uses the designed properties of the primary and secondary tasks to produce fixed ordinal predictions.

It predicts **structural interference**, not observed performance cost.

A prediction set may say:

```text
joystick > touch > voice on structural overlap
```

or:

```text
voice > joystick > touch on secondary-task exposure
```

This means that, under the rules of the structural model, the modalities are ordered in that way on that specific interference facet. It does not mean that observed RMSE must follow the same order under every load, participant, or trial condition.

### 1.2 What it is not

The predictor is not:

- a direct workload magnitude model;
- a fitted regression model;
- a full ACT-R implementation;
- a literal reproduction of computational MRT;
- a claim that every counted interaction atom is a full Pashler-style central bottleneck;
- a claim that all elapsed secondary-task time is continuous human-channel occupation;
- a replacement for observed gaze, latency, RMSE, or frequency-domain control analysis.

The predictor provides the **structural prior**. The experiment supplies the **behavioural evidence**.

### 1.3 Prediction and observation must remain separate

The model works only if the following separation is preserved:

| Layer | Derived from | Must not use | Why |
| --- | --- | --- | --- |
| Prediction | Spec-language atoms, keypad geometry, callout values, fixed AOI tables, fixed KLM/SEEV assumptions | observed RMSE, observed gaze, observed navigation excess, observed recogniser latency, observed task-load effects | preserves falsifiability |
| Observation | experiment logs, eye tracking, primary control data, timing data, participant behaviour | post-hoc changes to prediction weights | tests whether the prediction survives contact with data |

The intended inference is:

```text
Designed structure → fixed prediction
Observed behaviour → empirical test of that prediction
Mismatch → evidence about which interference facet the operator actually paid for
```

A mismatch is not failure noise. It is theoretically informative.

---

## 2. Core terms

### 2.1 Primary task

The primary task is the continuous regulator / flight-control task. It is active across the trial timeline. It requires continuous monitoring, control input, error correction, and disturbance rejection.

The primary task is decomposable into at least:

- visual-focal monitoring of the PFD / attitude / tapes;
- spatial cognition and control strategy;
- proprioceptive/manual control response;
- continuous tracking against a disturbance signal;
- time-varying control behaviour that can be analysed through RMSE, control input, and frequency-domain response.

### 2.2 Secondary task

The secondary task is the intermittent callout interaction. There are three callouts per trial. Each callout requires the participant to select a target and enter or speak a value, then confirm.

Secondary-task response structure is decomposed into atoms such as:

```text
callout issued
secondary visual engagement onset  (inferred from gaze; not a direct motor response)
target selection                   (IAS / ALT / HDG)
digit entry                         (3 or 5 digits, depending on field)
confirmation
callout cleared / completed / timed out
```

For analysis, the first objective motor response is the first target-selection tap / joystick select / voice command segment. Gaze-derived engagement is an attentional marker, not a direct response-start marker.

### 2.3 Atom

An atom is the smallest designed interaction unit that can be counted, timed, and annotated with structural resource demands.

Examples:

- target-select tap;
- digit tap;
- hat move;
- hat select;
- wake word;
- target word;
- spoken digit;
- confirmation;
- transcript verification read;
- panel dwell episode.

Atoms are not all equivalent in cognitive status. Some are selection or commitment events; others are lower-level execution events. This distinction matters most for Set 2.

### 2.4 Structural prediction

A structural prediction is produced from design information before observing performance.

Examples:

- touch has fewer discrete operator-initiated events than joystick;
- voice has lower structural overlap with the regulator than touch or joystick;
- voice has longer secondary-task exposure because of speech segmentation, recogniser response, preview, and confirmation;
- manual conditions require more control-panel attention during callout handling than voice.

### 2.5 Observed outcome

An observed outcome is a measured behavioural consequence.

Examples:

- RMSE delta during a callout window;
- peak error during digit entry;
- frequency-domain disturbance rejection during callout handling;
- gaze dwell on the panel;
- PFD-to-panel transition rate;
- callout-to-first-action latency;
- visual engagement to first tap latency;
- confirmation latency;
- post-confirmation recovery time.

The predictor should not be revised using these outcomes unless the revision is explicitly treated as a new model version and re-frozen before a new test.

---

## 3. Shared foundation: from atoms to demand vectors

Set 1 starts from a resource demand vector. Set 3 reuses Set 1 and combines it with predicted exposure duration. Set 2 derives from operator-initiated event count and modality-specific interaction structure. Set 4 derives from fixed AOI/state tables.

The Set 1 derivation chain is:

```text
atom structural fields
    modality, role, mechanism, encoding, feedback.channel
        │
        ▼
deriveAtomChannelLoad()
        │
        ▼
atom channel_load
    input: WickensDimension[]
    feedback: WickensDimension[]
        │
        ▼
pattern channel_load_summary.input
    deduplicated union of atom input dimensions
        │
        ▼
demand vector
    input to Set 1 structural-overlap scoring
```

A `WickensDimension` is represented as a point in a Wickens-inspired multiple-resource space:

| Axis | Poles | Meaning |
| --- | --- | --- |
| `stage` | perception / cognition / response | processing stage |
| `code` | spatial / verbal | representational code |
| `sensory` | visual / auditory / tactile / proprioceptive / n/a | perceptual or response modality |
| `visual_processing` | focal / ambient / n/a | sub-channel of vision, applicable only to visual dimensions |

The predictor uses input dimensions only. Feedback dimensions are stored and available for later analysis, but not included in Set 1 scoring. This is a deliberate commitment: feedback is treated as response-paced confirmation rather than a continuous primary-task constraint.

---

# Set 1 — Structural overlap

## 4. Set 1 purpose

**Set 1 asks:**

> How densely do the primary and secondary task demands overlap in multiple-resource space?

Set 1 is the MRT-inspired layer. It estimates structural resource overlap between the continuous regulator task and each secondary-task modality.

Better name:

```text
Set 1 — structural overlap
```

Avoid:

```text
Set 1 — intensity
```

The word `intensity` can sound like an observed magnitude or a direct prediction of RMSE decrement. Set 1 does not estimate decrement magnitude. It estimates resource-overlap density.

## 4.1 Theoretical grounding: MRT

Multiple Resource Theory argues that interference is more likely when two tasks draw on the same or similar resource dimensions. Tasks that are separated by modality, processing stage, code, or response channel should interfere less than tasks that share those dimensions.

Set 1 keeps the core MRT commitment:

```text
same-resource pairings produce higher structural conflict than cross-resource pairings
```

It does not claim to reproduce any published Wickens coefficient table. The conflict matrix is FLIDIS-owned and should be cited as a defensible ordinal parameterisation of MRT commitments, not as canonical cMRT.

## 4.2 Definition

```text
predictStructuralOverlap(P, S)
    = mean over all pairs (a ∈ inputDims(P), b ∈ inputDims(S))
      of pairwiseConflict(a, b)

pairwiseConflict(a, b)
    = axisTerm(stage) + axisTerm(code)
    + axisTerm(sensory) + axisTerm(visual_processing)
```

Where `P` is the primary regulator task and `S` is the secondary modality.

## 4.3 Axis terms

| Axis | Same pole | Cross pole | Commitment |
| --- | ---: | ---: | --- |
| `stage` | 0.7 | 0.2 | same processing stage conflicts more than different stage |
| `code` | 0.7 | 0.1 | spatial and verbal codes are strongly separable |
| `sensory` | 0.9 | 0.5 | same sensory/response modality conflicts most strongly; cross-modal still has non-zero cost |
| `visual_processing` | 0.7 | 0.2 | focal and ambient visual subchannels are partly separable |

Inapplicable axes are averaged rather than treated as same-pole agreement:

```text
sensory for cognition → (0.9 + 0.5) / 2 = 0.7
visual_processing for n/a → (0.7 + 0.2) / 2 = 0.45
```

This prevents the model from treating two non-visual dimensions as if they share a real visual sub-channel.

## 4.4 Demand vectors

The measurement set uses the following deduplicated input demand vectors.

| Task | Input demand dimensions |
| --- | --- |
| Regulator / primary | `(response, spatial, proprioceptive, n/a)`; `(perception, spatial, visual, focal)`; `(cognition, spatial, n/a, n/a)` |
| Physical joystick keypad | regulator-like manual/proprioceptive and visual-focal components; spatial cognition from navigation; verbal/auditory cognition from numeric value handling |
| Touch keypad | tactile/spatial response; visual-focal perception; verbal cognition from numeric value handling |
| Voice handsfree | verbal/proprioceptive response; verbal cognition from spoken numeric value handling; visual-focal verbal perception from transcript verification |

If the implementation stores a sensory convention on cognition dimensions, the scoring function should still treat cognition as amodal for the sensory axis.

### 4.4.1 Worked derivation — voice (= 14.8 / 9 = 1.6444)

Regulator dims R1–R3 × voice dims V1–V3, nine pairs, each summing four axis terms (cognition → sensory 0.7; any `n/a` → vp 0.45):

| pair | stage | code | sensory | vp | Σ |
| --- | --: | --: | --: | --: | --: |
| R1 `resp,sp,prop,n/a` × V1 `resp,vb,prop,n/a` | 0.7 | 0.1 | 0.9 | 0.45 | **2.15** |
| R1 × V2 `cog,vb,aud,n/a` | 0.2 | 0.1 | 0.7 | 0.45 | **1.45** |
| R1 × V3 `perc,vb,vis,focal` | 0.2 | 0.1 | 0.5 | 0.45 | **1.25** |
| R2 `perc,sp,vis,focal` × V1 | 0.2 | 0.1 | 0.5 | 0.45 | **1.25** |
| R2 × V2 | 0.2 | 0.1 | 0.7 | 0.45 | **1.45** |
| R2 × V3 | 0.7 | 0.1 | 0.9 | 0.7 | **2.40** |
| R3 `cog,sp,vis,n/a` × V1 | 0.2 | 0.1 | 0.7 | 0.45 | **1.45** |
| R3 × V2 | 0.7 | 0.1 | 0.7 | 0.45 | **1.95** |
| R3 × V3 | 0.2 | 0.1 | 0.7 | 0.45 | **1.45** |

Σ = 14.8 over 9 pairs → **14.8 / 9 = 1.6444**. The single high term (R2 × V3 = 2.40) is the only same-modality visual-focal collision — the transcript read against the regulator's display read — but it is *verbal* vs *spatial* code, so it never reaches the 3.0 ceiling.

## 4.5 Frozen Set 1 ranking

| Secondary modality | Set 1 structural-overlap score | Ranking |
| --- | ---: | --- |
| `physical.joystick.keypad` | 2.0875 | 1 |
| `touch.keypad` | 2.0000 | 2 |
| `voice.handsfree` | 1.6444 | 3 |

Set 1 ranking:

```text
joystick > touch > voice
```

The stable primary claim should be:

```text
manual/touch-like and joystick-like modalities show greater structural overlap with the regulator than voice
```

The finer claim:

```text
joystick > touch
```

should remain labelled as construction-dependent or exploratory unless it is robust under alternative defensible parameterisations.

## 4.5a Input-only vs input+feedback (testing the input-only commitment)

Set 1 scores **input dimensions only** — the secondary's response-paced feedback channel is recorded but not scored (§3, §12). A second frozen variant adds each secondary's feedback demand vector (input ∪ feedback), so the analysis can test whether counting feedback tracks observed cost better, rather than assuming the input-only commitment. `predictInterferenceWithFeedback` computes it; both are golden-pinned (`predictor_table.json`, fixture-guarded).

| Secondary modality | Set 1 input-only | rank | Set 1 input+feedback | rank |
| --- | ---: | ---: | ---: | ---: |
| `physical.joystick.keypad` | 2.0875 | 1 | 2.0944 | 1 |
| `touch.keypad` | 2.0000 | 2 | 2.0433 | 2 |
| `voice.handsfree` | 1.6444 | 3 | 1.8300 | 3 |

All three secondaries share one feedback vector — the confirmation flash + tone: `(perception, spatial, visual, ambient)` and `(perception, spatial, auditory, n/a)`. The regulator's feedback (`perception, spatial, visual, focal`) is already in its input, so only the secondary side moves.

The **rank is unchanged** (joystick > touch > voice). The **gap compresses**: voice rises most (1.6444 → 1.8300) because the confirmation feedback is spatial/visual and collides with the tracker's spatial-visual demand, whereas voice's *input* is mostly verbal. So input-only predicts a sharp voice-vs-manual separation; input+feedback predicts a compressed one. Which the operator actually pays is a fit-quality (Pearson r) comparison in the cohort report §6.4 — the empirical test of the input-only commitment, not an a-priori choice.

## 4.6 What Set 1 supports

Set 1 supports claims such as:

- voice is structurally less overlapping with the continuous regulator task than touch or joystick;
- joystick and touch are closer to the primary task's visual-spatial-manual control demands;
- Set 1 alone cannot distinguish short intense conflicts from long mild conflicts;
- Set 1 should be tested against primary-control cost, but not treated as a direct cost magnitude.

## 4.7 What Set 1 does not support

Set 1 does not support claims such as:

- joystick must always produce the largest observed RMSE;
- voice must always be safest;
- the numerical difference between 2.0875 and 2.0000 is an effect-size prediction;
- primary task load should be built into the Set 1 score;
- Set 1 is equivalent to full computational MRT.

## 4.8 Set 1 empirical tests

Set 1 is tested by comparing its ordinal structural-overlap prediction against observed outcomes such as:

- RMSE delta during callout windows;
- primary-control error during secondary-task engagement;
- control-input disturbance during manual interaction;
- frequency-domain disturbance rejection during secondary-task windows;
- observed load × modality crossings.

A clean Set 1-aligned hypothesis is:

```text
If structural overlap is the dominant paid-for interference facet, then manual modalities, especially joystick, should show greater primary-control cost during callout handling than voice.
```

A clean falsification/crossing would be:

```text
If voice produces greater integrated primary-control cost despite lower structural overlap, then Set 1 is not the dominant paid-for facet under that condition; Set 3 exposure or other factors may better explain the observed cost.
```

---

# Set 2 — Procedural event count

## 5. Set 2 purpose

**Set 2 asks:**

> How many discrete operator-initiated events does the secondary task introduce while the primary-control thread is ongoing?

Better name:

```text
Set 2 — procedural event count
```

Avoid relying only on:

```text
procedural bottleneck count
```

because not every low-level tap, spoken digit, or hat press is necessarily a full Pashler-style central bottleneck. Some are lower-level execution events. However, each event is still a potential scheduling opportunity where the secondary task may interleave with, interrupt, or compete against the continuous primary-control task.

## 5.1 Theoretical grounding: Salvucci and threaded cognition

Threaded cognition represents multitasking as multiple active cognitive threads that share limited resources. A continuous primary-control thread may remain active while a secondary-interaction thread becomes active after a callout. The two threads are not freely parallel. They must schedule access to procedural, visual, manual, vocal, and memory resources.

Set 2 operationalises one part of that idea:

```text
more discrete secondary-task events → more opportunities for the secondary thread to request procedural scheduling → more chances for interleaving or interruption of continuous control
```

This makes Set 2 primarily a **threaded-cognition-inspired count layer**.

## 5.2 Theoretical grounding: Pashler

Pashler's procedural / central bottleneck account is relevant, but should be applied carefully.

Pashler is strongest for moments involving central selection, rule application, or response commitment. In FLIDIS, examples include:

- deciding to leave the primary display and engage the secondary task;
- selecting the target field: IAS / ALT / HDG;
- mapping the callout to the required entry target;
- initiating the first response after a callout;
- checking whether the entry is correct;
- confirming the value.

Pashler is weaker if applied indiscriminately to every low-level repeated action. For example, each digit tap is an operator-initiated event, but once the value is known and the keypad is in use, a digit tap may be closer to execution than central response selection.

Therefore Set 2 should be described as:

```text
an event-count proxy for procedural scheduling opportunities, grounded mainly in threaded cognition, with Pashler's bottleneck logic most relevant to selection, verification, and commitment events
```

This wording is precise and defensible.

## 5.3 Definition

```text
predictProceduralEventCount(secondaryId)
    = mean over the modality's study callout values
      of executionCount(secondaryId, digits)
```

`executionCount` counts discrete operator-initiated events. It does not count passive perceptual reads.

The count is structural and a-priori. It uses the designed protocol, callout values, and modality-specific interaction grammar. It does not use observed participant timing or observed errors.

## 5.4 Counting rules

### 5.4.1 Touch keypad

```text
N_touch = digits + 2
```

Where:

```text
target select = 1
one tap per digit = D
confirm = 1
```

So:

```text
N_touch = D + 2
```

Touch is position-independent because every key is directly tappable.

### 5.4.2 Voice handsfree

```text
N_voice = D + 4
```

Where:

```text
wake word = 1
SET = 1
target word = 1
spoken digits = D
confirm = 1
```

So:

```text
N_voice = D + 4
```

The key commitment is grain consistency. Voice should be counted at the same operator-act grain as touch and joystick. If touch counts each digit tap, voice should count each spoken digit segment when the protocol enforces segmented speech.

### 5.4.3 Physical joystick keypad

```text
N_joystick
    = activate
    + Σ over digits [hatSteps(previous → digit) + select]
    + hatSteps(last digit → ENT)
    + confirm
```

More explicitly:

```text
N_joystick = 1 + Σ_digits[hatSteps(prev→d) + 1] + hatSteps(last→ENT) + 1
```

The joystick count includes navigation because the hat moves the focus one key at a time. It uses the shortest-path ideal, not observed participant path length.

Observed excess navigation is an empirical finding:

```text
navigation_excess = observed_joystick_events - predicted_ideal_joystick_events
navigation_efficiency_ratio = observed_joystick_events / predicted_ideal_joystick_events
```

The ideal is conservative because actual navigation can exceed but not improve on the shortest path.

### 5.4.4 Keypad geometry (`keypadLayout.ts`)

`hatSteps` = Manhattan distance on the logical keypad grid, because the interface (`useJoystickKeypadNavigation` / `spatialNavigation.ts`) moves focus **one cell per hat press**, 4-way, no-wrap, edge-blocked:

```text
        col0   col1   col2
row0     1      2      3
row1     4      5      6
row2     7      8      9
row3    +/-     0     CLR
row4    [====  ENT  ====]      ← col-span-3, full width
```

- **Start cursor** = digit `1` (top-left); mode-select traversal is folded into the single `activate`.
- **ENT** spans all three columns, so it is reachable in one "down" press from any key in the row above: distance is `|ENT_ROW − fromRow|`, column-independent. Plain Manhattan would over-count from the outer columns.

### 5.4.5 Worked derivation — joystick, callout ALT 16850 → `[1,6,8,5,0]`

Start cursor `1`. Each digit: `hatSteps(prev→digit) + 1 select`; then `hatSteps(last→ENT) + 1 confirm`.

| action | move | hatSteps | running N |
| --- | --- | --: | --: |
| activate | — | — | 1 |
| enter 1 | 1→1 | 0 | 1 + (0+1) = 2 |
| enter 6 | 1{0,0}→6{1,2} | 3 | + (3+1) = 6 |
| enter 8 | 6{1,2}→8{2,1} | 2 | + (2+1) = 9 |
| enter 5 | 8{2,1}→5{1,1} | 1 | + (1+1) = 11 |
| enter 0 | 5{1,1}→0{3,1} | 2 | + (2+1) = 14 |
| confirm | 0{3,1}→ENT | 1 | + (1+1) = **16** |

Contrast: touch enters the same value in `5 + 2 = 7`; voice in `5 + 4 = 9`.

## 5.5 Frozen Set 2 ranking

| Secondary modality | Mean predicted procedural event count | Ranking |
| --- | ---: | --- |
| `physical.joystick.keypad` | 12.6667 | 1 |
| `voice.handsfree` | 7.6667 | 2 |
| `touch.keypad` | 5.6667 | 3 |

Set 2 ranking:

```text
joystick > voice > touch
```

This is the **bursty interference** ranking. Joystick creates many short procedural events. Voice creates fewer events than joystick but more than touch under the corrected per-segment grain. Touch creates the fewest events.

## 5.6 What Set 2 supports

Set 2 supports claims such as:

- joystick should produce the highest number of discrete secondary-task events;
- touch should produce the fewest procedural event opportunities;
- voice is not event-free; segmented voice input creates multiple procedural/vocal events;
- the expected interference shape for joystick is bursty, repeated, and step-locked;
- the expected interference shape for touch is shorter and more direct;
- the expected interference shape for voice is less event-dense than joystick but not necessarily lower in duration.

## 5.7 What Set 2 does not support

Set 2 does not claim:

- every counted event is a full central bottleneck;
- count alone predicts total RMSE cost;
- a modality with more events must have longer exposure;
- observed timing should be derived from the count alone;
- actual joystick navigation errors should be fed into the a-priori prediction.

## 5.8 Distinguishing Set 2 from Set 3

Set 2 is about **frequency of procedural events**.

Set 3 is about **elapsed exposure duration**.

They can cross.

For example:

```text
joystick may have many short events  → high Set 2, moderate Set 3
voice may have fewer events but long recogniser/verification exposure → moderate Set 2, high Set 3
```

This inversion is not a weakness. It is the central mechanism-disambiguation feature of LIA.

## 5.9 Set 2 empirical tests

Set 2 should be tested with variables that reflect event frequency, burstiness, and local pre-emption rather than only total trial RMSE.

Useful observed variables include:

- observed number of secondary-task events;
- observed count excess over predicted ideal;
- event density per second;
- time between events;
- RMSE delta in short windows around each event;
- control-input disruption around target selection, digit entry, and confirmation;
- gaze transition rate between primary display and panel;
- joystick navigation excess;
- first-action latency when the primary task is unstable;
- event-locked primary-control perturbations.

A clean Set 2-aligned hypothesis is:

```text
If procedural event frequency is the dominant paid-for interference facet, joystick should produce more repeated, event-locked primary-control perturbations than voice or touch, even if voice has a longer total interaction duration.
```

A clean crossing would be:

```text
If voice produces greater integrated RMSE but joystick produces more event-locked RMSE spikes, then Set 2 and Set 3 are explaining different parts of the mechanism rather than contradicting each other.
```

---

# Set 3 — Secondary-task exposure

## 6. Set 3 purpose

**Set 3 asks:**

> How long does the secondary task remain active and capable of constraining attention, verification, response scheduling, or primary-task recovery?

Better name:

```text
Set 3 — secondary-task exposure
```

Avoid relying only on:

```text
tonic occupancy
```

unless the document explicitly defines tonic occupancy as elapsed secondary-task exposure, not continuous occupation of one human resource.

This correction matters. A long voice interaction may include system-response waits. During those waits, the participant may partly return to the primary task. Therefore Set 3 should not claim that the operator is continuously blocked for the entire elapsed duration.

Set 3 estimates the active secondary-task episode window. The empirical analysis determines whether that exposure becomes sustained primary-control cost.

## 6.1 Theoretical grounding: threaded cognition

Threaded cognition supports Set 3 because a secondary thread can remain active across time while the primary-control thread continues. Even when the participant is not pressing a key or speaking, the secondary thread may remain unfinished and may continue to impose monitoring, verification, memory, or scheduling demands.

Examples:

- waiting for voice recogniser acknowledgement;
- waiting for transcript preview;
- holding the intended value in memory;
- checking whether the recognised value matches the callout;
- deciding whether to confirm or correct;
- returning to the primary task after confirmation.

Thus, Set 3 measures the **temporal footprint** of the secondary-task thread.

## 6.2 Theoretical grounding: Pashler

Pashler contributes to Set 3 in a narrower way.

The elapsed secondary-task window can contain bottleneck-related delays, especially around:

- callout-to-first-action latency;
- visual engagement to first tap latency;
- target selection;
- response commitment;
- verification before confirmation.

However, Pashler does not imply that every millisecond of the secondary-task episode is central bottleneck occupation. A participant may defer, resume, or interleave.

Therefore, Pashler is best used to interpret **delays inside the exposure window**, not to label the whole exposure window as bottleneck time.

## 6.3 Definition

Set 3 combines Set 1 structural overlap with predicted exposure duration.

```text
predictSecondaryTaskExposure(primaryId, secondaryId):
    overlapScore = predictStructuralOverlap(primaryId, secondaryId)
    exposureFraction = predictedDuration(secondaryId) × CALLOUTS / SESSION_S
    exposureScore = overlapScore × exposureFraction
```

For three callouts over a 180 s session:

```text
exposureFraction = duration / 60
```

This makes Set 3 an exposure-weighted structural score:

```text
Set 3 = structural overlap × predicted active secondary-task duration fraction
```

The score is still ordinal and structural. It is not a fitted performance decrement.

## 6.4 Manual modality duration

For touch and joystick, duration is estimated using a KLM-style operator floor:

```text
manualDuration = N × K + 2M
```

Where:

```text
N = Set 2 predicted procedural event count for the value
K = keystroke/tap/select/hat-press operator time
M = mental operator time
2M = decide before entry + verify before confirmation
```

This gives a single-task structural floor, not an observed dual-task duration.

Any observed inflation is a finding:

```text
manual_duration_inflation = observed_duration / predicted_manual_duration
```

## 6.5 Voice modality duration

Voice duration is estimated as a structural KLM+R composition:

```text
voiceDuration(D)
    = speech segments
    + enforced inter-segment gaps
    + recogniser/system response waits
    + mental decide/verify operators
```

One useful form is:

```text
voiceDuration(D)
    = ΣS + (D + 1)G + R_wake + R_preview + R_confirm + 2M
```

Where:

- `ΣS` is speech duration across wake word, SET, target word, spoken digits, and confirm;
- `G` is the enforced gap between spoken segments;
- `R_wake` is wake acknowledgement latency;
- `R_preview` is transcript preview latency;
- `R_confirm` is confirmation acknowledgement latency;
- `M` is the mental operator for deciding and verifying.

The recogniser response ranges should be labelled as interim until bench-characterised from execution logs. This is not a conceptual flaw if the provenance is clear.

## 6.6 Frozen Set 3 ranking

| Secondary modality | Duration basis | Set 3 exposure score | Ranking |
| --- | --- | ---: | --- |
| `voice.handsfree` | structural KLM+R band | 0.254889–0.448568 | 1 |
| `physical.joystick.keypad` | KLM floor | 0.1821 | 2 |
| `touch.keypad` | KLM floor | 0.1278 | 3 |

Set 3 ranking:

```text
voice > joystick > touch
```

This is the **sustained-exposure** ranking. Voice can be structurally cheapest on Set 1 and still highest on Set 3 because low overlap does not imply short exposure.

## 6.7 What Set 3 supports

Set 3 supports claims such as:

- voice may dominate sustained exposure even if it has lower structural overlap;
- joystick may be more bursty than voice but shorter in total exposure;
- touch is structurally shortest and lowest exposure under the current interaction grammar;
- observed primary-control cost may depend on elapsed secondary-task exposure, not just event count;
- exposure and count are different mechanisms and should be analysed separately.

## 6.8 What Set 3 does not support

Set 3 does not claim:

- the participant is continuously blocked for the entire secondary episode;
- system-response waits are equivalent to manual or visual occupation;
- longer exposure must always produce larger RMSE;
- the KLM floor is the observed dual-task duration;
- voice recogniser latency has already been fully characterised if only researcher-observed ranges are available.

## 6.9 Set 3 empirical tests

Set 3 should be tested with variables that reflect elapsed exposure, integrated cost, and recovery.

Useful observed variables include:

- callout-to-confirmation duration;
- visual-engagement-to-confirmation duration;
- first-action-to-confirmation duration;
- total active secondary-task episode duration;
- observed duration inflation over structural prediction;
- RMSE area under curve during exposure;
- mean RMSE delta during exposure;
- peak RMSE during exposure;
- post-confirmation recovery slope;
- time to return to pre-callout RMSE baseline;
- gaze return latency to primary display;
- proportion of exposure time spent on primary AOI versus panel AOI.

A clean Set 3-aligned hypothesis is:

```text
If secondary-task exposure is the dominant paid-for interference facet, voice may produce greater integrated primary-control cost than touch or joystick despite lower Set 1 structural overlap and lower Set 2 event count than joystick.
```

A clean crossing would be:

```text
If voice has long exposure but low RMSE cost because participants return gaze/control to the primary task during recogniser waits, then Set 3 exposure is not being paid as continuous primary-task cost. That would reveal successful interleaving rather than invalidate the structural exposure estimate.
```

---

# Set 4 — Visual attention allocation

## 7. Set 4 purpose

**Set 4 asks:**

> Where should visual attention be structurally expected to go during tracking-only and callout-handling states?

Set 4 is the attention-allocation layer. It is a structural prior over AOIs, not an observed gaze model.

Better name:

```text
Set 4 — visual attention allocation
```

## 7.1 Theoretical grounding: SEEV

SEEV models visual attention allocation using four components:

```text
Salience
Effort
Expectancy
Value
```

The FLIDIS Set 4 implementation uses an ordinal EV reduction:

```text
P(attend region) ∝ Expectancy × Value
```

Salience is dropped because the trained scan pattern is treated as top-down and the callout chime is auditory rather than a visual capture claim. Effort is not predicted structurally; it is measured empirically through variables such as PFD-to-panel transition rate.

This is acceptable if stated clearly:

```text
Set 4 is a structural attention-allocation prior, not a full SEEV implementation.
```

## 7.2 States

Set 4 distinguishes at least two task states:

| State | Definition | Prediction type |
| --- | --- | --- |
| tracking-only | no active callout | identical across modalities by construction |
| callout-handling | callout issued through commit/timeout/clear | modality-specific AOI ranking |

The tracking-only state provides a built-in null:

```text
If gaze allocation differs by modality during tracking-only periods before any callout is active, that difference is not explained by the designed secondary-task modality.
```

## 7.3 AOIs

The coarse workable AOIs are:

- `Attitude`;
- `Tapes`;
- `Callout banner`;
- `Control panel`.

For voice, the control panel includes transcript / recognition preview / target confirmation surfaces.

## 7.4 Frozen Set 4 tables

### 7.4.1 Tracking-only state

| Region | Expectancy | Value | EV |
| --- | ---: | ---: | ---: |
| Attitude | 3 | 3 | 9 |
| Tapes | 1 | 1 | 1 |
| Callout banner | 0 | — | 0 |
| Control panel | 0 | — | 0 |

Tracking-only ranking:

```text
Attitude > Tapes > Callout banner ≈ Control panel
```

This ranking is identical across modalities by design.

### 7.4.2 Manual callout state: touch and joystick

| Region | Expectancy | Value | EV |
| --- | ---: | ---: | ---: |
| Attitude | 3 | 3 | 9 |
| Control panel | 3 | 2 | 6 |
| Callout banner | 2 | 2 | 4 |
| Tapes | 1 | 1 | 1 |

Manual callout ranking:

```text
Attitude > Control panel > Callout banner > Tapes
```

Touch and joystick share this table at the coarse EV level. Any predicted dwell difference between them must be marked as a cross-layer claim imported from Set 2 or from joystick navigation structure, not as a pure Set 4 EV-table prediction.

### 7.4.3 Voice callout state

| Region | Expectancy | Value | EV |
| --- | ---: | ---: | ---: |
| Attitude | 3 | 3 | 9 |
| Callout banner | 2 | 2 | 4 |
| Control panel / transcript | 2 | 2 | 4 |
| Tapes | 1 | 1 | 1 |

Voice callout ranking:

```text
Attitude > Callout banner ≈ Control panel/transcript > Tapes
```

The banner/transcript tie should be preserved as a tie unless the model has a structural basis for ordering them.

## 7.5 Set 4 claims

### D1: Tracking-only null

```text
Tracking-only allocation should be identical across modalities:
Attitude > Tapes > banner ≈ panel.
```

Divergence here suggests factors other than the secondary modality manipulation.

### D2a: Manual panel engagement

```text
During callout handling, manual modalities should produce greater control-panel dwell than voice.
```

This follows from the manual callout table.

### D2b: Joystick vs touch panel dwell

```text
During callout handling, joystick may produce greater observed control-panel dwell than touch.
```

This is not a pure Set 4 EV-table prediction because touch and joystick share the same manual table. It is a cross-layer claim from Set 2: joystick navigation requires repeated foveal guidance, while direct touch does not.

### D3: Attitude dwell protection under voice

```text
During callout handling, voice may preserve more attitude dwell than manual modalities.
```

This should be framed as a cross-layer allocation claim, not as a pure EV-table claim, because the Attitude EV is 9 across modalities. The expected difference comes from lower manual/panel engagement in voice, not from the Attitude cell itself.

### D4: Voice transcript dwell must be non-zero

```text
Voice control-panel/transcript dwell should be greater than zero and time-locked to the command-preview-confirmation episode.
```

This tests the transcript verification read commitment.

### D5: Rank-order fit

```text
Observed percentage dwell time should correlate positively with EV ranks within state and modality.
```

Use Spearman rank correlation or an ordinal association metric.

## 7.6 What Set 4 supports

Set 4 supports claims such as:

- attention allocation should change between tracking-only and callout-handling states;
- manual callout handling should draw gaze to the control panel;
- voice should not be described as eyes-free if transcript verification is required;
- touch and joystick cannot be separated by the coarse EV table alone;
- transition effort and scan switching are observed findings, not Set 4 inputs.

## 7.7 What Set 4 does not support

Set 4 does not claim:

- observed gaze will perfectly follow EV ranks;
- salience and effort do not exist;
- visual attention is the only mechanism of interference;
- joystick vs touch dwell differences are pure Set 4 predictions;
- all primary-control cost must be mediated by gaze.

---

# 8. The four sets together

The four-set prediction table is:

| Modality | Set 1 structural overlap | Set 2 procedural event count | Set 3 secondary-task exposure | Set 4 allocation |
| --- | ---: | ---: | ---: | --- |
| `physical.joystick.keypad` | 2.0875 | 12.67 | 0.1821 | manual callout EV table |
| `voice.handsfree` | 1.6444 | 7.67 | 0.2549–0.4486 | voice callout EV table |
| `touch.keypad` | 2.0000 | 5.67 | 0.1278 | manual callout EV table |

The key ordinal rankings are:

```text
Set 1 structural overlap:       joystick > touch > voice
Set 2 procedural event count:   joystick > voice > touch
Set 3 secondary-task exposure:  voice > joystick > touch
Set 4 allocation:               state- and AOI-dependent
```

## 8.1 Why the inversion matters

The sharpest feature of LIA is that Set 2 and Set 3 predict different mechanisms on the same 180-second task clock.

```text
Set 2 says joystick is most event-dense.
Set 3 says voice is most exposure-heavy.
```

This means the experiment can distinguish:

```text
bursty interference     → repeated event-locked perturbations
sustained exposure      → longer integrated cost and slower recovery
structural overlap      → modality/resource overlap cost
visual allocation       → gaze-mediated cost and scan disruption
```

A single scalar workload score would hide these possibilities.

## 8.2 Combined interpretation patterns

### Pattern A: Set 1 dominant

Observed cost follows:

```text
joystick > touch > voice
```

Interpretation:

```text
structural resource overlap is the dominant paid-for facet
```

### Pattern B: Set 2 dominant

Observed data show:

- joystick has the most event-locked RMSE spikes;
- joystick has the highest control-input perturbation around interaction atoms;
- joystick produces the most gaze transitions;
- voice may still have longer total duration.

Interpretation:

```text
procedural event frequency / threaded interleaving is the dominant paid-for facet
```

### Pattern C: Set 3 dominant

Observed data show:

- voice has the greatest integrated RMSE cost during callout episodes;
- voice has slower post-confirmation recovery;
- voice has longer exposure even if event count is lower than joystick.

Interpretation:

```text
secondary-task exposure is the dominant paid-for facet
```

### Pattern D: Set 4 dominant

Observed data show:

- AOI dwell follows EV ranks;
- manual conditions reduce attitude dwell more than voice;
- panel dwell mediates RMSE cost;
- PFD-panel transition rate explains control disruption.

Interpretation:

```text
visual attention allocation is the dominant paid-for facet
```

### Pattern E: Crossed mechanism

Observed data show different outcomes for different metrics:

```text
joystick highest event-locked spikes
voice highest integrated exposure cost
touch lowest total cost
```

Interpretation:

```text
interference is multi-faceted; different modalities impose different shapes of cost
```

This is not a failed prediction. It is the reason the layered account exists.

---

# 9. Treatment of gaze-derived response onset

The experiment does not have a separate direct response-start identifier. It has:

```text
callout appears
first target-select tap / action
digit entries
confirmation
```

Eye tracking can identify when visual allocation begins increasing toward the secondary AOI. This can be useful, but it should not be labelled as direct response start.

Use:

```text
secondary visual engagement onset
```

or:

```text
attentional engagement onset
```

Do not use:

```text
response start
```

unless qualified as inferred.

Recommended event taxonomy:

| Event | Status | Meaning |
| --- | --- | --- |
| `callout_onset` | objective | secondary-task stimulus appears |
| `visual_engagement_onset` | inferred from gaze | first sustained allocation to secondary AOI after callout |
| `motor_response_onset` | objective | first target-select tap / joystick select / voice command segment |
| `entry_start` | objective | first digit / spoken segment / keypad navigation event |
| `entry_end` | objective | final digit / value entry completed |
| `confirmation` | objective | operator commits value |
| `callout_clear` | objective/system | callout episode ends |

This gives two useful pre-action intervals:

```text
callout_onset → visual_engagement_onset
    orienting / attention capture / visual allocation latency

visual_engagement_onset → motor_response_onset
    pre-motor selection / planning / response preparation latency
```

Run sensitivity checks for the gaze-derived event:

```text
Definition A: first secondary-AOI dwell ≥100 ms
Definition B: first secondary-AOI dwell ≥200 ms
Definition C: first secondary-AOI dwell ≥300 ms
Definition D: first 200 ms bin with secondary-AOI occupancy ≥50%
```

If results survive these definitions, the inferred engagement variable is robust. If not, report first motor response as the primary event and gaze engagement as exploratory.

---

# 10. Analysis-facing interpretation of each prediction set

| Set | Prediction type | Most relevant observed variables | What crossing means |
| --- | --- | --- | --- |
| Set 1 | Structural overlap | RMSE delta, frequency-domain control cost, control-input disruption by modality | resource overlap is not the paid-for facet under that condition |
| Set 2 | Procedural event frequency | event count, event density, event-locked RMSE, gaze transition rate, joystick navigation excess | count alone does not explain cost; duration or allocation may dominate |
| Set 3 | Exposure duration | callout-to-confirmation duration, integrated RMSE, recovery time, duration inflation | long exposure may be successfully interleaved or not costly |
| Set 4 | Attention allocation | AOI PDT, dwell, transition rate, return latency, rank correlation with EV | visual allocation prior does not explain observed scan strategy |

---

# 11. Implementation names → research-facing names

Code names are kept for compatibility; this table is the research-facing map. Where a canonical name and a re-export differ, both are shown.

| Set | Code name (canonical · re-export) | Research-facing label | Notes |
| --- | --- | --- | --- |
| 1 | `predictInterference` (`flidisPredictor.ts`) | `structural overlap` | clearer MRT framing than "intensity" |
| 2 | `predictProceduralCount` / `executionCount` (`predictionSets.ts`) | `procedural event count` | avoids overclaiming a full bottleneck |
| 3 | `tonicOccupancy` · re-exported `predictTonicOccupancy` | `secondary-task exposure` | avoids implying continuous channel occupation |
| 4 | `predictAttentionRanks` · re-exported `predictAttentionAllocation` | `visual attention allocation` | clear SEEV-facing label |

The code names stay frozen (they anchor the golden tests and `predictor_table.json`); the research-facing labels are what the paper, the reports, and this reference use.

---

# 12. Commitments and deviations

| Commitment | Meaning | Why it matters |
| --- | --- | --- |
| A-priori structural prediction | predictions are derived before observing outcomes | preserves falsifiability |
| Ordinal interpretation | rankings matter more than score magnitudes | theory supports order better than effect size |
| Load-invariant prediction | primary task load is not an input | load × modality is an empirical test, not a baked-in assumption |
| Input-only Set 1 scoring | feedback channels are recorded but not scored | avoids treating response-paced feedback as continuous primary-task conflict |
| Binary occupancy | dimensions are present/absent, not graded | avoids author-intuition knobs |
| FLIDIS-owned MRT matrix | coefficients are not canonical Wickens values | prevents false citation overclaim |
| Operator-act grain for Set 2 | count discrete operator-initiated acts | keeps voice/touch/joystick comparable |
| Pashler used selectively | bottleneck logic applies most strongly to selection/commitment | avoids treating every atom as central bottleneck |
| Exposure not continuous blockage | Set 3 is active episode duration | allows empirical test of interleaving during waits |
| KLM floors | manual durations are structural single-task floors | observed inflation remains a finding |
| Interim voice R ranges | recogniser waits need bench characterisation | provenance gap is explicit |
| SEEV EV reduction | Set 4 uses Expectancy × Value only | salience/effort are not silently assumed |
| Effort measured, not predicted | transition rate is observed | preserves separation between prior and behaviour |

---

# 13. Suggested citation language for the paper

Use wording like:

```text
The FLIDIS predictor does not attempt to reproduce any single canonical model verbatim. Instead, it extracts commitments from Multiple Resource Theory, procedural bottleneck theory, threaded cognition, KLM/GOMS, and SEEV into a structural, falsifiable prediction framework. Set 1 estimates MRT-inspired resource-overlap density. Set 2 estimates the number of discrete operator-initiated events through which the secondary-task thread may interleave with continuous control, with Pashler's bottleneck logic most relevant to target selection, response preparation, verification, and commitment. Set 3 estimates the elapsed secondary-task exposure window, allowing the analysis to test whether long-running secondary episodes produce sustained primary-control cost or are successfully interleaved. Set 4 provides a SEEV-inspired visual-attention allocation prior by task state and AOI. The predictions are fixed before observing performance, and the experiment tests whether observed gaze, latency, RMSE, and control-response behaviour preserve or cross the predicted rankings.
```

---

# 14. Minimum claims the predictor can safely make

The safe claims are:

1. FLIDIS produces a-priori structural predictions, not fitted performance predictions.
2. Set 1 predicts structural overlap in an MRT-inspired resource space.
3. Set 2 predicts how many discrete operator-initiated events the secondary task introduces.
4. Set 2 is best grounded in threaded cognition, with Pashler relevant to selection and commitment delays.
5. Set 3 predicts active secondary-task exposure, not continuous human-channel blockage.
6. Set 3 is grounded in threaded cognition and KLM/GOMS, with bottleneck delay analysed inside the exposure window.
7. Set 4 predicts visual allocation ranks, not observed dwell values.
8. The value of the framework is in comparing crossings between predicted structure and observed behaviour.

---

# 15. Final framing

The FLIDIS predictor should be described as a **structural decomposition model of dual-task interference**.

Its core claim is:

> Dual-task interference can be predicted more falsifiably by decomposing the secondary task into atomic interaction structure, deriving fixed structural predictions from that decomposition, and then testing those predictions against time-resolved primary-control and gaze behaviour.

Its strongest research contribution is not that it proves MRT, Pashler, Salvucci, ACT-R, or SEEV correct. Its contribution is that it makes their relevant commitments observable and falsifiable in the same experiment.

---

# 16. Citations

- Card, S. K., Moran, T. P., & Newell, A. (1980). The keystroke-level model for user performance time with interactive systems. *Communications of the ACM*, 23(7), 396–410. doi:10.1145/358886.358895 — `K`, `M`, and (voice duration, ADR 0038) `R`.
- Rice, A. D., & Lartigue, J. W. (2014). Touch-level model (TLM): Evolving KLM-GOMS for touchscreen and mobile devices. *ACM SE '14*. doi:10.1145/2638404.2638532 — touch-tap operator.
- Fitts, P. M. (1954). The information capacity of the human motor system in controlling the amplitude of movement. *Journal of Experimental Psychology*. doi:10.1037/h0055392 — pointing-time law.
- MacKenzie, I. S., & Buxton, W. (1992). Extending Fitts' law to two-dimensional tasks. *CHI '92*, 219–226. doi:10.1145/142750.142794 — 2-D targeting.
- Salvucci, D. D., & Taatgen, N. A. (2008). Threaded cognition: An integrated theory of concurrent multitasking. *Psychological Review*, 115(1), 101–130. doi:10.1037/0033-295X.115.1.101 — serial procedural bottleneck (Set 2 basis).
- He, J., et al. (2014). Texting while driving: Is speech-based text entry less risky than handheld text entry? *Accident Analysis & Prevention*, 72, 287–295. doi:10.1016/j.aap.2014.07.014 — speech-vs-manual entry time.
- El Iskandarani, M., Bolton, M., & Riggs, S. L. (2025). Multitasking tug-of-war: Exploring the impact of task modality, task load level, and task load type on dual-task interference in virtual reality. *Human Factors*. doi:10.1177/00187208251396766 — load × modality dual-task interference.
- Horrey, W. J., Wickens, C. D., & Consalus, K. P. (2006). Modeling drivers' visual attention allocation while interacting with in-vehicle technologies. *Journal of Experimental Psychology: Applied*, 12(2), 67–78. doi:10.1037/1076-898X.12.2.67 — canonical SEEV validation (Set 4), precedent for dropping Salience/Effort in an applied reduction.
- Steelman, K. S., McCarley, J. S., & Wickens, C. D. (2011). Modeling the control of attention in visual workspaces. *Human Factors*, 53(2), 142–153. doi:10.1177/0018720811404026 — SEEV-lineage attention model (Set 4).
- Helleberg, J. R., & Wickens, C. D. (2003). Effects of data-link modality and display redundancy on pilot performance: An attentional perspective. *The International Journal of Aviation Psychology*, 13(3), 189–210. doi:10.1207/S15327108IJAP1303_01 — aviation scanning under modality manipulation (Set 4).

# 17. File map

| File | Role |
| --- | --- |
| `src/app/utils/flidisPredictor.ts` | Set 1: `FLIDIS_CONFLICT`, `axisTerm`, `predictInterference` (input-only), `predictInterferenceWithFeedback` (input+feedback variant, §4.5a), `annotateLinks`; re-exports `predictProceduralCount` / `predictTonicOccupancy` / `predictAttentionAllocation` |
| `src/app/utils/predictionSets.ts` | Set 2 (`executionCount`, `predictProceduralCount`) + Set 3 (`klmDuration`, `voiceDuration`, `tonicOccupancy`) + Set 4 (`SEEV_EV`, `predictAttentionRanks`), `STUDY_VALUES`, KLM constants, `VOICE_OPERATORS` |
| `src/app/utils/keypadLayout.ts` | Logical keypad grid + `manhattanSteps` (Set 2 joystick geometry) |
| `src/app/spec/deriveAtomLoad.ts` | Frozen derivation rules P1–P7 |
| `src/app/spec/validate.ts` / `derive.ts` | `invalid_channel_load_summary` guard / dedup'd derived union (`deriveChannelLoadSummary`) |
| `src/app/components/pfd/PrimaryFlightDisplay.tsx` | Persistent Callout-banner AOI placeholder (Set 4 hardening, ADR 0039) |
| `docs/reports/predictor_table.json` | Golden Set 1–4 scores + demand vectors, incl. `feedbackDims` + `predictedInputFeedback` (§4.5a); TS + Python drift-guarded |
| `src/app/utils/flidisPredictor.{test,fixture,ordering}.test.ts` | Set 1 frozen scores + ordering guards; fixture drift-guards the Set 4 table seam |
| `src/app/utils/predictionSets.set2.test.ts` | Set 2 goldens (voice 23/3, touch 17/3, joystick 76/6) |
| `src/app/utils/predictionSets.set3.test.ts` | Set 3 goldens (touch ≈0.1278, joystick ≈0.1821, voice ≈0.254889–0.448568) |
| `src/app/utils/predictionSets.set4.test.ts` | Set 4 goldens (tracking table, callout tables, manual/voice contrast, tie order) |
| `src/app/utils/keypadLayout.test.ts` | Keypad-geometry unit tests (grid distances, ENT special case) |

