# Regulator primary task — design and disturbance logic

**Status:** Reference doc (updated for v2.2 as-built parameters: `low = 2 °/s`, `high = 4 °/s` RMS; time-weighted RMSE per ADR 0023).
**Scope:** Only `physical.joystick.regulator`. The other two primary tasks (`attitude-tracking`, `precision-acquisition`) live in the same pattern catalog but are out of scope for this document and for the MSc thesis study.

This document explains what the regulator task is, what its parameters mean, and how the sum-of-sines disturbance is constructed. It is written so the thesis Methods chapter can pull from it directly and so a future maintainer can change a parameter without re-deriving why the previous value was chosen.

The implementation lives in [src/app/sim/primaryControl.ts](../../../src/app/sim/primaryControl.ts) and the pattern spec in [src/app/spec/patterns/physical.joystick.regulator.ts](../../../src/app/spec/patterns/physical.joystick.regulator.ts). The relevant ADR is [ADR 0007 — Primary control task model](../../adr/0007-primary-control-task-model.md). Theoretical basis: McRuer & Krendel (1959), McRuer (1980).

---

## 1. What the task is

The participant flies a primary flight display (PFD) and is told to **hold zero pitch and zero roll** against a continuously-applied attitude disturbance. The stick is the only input. The disturbance is invisible — the participant only sees the resulting attitude excursion on the attitude indicator and corrects it.

This is the **compensatory tracking** paradigm in McRuer's terminology — the operator sees error, not the input causing the error, and closes the loop on the error signal alone.

### 1.1 Plant model

The plant is a **rate-controlled integrator** on each axis. Treating pitch and roll as decoupled:

```
dθ/dt = K · u_pitch(t) + d_pitch(t)
dφ/dt = K · u_roll(t)  + d_roll(t)
```

Where:
- `θ`, `φ` are pitch and roll attitudes (deg)
- `u_pitch`, `u_roll` are stick inputs (normalised to ±1)
- `K` is the stick-to-rate gain (deg/s per unit of stick), set by the modality's `plantGain` (default 1 for the regulator)
- `d_pitch(t)`, `d_roll(t)` are the sum-of-sines disturbance signals (deg/s) — see §3

The plant has **no damping and no restoring force**: in the absence of stick input, any non-zero disturbance accumulates the attitude away from zero without bound. That is intentional. McRuer's crossover model is cleanest on a pure-integrator plant because the operator's describing function is forced to act as a lead element (pure-gain behaviour) near crossover, and pilot remnant becomes the dominant non-modelled term. This makes between-modality differences in remnant — which is what the FLIDIS hypotheses are about — easier to detect.

### 1.2 What "regulation" means as a Wickens-MRT atom

In the spec language, this task is a single continuous `atom` of `role: 'regulation'`. Its Wickens channel-load profile is derived deterministically from atom structure via `deriveAtomChannelLoad()` (ADR 0027, ADR 0030):

- `input: [RESPONSE_SPATIAL_PROPRIOCEPTIVE, PERCEPTION_SPATIAL_VISUAL_FOCAL, COGNITION_SPATIAL_VISUAL_FOCAL]`
- `feedback: [PERCEPTION_SPATIAL_VISUAL_FOCAL]`

That is, the primary task loads the **focal-visual perception channel** and the **proprioceptive response channel** simultaneously and continuously. Any concurrent secondary task that draws from either of those two cells of the four-dimensional resource space will be predicted to interfere, by construction of the model.

---

## 2. Parameters

The configurable surface is defined in [src/app/sim/primaryControl.ts:5-12](../../../src/app/sim/primaryControl.ts) as `RegulatorPrimaryTask`. Five fields:

| Field | Default | Units | Meaning |
| --- | --- | --- | --- |
| `disturbancePreset` | `'low'` | enum | `'low'` → 7 sine components, 2.0 °/s RMS rate.<br>`'high'` → 10 sine components, 4.0 °/s RMS rate. |
| `disturbanceSeed` | `2026` | int (PRNG seed) | Seed for the random-phase generator. Same seed + same preset → byte-identical disturbance trajectory. |
| `disturbanceOnsetS` | `4` | seconds | Duration of the raised-cosine envelope that ramps the disturbance from 0 to full amplitude. |
| `targetPitch` | `0` | degrees | Pitch the participant is asked to hold. Usually `0` for regulator. |
| `targetRoll` | `0` | degrees | Roll the participant is asked to hold. Usually `0`. |

The two preset constants are defined at [src/app/sim/primaryControl.ts:154-162](../../../src/app/sim/primaryControl.ts) (doubled from the initial 1/2 °/s pilot values on 2026-06-06 to widen the difficulty axis):

