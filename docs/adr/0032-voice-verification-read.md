# ADR 0032 — Voice modality: the on-screen transcript verification read is scored as an input dimension

**Status:** Accepted — 2026-06-19.
**Amends:** [ADR 0027](0027-derived-channel-load.md) (adds derivation rule **P7**), [ADR 0030](0030-mrt-parameterisation-owned-cognition-reinstated.md) / [ADR 0031](0031-flidis-predictor-deknobbed-and-renamed.md) (re-freezes the voice `FLIDIS_CONFLICT` score).

## Context

The `voice.handsfree` flow shows the recognised value back to the operator as an
**on-screen transcript** — there is **no auditory / TTS readback** (correcting an
earlier assumption baked into the spec and the pattern docstring). Before saying
"confirm" or "reject", the operator must **foveate that transcript and read the
recognised value** to verify it. That read is a genuine, designed visual-focal
demand of the voice condition, not an artefact.

The derivation did not account for it. It routed the recognised-value display to
the **feedback** side as an ambient glance (rule **P3**) and gave voice **no input
perception dimension at all** (**P1** → null for voice, because voice has no
focal target-acquisition act the way touch/physical do). With the input-only
scoring rule (ADR 0030 §5; ADR 0031 §6) feedback dimensions are recorded but not
scored, so the model treated voice as **eyes-free** — an under-count of its true
visual-focal load. The voice operator's eyes are on the transcript to verify the
value; the scored demand vector did not say so.

## Decision

### 1. New load constant `PERCEPTION_VERBAL_VISUAL_FOCAL`

A perception-stage, **verbal**-coded, **visual** sensory, **focal** visual-processing
dimension: `(perception, verbal, visual, focal)`. It is the resource signature of
reading a value off the screen to verify it — perceptual (a read), verbally coded
(a value, not a spatial layout), foveal (the operator must point the fovea at the
transcript).

### 2. Rule P7 — `inputVisualVerification` (voice only)

A **voice** atom carrying a `value_entry`, `confirmation`, or `dismiss` role
acquires `PERCEPTION_VERBAL_VISUAL_FOCAL` as an **INPUT** dimension (rule **P7**,
`deriveAtomLoad.ts`). The operator must read the on-screen transcript to verify
the recognised value before committing or rejecting it; that verification read is
an input constraint on the scored side, not a response-paced feedback cue.

### 3. Voice-only rationale

P7 fires for **voice and no other modality**:

- **touch / physical already foveate their entry surface.** P1 gives them a
  focal acquisition dimension (`(perception, spatial, visual, focal)`) — the
  operator is already looking at the keypad / hat target to act on it. Their
  verification read lands on the same surface they are already foveating, so it is
  **subsumed by binary channel occupancy**: the visual-focal channel is already
  marked occupied; reading the value there adds no *new* channel.
- **voice had no acquisition focal demand.** Speech needs no foveal target to
  utter a value, so P1 produced nothing for voice. The transcript read is voice's
  **only — and genuine — visual-focal input**, so for voice it is a real addition
  to the demand vector rather than a re-count of an already-occupied channel.

### 4. Verbal code → weak (code-cross) collision with the regulator