```ts
const PRESET_RMS_DEG_PER_SEC: Record<DisturbancePreset, number> = { low: 2, high: 4 };
const PRESET_COMPONENT_COUNT: Record<DisturbancePreset, number> = { low: 7, high: 10 };
```

The pattern spec exposes `disturbance_preset` and `disturbance_onset_envelope_s` as the two scenario-author-facing levers ([src/app/spec/patterns/physical.joystick.regulator.ts:50-56](../../../src/app/spec/patterns/physical.joystick.regulator.ts)).

---

## 3. The sum-of-sines disturbance

### 3.1 Construction

For each axis (pitch, roll), the disturbance is:

```
d_axis(t) = E(t) · Σᵢ Aᵢ sin(2π fᵢ t + φᵢ)        i = 1…N
```

with:
- `N` = 7 or 10 (preset-dependent)
- `fᵢ` drawn from a fixed frequency grid (§3.2)
- `Aᵢ = A` constant across components (equal-amplitude design) — derived in §3.3
- `φᵢ` independent uniform random on [0, 2π) (§3.4)
- `E(t)` = raised-cosine onset envelope (§3.5)

The two axes are constructed with **independent random phases**, so pitch and roll disturbances are uncorrelated even though they share the frequency grid.

### 3.2 Frequency grid

```ts
const FREQUENCY_GRID_HZ = [
  0.017, 0.037, 0.061, 0.091, 0.137,
  0.211, 0.317, 0.463, 0.719, 1.103,
];
```

`low` uses the first 7; `high` uses all 10. Three properties of this grid matter:

1. **Non-harmonic**. No frequency is an integer multiple of another to within 1%. This means the composite signal does not have a short period — the closest repeat is on the order of thousands of seconds. The participant cannot anticipate the disturbance by learning a rhythm.
2. **Logarithmically spaced** across roughly two decades, 0.017–1.1 Hz. The lower bound is a 60 s period (slow drift on the scale of a session); the upper bound is just above 1 Hz, which is the upper limit of operator describing-function bandwidth in the manual-control literature.
3. **Identical across presets** for the first 7 frequencies. The `high` preset adds three faster components (0.317, 0.463, 0.719, 1.103) — note `high` uses 10 components including the upper three the `low` preset skips. This means `high` is "low + faster components on top." A finding of "high is harder than low" can therefore be attributed specifically to the high-frequency band, not to a wholesale change in disturbance character.

### 3.3 Amplitude — why `A = RMS / √(N/2)`

For a sum of sines with **uniform random phase**, the long-run root-mean-square value of the signal is:

```
RMS_signal = √( Σᵢ Aᵢ² / 2 )
```

With equal Aᵢ = A:

```
RMS_signal = A · √(N/2)
```

Inverting to hit a target RMS:

```
A = RMS_target / √(N/2)
```

For the two presets:
- `low`: A = 2.0 / √(3.5) ≈ 1.069 °/s
- `high`: A = 4.0 / √(5)   ≈ 1.789 °/s

**Note the units**: `A` and the target RMS are in **°/s** (rate disturbance, applied to dθ/dt and dφ/dt), *not* °. The integrated attitude RMS — what the participant actually sees on the PFD — depends on the plant integration and the loop closure with the operator. In open-loop (no stick input), the integrated attitude grows without bound; in closed-loop, the operator's bandwidth determines the attitude RMS.

### 3.4 Random phase — seeded with mulberry32

The PRNG is `mulberry32`, a fast 32-bit state generator ([src/app/sim/primaryControl.ts:389-398](../../../src/app/sim/primaryControl.ts)). It is deterministic: same seed → same phase sequence. Two practical consequences:

- **Reproducibility**: a participant who runs `disturbanceSeed = 2026, preset = 'low'` gets the exact same disturbance as any other participant on the same configuration. Re-running a session for any reason (technical failure, repeat-pilot) gives an identical disturbance trajectory.
- **Counterbalancing flexibility**: changing the seed across participants (or across sessions within a participant) introduces a between-subjects nuisance variable on disturbance phase. Holding the seed constant removes that variable at the cost of any "first time seeing this disturbance" learning effect being shared across participants.

### 3.5 Raised-cosine onset envelope

```
E(t) = 0        for t ≤ 0
     = ½ − ½·cos(π·t/onsetS)   for 0 < t < onsetS
     = 1        for t ≥ onsetS
```

The envelope ramps the disturbance from 0 to full amplitude smoothly over `onsetS` seconds. This serves two purposes:

1. **Avoids a startle transient**. A step-onset disturbance produces a large initial error spike that dominates the early-window RMSE and is more about reflex than control strategy. The raised-cosine onset removes that confound.
2. **Gives a known calibration window**. The first `onsetS` seconds of a session have a sub-full disturbance, so they should be excluded from steady-state metric computation (see [docs/control-metrics.md](control-metrics.md) §4 for how the pipeline windows this).

Default is `4 s`, raised from `2 s` on 2026-05-20 after pilot observation that 2 s was not long enough for first-time participants to find the PFD's home position before the disturbance arrived.

---

## 4. Use-case scenarios

This section walks through six configurations and explains what each one tests, what changes in the data, and what the analyst should look at.

### Scenario A — Pilot study, single condition

```ts
{ kind: 'regulator', disturbancePreset: 'low', disturbanceSeed: 2026,
  disturbanceOnsetS: 4, targetPitch: 0, targetRoll: 0 }
```

**What it does.** Standard low-load regulator. All N = 18 participants face the same disturbance trajectory. Useful as a pre-experiment screen ("does the platform behave like a manual-control task?") or for a small training block.

**What changes vs. the production study.** Nothing — this *is* the production low-load condition.

**What to look at.**
- Across-participant RMSE distribution: should be tight (most variability is within-participant, since the disturbance is identical).
- Mean attitude RMS in steady-state (`t > onsetS + 5s`, say): should be on the order of 2–4° for an attentive participant; >10° suggests the participant has not understood the task; <1° suggests the disturbance was too weak.
- Time-to-stability: how long after `onsetS` does the error reach steady-state? If this exceeds ~10 s, the onset window is too short.

### Scenario B — 2×3 measurement block (this is the thesis study)

```ts
// six sessions × N participants, all with disturbanceSeed = 2026
{ kind: 'regulator', disturbancePreset: 'low'  } × {touch.keypad, joystick.keypad, voice.handsfree}
{ kind: 'regulator', disturbancePreset: 'high' } × {touch.keypad, joystick.keypad, voice.handsfree}
```

**What it does.** Six measurement sessions per participant, Latin-square counterbalanced. The two load levels share the first 7 disturbance frequencies; `high` adds three faster ones. All participants face the same disturbance for a given (load) cell.

**What changes between sessions for one participant.** Only the modality of the **secondary** task. The primary disturbance under `low` is byte-identical across the three low sessions, and similarly for `high`. This is what licenses within-subjects modality contrasts on tracking RMSE.

**What to look at.**
- Modality main effect on RMSE under each load level. Expected ordering: `joystick.keypad > touch.keypad > voice.handsfree` (higher RMSE = more interference).
- Load × modality interaction: Wickens (2008) predicts the modality ordering amplifies under high load. If `voice.handsfree` and `joystick.keypad` are statistically indistinguishable under `low` but separate cleanly under `high`, that is a Wickens-consistent result.
- Coherent-power fraction of stick input (see [control-metrics.md](control-metrics.md) §2): should be substantially > 0 under all conditions and should be **higher** for voice.handsfree (less proprioceptive distraction) than for joystick.keypad.

### Scenario C — Reproducibility check

```ts
{ disturbanceSeed: 2026 } at study time
{ disturbanceSeed: 2026 } at re-analysis time, 12 months later
```

**What it does.** Re-runs the same condition with the same seed. The disturbance is byte-identical. Any participant differences are due to within-participant variability (state, fatigue, learning).