`PERCEPTION_VERBAL_VISUAL_FOCAL` is **verbal**-coded (reading a value), whereas the
regulator's visual-focal perception is **spatial** (`(perception, spatial, visual,
focal)`). The pair therefore collides on stage (same: perception), sensory (same:
visual) and visual_processing (same: focal) but **crosses on code** (verbal vs
spatial). The code-cross coefficient (0.1) is FLIDIS's most separable axis, so the
read raises voice's score only slightly — which is exactly why **voice stays the
cheapest** of the three modalities even after gaining a visual-focal dimension.

### 5. Re-frozen scores (regulator `physical.joystick.regulator` × secondary)

Recomputed from the live predictor with P7 in the derivation:

| Pair (secondary × regulator) | `FLIDIS_CONFLICT` |
|---|--:|
| `physical.joystick.keypad` | **2.0875** |
| `touch.keypad` | **2.0** |
| `voice.handsfree` | **1.6444444444444444** (≈ 1.6444) |

Only **voice** moves (**1.6167 → 1.6444**); joystick and touch are unchanged — P7
fires for no other modality. The ordering **joystick > touch > voice** is preserved
and the robust partial order pre-registered in ADR 0028 — **{joystick, touch} >
voice** — is preserved. This is a **pre-data re-freeze**: no secondary-task
interference has been collected, so changing the frozen prediction does not
compromise pre-registration (the falsifiable anchor — the ordering — is unchanged).
These scores supersede the ADR 0031 voice value 1.6167.

## Framing

Voice is now correctly described as **"the condition with the least visual-focal
demand," not resource-free.** It still occupies visual-focal perception (the verbal
verification read, P7), cognition-verbal (holding the spoken value, P5), and the
proprioceptive **response** pole it shares with the stick (vocal articulation typed
as proprioceptive, P2). What makes it cheapest is not that it frees a channel, but
that the one visual-focal channel it occupies collides only weakly (code-cross)
with the regulator's *spatial* visual-focal perception.

## Gaze-prediction consequence

This voice variant is **hands-free but not eyes-free**: the gaze prediction is that
the operator's eyes will **dwell on the transcript** to verify the recognised value
before confirming. The corroborator is the **`Value preview` (transcript) fine AOI**
added in the 2026-06-19 gaze-AOI work; §6.4's corroborator table already cites
ADR 0032 for the voice read (the `perception-verbal-visual-focal` row →
**Value-preview (transcript) dwell**). Gaze remains confirmatory (§3.3): it verifies
the now-scored visual-focal demand rather than driving the inference.

## Out of scope (documented)

- **Touch / physical are not given an additional verbal-perception dimension.**
  Their transcript read is subsumed by the focal channel P1 already occupies
  (decision §3), so they gain no `(perception, verbal, …)` cell. This is a known
  asymmetry — voice's read is scored as a *new* channel while the manual modalities'
  read is folded into binary occupancy — to revisit in a channel-spanning study
  that distinguishes spatial-target from verbal-value reads on a shared surface.
- **The FEEDBACK-side model — RESOLVED 2026-06-19 (follow-up commit).** Originally
  deferred: the four `voice.handsfree` atoms carried `feedback: { channel: 'auditory' }`
  literals and P4 (`feedbackAuditory`) keyed auditory feedback off `modality === 'voice'`
  — the old TTS assumption. Now corrected: the atoms declare `feedback.channel: 'visual'`
  (the on-screen transcript), and P4 returns **null for voice**, so `voice.handsfree`
  carries **no auditory feedback** (its feedback is visual-focal — the transcript).
  Non-voice transactional atoms keep their ADR 0018 spatial-auditory cue — including
  `voice.ptt`'s push-to-talk *tap*, which is a touch atom. This is **unscored**, so the
  prediction (voice **1.6444**) is unchanged; it is a faithfulness correction only.

## Related

- [ADR 0027](0027-derived-channel-load.md) — derived channel-load (P1–P6); P7 extends the input-side derivation.
- [ADR 0030](0030-mrt-parameterisation-owned-cognition-reinstated.md) — owned `FLIDIS_CONFLICT` + cognition reinstated; the voice score re-frozen here builds on its model.
- [ADR 0031](0031-flidis-predictor-deknobbed-and-renamed.md) — de-knobbed predictor + the 1.6167 voice value this ADR re-freezes to 1.6444.
- [docs/platform/reference/flidis-predictor.md](../platform/reference/flidis-predictor.md) — reference doc, updated with this ADR.
- The 2026-06-19 gaze-AOI spec — adds the `Value preview` (transcript) fine AOI that corroborates the voice verification read.
- Wickens, C. D. (2002). *Multiple resources and performance prediction.* Theoretical Issues in Ergonomics Science 3(2), 159–177. *(the 4-D resource space — stage × code × sensory × visual focal/ambient — the verification read is located in.)*