**What to look at.** This is the regression test for the disturbance generator. If between-run differences in `sampleDisturbance(t)` exist for the same `(seed, preset, t)`, the implementation has changed silently — e.g. someone modified `mulberry32` or the frequency grid. The fix is to pin a golden-value test (see audit doc, finding #3).

### Scenario D — Independent disturbances per participant

```ts
participant_01: { disturbanceSeed: 1001 }
participant_02: { disturbanceSeed: 1002 }
...
```

**What it does.** Each participant faces a different (but reproducible) disturbance phase sequence. Same frequencies, same amplitudes, same RMS — different random phases.

**Tradeoff vs. shared seed.**
- *Shared seed (the default)*: tighter across-participant variance in tracking metrics because disturbance is identical; but a chance disturbance peak at a specific time is shared, so participant order or fatigue effects line up with disturbance phase.
- *Independent seeds*: each participant gets a statistically equivalent but distinct trajectory, removing the shared-peak confound at the cost of higher variance.

The thesis study uses **shared seed** because the within-subjects design already controls for participant differences, and tighter variance makes modality contrasts easier to read at N = 18. An independent-seed design would be appropriate for a between-subjects replication.

### Scenario E — Extended onset for novice participants

```ts
{ disturbancePreset: 'low', disturbanceOnsetS: 8, ... }
```

**What it does.** Doubles the onset envelope from 4 s to 8 s. The first 8 s of the session have sub-full disturbance.

**What changes.**
- The "transient" window (first ~8 s after task start) where steady-state metrics are not meaningful is longer.
- The total session time is unchanged, so the steady-state window shrinks by 4 s. For a 180 s scenario (the measurement default since 2026-06-10), that's a ~2.3% loss — negligible.
- Tracking RMSE in the first 10–15 s will be visibly lower because the disturbance has not reached full amplitude.

**When to use it.** Pre-pilot screening with non-expert participants who report being "thrown off" by the disturbance onset. Not appropriate for the production block, because it would make the steady-state windows for `low` and `high` conditions different (8 s vs 4 s) unless changed for both.

### Scenario F — Non-zero target (off-axis hold)

```ts
{ targetPitch: 10, targetRoll: -5, disturbancePreset: 'low', ... }
```

**What it does.** The participant is asked to hold the aircraft at 10° pitch up and 5° left bank, against the same sum-of-sines disturbance. The error signal becomes `e = (current attitude) - (target attitude)` rather than `e = current attitude`.

**What changes.**
- The participant must hold a constant non-zero stick input (a "trim") in addition to the disturbance correction. On the rate-integrator plant with no restoring force, holding 10° pitch requires holding stick at zero rate-output, *not* at zero stick — the integrator is at the target, but any drift requires correction.
- Stick *mean* will shift away from zero; stick *variance* (the McRuer-relevant quantity for tracking workload) should be unchanged.
- Coherent-power analysis (`control-metrics.md` §2) still works — it operates on stick AC content, not DC offset.

**When to use it.** Off-axis hold introduces an extra demand on the proprioceptive response channel (holding a steady force). This is a useful manipulation if a future study wants to dissociate "tracking workload" from "force-hold workload." It is **not** used in the thesis study, which uses `targetPitch = 0, targetRoll = 0` throughout.

### Scenario G — Disturbance OFF (baseline)

```ts
// Operationally: scenario has no regulator block, or 'baseline' session.
// Programmatically: sampleDisturbance(d, t, active = false) returns zero.
```

**What it does.** No disturbance is applied. The plant integrates only the participant's stick input. With a competent participant holding the stick still, attitude stays at the target.

**What to look at.**
- This is the **baseline** session used in the 2×3 block design (one "no-secondary" baseline per load level, per ADR 0010 / 0020 wiring).
- Stick activity in this condition is the participant's *unforced remnant* — drift, dither, distraction — and is the empirical floor against which loaded conditions are compared.
- Tracking RMSE in baseline should be very small (< 0.5°). Anything higher indicates the participant is not paying attention or the plant gain is mis-tuned.

---

## 5. What an analyst checks when a metric looks wrong

When a participant's tracking RMSE looks anomalous, the questions to ask in order:

1. **Was the disturbance actually applied?** Check `disturbancePitchRate` and `disturbanceRollRate` in tracking samples are non-zero for `t > onsetS`. If zero, `sampleDisturbance(..., active=false)` was called — a scenario configuration error.
2. **Was the disturbance the expected preset?** Compute RMS of `disturbancePitchRate` over the steady-state window. Should be ≈ 2.0 °/s for `low`, ≈ 4.0 °/s for `high`. If the value is in between, the preset was set wrong or changed mid-session.
3. **Was the seed the expected seed?** Check the scenario's `primaryTask.disturbanceSeed` (default `2026`) against the scenario template and persisted `disturbancePitchRate` / `disturbanceRollRate`.
4. **Did the onset window expire?** Compute mean error magnitude over `t < onsetS` vs `t > onsetS + 5`. The former should be substantially lower (envelope < 1); if not, the onset wasn't applied.
5. **Frame-rate drops?** Check `dt` in tracking samples is stable (~16.7 ms) and inspect `summary_json.trackingLoss` (ADR 0029). RMSE and stick RMS are time-weighted (`Σ · dt / Σ dt`, ADR 0023), so mild `dt` variation does not bias them, but dropped frames invalidate the spectral metrics (`CCF`, `DRR`).

---

## 6. Forward references

- The metric definitions used to score regulator performance are in [control-metrics.md](control-metrics.md).
- The end-to-end rate-plant signal path is in [regulator-control-system.md](regulator-control-system.md).
- The SQLite data contract is in [databook.md](databook.md) (historical IndexedDB contract: [persistence.md](persistence.md)).
