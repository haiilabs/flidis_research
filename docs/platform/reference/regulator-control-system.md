# The FLIDIS Regulator Control System

> **A technical dump:** rate plant → raw signals → derived metrics

*Audience: a reader fluent in manual-control theory and pilot modelling (McRuer crossover model, compensatory tracking, describing-function and remnant analysis). This document assumes that vocabulary and does not re-derive it.*

---

**Author:** Charles Njoku · School of Aerospace, Transport and Manufacturing, Cranfield University
**ORCID:** <https://orcid.org/0009-0006-8726-3891> · **Email:** <hello@charlesnjoku.com> · **GitHub:** <https://github.com/madebycharles>

**Cite as:** Njoku, C. (2026). *The FLIDIS Regulator Control System: rate plant, signals, and metrics.* FLIDIS v2.2 platform reference.

Copyright © 2026 Charles Njoku. All rights reserved. This document may not be reproduced, redistributed, reused, adapted, or incorporated into other works without the express written permission of the author (hello@charlesnjoku.com).

---

## 0. How to read this document

The system is presented along the **signal path**, the way the data actually flows on each animation frame:

> physical input → normalised stick command `u(t)` → (+ disturbance `d(t)`) → rate plant → attitude `θ(t)` → displayed error `e(t)` → operator → (back to input)

Each stage gives you four things: **what it does**, the **design rationale**, the **code definition** (with `file:line` pointers so you can read the source directly), and a **candour note** — what the stage deliberately does *not* model, so you can calibrate how far to trust it. The candour notes are consolidated in §9.

Scope is the **regulator task only** — the compensatory-tracking paradigm that the spectral metrics were designed for. The same plant drives two other primary tasks (attitude-tracking and precision-acquisition); they are out of scope here and noted only where they share code.

This is the **as-built** state of FLIDIS v2.2. Where the design rationale and the full mathematics already live in a companion reference, this document cites it rather than duplicating it: [control-metrics.md](control-metrics.md) (the McRuer-aligned metric derivations) and [ADR 0023](../../adr/0023-mcruer-aligned-control-metrics.md) (the decision record).

---

## 1. Overview and scope

### 1.1 What the regulator task is

The participant holds a Primary Flight Display (PFD) at **zero pitch and zero roll** against a continuous, quasi-random disturbance injected as a rate on each axis. This is the canonical **compensatory tracking** paradigm: the operator sees only the error (the deviation of the attitude from the commanded zero), not the disturbance or the command separately, and acts to null it. It is the configuration McRuer & Krendel (1959) and McRuer & Jex (1967) used to identify the human operator describing function, and the one the crossover model was built to explain.

The task is one *atom* in a larger experimental instrument. In FLIDIS terms it is the pattern `physical.joystick.regulator` ([physical.joystick.regulator.ts](../../../src/app/spec/patterns/physical.joystick.regulator.ts)): a continuous, sustained, axis-displacement control task with a rate mapping, visual-focal feedback, and implicit (by-effect) confirmation. It runs as the *primary* loading task underneath a secondary data-entry task in the dual-task protocol; this document covers the primary loop only.

### 1.2 Theoretical basis

The MSc thesis frames pilot control around the **McRuer–Krendel crossover model**. The metrics in §8 are deliberately the quantities a McRuer-trained reviewer expects and can defend — stick energy/RMS, a coherent/remnant power decomposition of the stick spectrum, and a disturbance-rejection ratio from the error spectrum — rather than ad-hoc figures of merit. The disturbance (§5) is a sum-of-sines forcing function precisely so that the coherent/remnant split is well-posed.

### 1.3 Explicit non-scope

This is a **browser-based, single-integrator regulator**, not a flight simulator. The reader should hold the following in mind from the outset (expanded in §9):

- The controlled element is a **pure rate integrator** `Y_c(s) = K/s`. There are no vehicle dynamics, no actuator lag, no aerodynamic coupling, and no second-order modes.
- Pitch and roll are **independent integrators** with **different gains** and **no cross-coupling** in the plant.
- The loop runs on `requestAnimationFrame` wall-clock time (~60 Hz, jittered), not a fixed-step integrator.
- **Empirical validation status:** The N = 18 MSc cohort (108 dual-task + 36 baseline sessions) was collected on this exact plant and disturbance implementation, alongside numerical validation of the Goertzel spectral metrics against hand-computed DFTs and synthetic signals.
- Gaze capture exists in the platform as a two-path system (ADR 0025): Tobii Eye Tracker 5 was run across all 108 experiment sessions; WebGazer remains an unvalidated portable fallback. Gaze is not part of the closed control loop and is out of scope here.

---

## 2. The control loop at a glance

![Single-axis compensatory control loop: the operator's stick command `u(t)` and the sum-of-sines rate disturbance `d(t)` sum into the rate plant `Y_c(s) = K/s`, whose attitude output `θ(t)` is fed back as the visual error `e(t) = θ − θ_cmd` (θ_cmd = 0) that the operator nulls.](control-loop.svg)

The operator closes the loop visually on the displayed error `e(t)`; the disturbance enters as a rate, ahead of the integrator, and the command `θ_cmd` is zero for the regulator.

Per axis the open-loop element the operator drives is a **gain into a pure integrator**:

```text
θ̇(t) = K · u(t) + d(t)            (rate command, °/s)
θ(t)  = ∫ θ̇ dt                    (attitude, deg; forward-Euler)
e(t)  = θ(t) − θ_cmd              (θ_cmd = 0)
```

so the controlled element is `Y_c(s) = K/s`. Under the crossover model the operator adapts to make the open-loop transfer `Y_p Y_c ≈ ω_c e^{-τs} / s` near crossover; with a pure-integrator `Y_c` this drives the pilot describing function `Y_p` toward a **quasi-pure gain** (plus reaction-time delay and remnant). That is the deliberate reason the plant is a bare integrator — it puts the operator in the regime the crossover model describes most cleanly.

The loop is real-time and human-in-the-loop: there is no scripted "pilot" model in the software. `u(t)` comes from a physical stick (or keyboard) in the participant's hand. The software owns everything else — disturbance generation, plant integration, error computation, and metric extraction.

---

## 3. The rate plant

**Code:** [`tickAttitude`](../../../src/app/hooks/useFlightPhysics.ts#L41-L53) and [`PLANT_CONFIG`](../../../src/app/hooks/useFlightPhysics.ts#L31-L35) in [useFlightPhysics.ts](../../../src/app/hooks/useFlightPhysics.ts).

### 3.1 Definition

The entire plant is four lines:

```ts
export const PLANT_CONFIG = { K_PITCH: 15.0, K_ROLL: 20.0, STICK_CLAMP: 1.0 } as const;

export function tickAttitude(state, stick, distRate, dt) {
  const pitchRate = stick.y * PLANT_CONFIG.K_PITCH + distRate.pitch;   // °/s
  const rollRate  = stick.x * PLANT_CONFIG.K_ROLL  + distRate.roll;    // °/s
  return {
    pitch: state.pitch + pitchRate * dt,
    roll:  state.roll  + rollRate  * dt,
  };
}
```

- The stick command enters as a **rate**: full deflection on the pitch axis (`stick.y = ±1`) commands ±15 °/s; full roll (`stick.x = ±1`) commands ±20 °/s. The disturbance adds directly onto the same rate, in °/s.
- Integration is **forward Euler** with the per-frame interval `dt` (§4.4). There is no sub-stepping.
- Pitch and roll are **fully decoupled**: two scalar integrators, no off-diagonal terms.

### 3.2 Axis mapping (important for the spectral metrics)

The stick-to-axis mapping is fixed and worth stating explicitly because the phase-aware metric in §8.6 depends on it:

| Stick component | Drives | Plant gain |
| --- | --- | --- |
| `stick.y` (fore/aft) | **pitch** rate | `K_PITCH = 15.0` °/s per unit |
| `stick.x` (lateral) | **roll** rate | `K_ROLL = 20.0` °/s per unit |

So in the disturbance-rejection sense, **pitch disturbance is opposed by `stickY`** and **roll disturbance by `stickX`**. The corrective-power metric ([regulatorSpectralMetrics.ts:158-165](../../../src/app/sim/regulatorSpectralMetrics.ts#L158-L165)) pairs them on exactly this map.

### 3.3 Rationale

A pure integrator is the simplest controlled element that still requires continuous closed-loop compensation (an unattended rate disturbance integrates into an unbounded attitude drift, so the operator *must* act). It is also the controlled element for which the crossover model's prediction is sharpest (§2). Keeping the plant trivial keeps the **operator** the only nonlinear, adaptive element in the loop — which is the object of study.

### 3.4 Candour note

The plant omits everything a vehicle model would add: no actuator dynamics or rate limits, no control-surface/airframe lag, no short-period or dutch-roll modes, no `n_z` or speed coupling, no cross-axis inertia coupling. Pitch and roll gains differ (15 vs 20 °/s); this asymmetry originated in display-feel tuning but is now **retained deliberately as a within-subject manipulation of controlled-element gain** ([ADR 0026](../../adr/0026-regulator-axis-gain-manipulation.md)). Under the crossover model the disturbance-rejection error is gain-neutral while the operator's remnant is amplified by the plant gain, so the higher-gain roll axis is *predicted* to show a lower coherent control fraction (CCF_roll < CCF_pitch) at equal stick effort. The two axes are therefore not comparable in raw stick units, and axis is treated as a fixed factor. Forward-Euler on a jittered `dt` (§4.4) is adequate for an integrator at ~60 Hz but is not a high-fidelity integration scheme. None of this is hidden from the analysis: the per-frame disturbance rate and `dt` are persisted (§7), so the exact plant the operator faced is reconstructable offline.

---

## 4. The input path: from a physical deflection to `u(t)`

**Code:** the per-frame input block in [usePrimaryControlTask.ts:335-367](../../../src/app/hooks/usePrimaryControlTask.ts#L335-L367); calibration in [joystickMapping.ts](../../../src/app/config/joystickMapping.ts).

### 4.1 Sources

Two input devices are summed each frame into a raw command vector `(userDx, userDy)`:

- **Keyboard** — arrow keys or WASD, each contributing ±1 on an axis (a bang-bang input, useful for development and as a fallback).
- **Gamepad / joystick** — the first connected pad's axes 0 (lateral) and 1 (fore/aft), via the Web Gamepad API. A **0.1 deadzone** is applied per axis; the fore/aft axis is negated (`userDy -= gp.axes[1]`) so its sign matches the keyboard up/forward convention.

```ts
if (Math.abs(gp.axes[0]) > 0.1) userDx += gp.axes[0];
if (Math.abs(gp.axes[1]) > 0.1) userDy -= gp.axes[1];
```

The "first connected pad" is found by scanning for the first non-null entry rather than indexing `[0]` — on Windows the active stick can appear at any HID index when other devices are present (a real bug fixed 2026-05-21; see the comment at [usePrimaryControlTask.ts:344-351](../../../src/app/hooks/usePrimaryControlTask.ts#L344-L351)).

### 4.2 Normalisation and scaling

The raw vector is shaped into the final stick command `u(t)`:

1. **Unit-disk clamp** — if `‖(userDx, userDy)‖ > 1`, the vector is scaled to the unit circle, so diagonal inputs cannot exceed unit magnitude per the L2 norm.
2. **Sensitivity scale** — `sensitivityScale = sensitivity / 3` (a participant-set gain; `sensitivity = 3` is unity).
3. **Per-axis clamp** to `±STICK_CLAMP = ±1` after scaling.

```ts
setStickInput(
  clamp(userDx * sensitivityScale * plantGain, -1, 1),
  clamp(userDy * sensitivityScale * plantGain, -1, 1),
  { mode: 'absolute' },
);
```

(`plantGain` is 1 for the regulator; it is only ≠1 for the attitude-tracking task, out of scope here.)

### 4.3 What `u(t)` is, dimensionally

`u(t) = [stickX, stickY]` is a **dimensionless displacement command, unit norm per axis, range ±1**. It is a *position* command on the stick, not a rate or force — the operator commands a stick position and the plant treats that position as a rate command (§3). This is the quantity all stick-side metrics (stick energy, CCF) are computed on. Both raw (`userDx/Dy`) and post-scaling (`stickX/Y`) values are persisted (§7) so the calibration/sensitivity transform is auditable offline.

### 4.4 Loop cadence and `dt`

The control loop is a `requestAnimationFrame` callback ([usePrimaryControlTask.ts:313-471](../../../src/app/hooks/usePrimaryControlTask.ts#L313-L471)), nominally ~60 Hz. The per-frame interval is measured from wall-clock and **capped**:

```ts
const dt = Math.min((now - lastTimeRef.current) / 1000, 0.1);   // s, capped at 100 ms
```

The cap prevents a single long frame (GC pause, tab blur) from injecting a huge integration step. The consequence is that `dt` is **variable**, which is why every time-domain metric is time-weighted (Σ·dt) rather than frame-averaged, and why the spectral layer estimates the sample rate robustly and carries a jitter diagnostic (§8.7). The same loop computes the disturbance, steps the plant, runs the metric accumulator, and emits one `TrackingSample` per frame; the HUD is updated at only ~4 Hz (every 0.25 s) to keep React from re-rendering every frame.

### 4.5 Candour note

The input model is intentionally thin: no stick dynamics (mass/spring/damper feel), no force sensing, no smoothing or filtering of the raw input — the stick position *is* the command. Keyboard input is bang-bang and not equivalent to the analogue stick; only joystick sessions should feed the describing-function-style analysis. The deadzone (0.1) and sensitivity (÷3) are fixed/participant-set constants, persisted per frame so their effect is visible in analysis.

---

## 5. The disturbance: sum-of-sines forcing function

**Code:** [`createSumOfSinesDisturbance`](../../../src/app/sim/primaryControl.ts#L201-L229), [`sampleDisturbance`](../../../src/app/sim/primaryControl.ts#L231-L243), [`FREQUENCY_GRID_HZ`](../../../src/app/sim/primaryControl.ts#L143-L146) in [primaryControl.ts](../../../src/app/sim/primaryControl.ts).

### 5.1 Form

The disturbance on each axis is a sum of `N` sinusoids at fixed frequencies with equal amplitudes and independent random phases:

```text
d_axis(t) = envelope(t) · Σ_{i=1..N} A · sin(2π fᵢ t + φᵢ)        [°/s]
```

Pitch and roll get **independent** phase draws (separate consumption of the same seeded PRNG stream), so the two axes are decorrelated.

### 5.2 The frequency grid

```text
FREQUENCY_GRID_HZ = [0.017, 0.037, 0.061, 0.091, 0.137,
                     0.211, 0.317, 0.463, 0.719, 1.103]   Hz
```

| Preset | Components `N` | Frequencies used | Target rate RMS |
| --- | --- | --- | --- |
| **low** | 7 | first 7 (0.017 → 0.317 Hz) | 2.0 °/s |
| **high** | 10 | all 10 (0.017 → 1.103 Hz) | 4.0 °/s |

The grid spans roughly 0.017–1.1 Hz (periods of ~60 s down to ~0.9 s), bracketing the crossover region of manual control. The spacing is quasi-logarithmic and the frequencies are mutually non-harmonic, which (a) makes the composite look quasi-random and unpredictable to the operator, and (b) keeps the bins well separated for the targeted DFT in §8. The grid is exported so the spectral layer evaluates the DFT at *exactly* these injection frequencies.

### 5.3 Amplitude calibration

Each component has the same amplitude, chosen so the *total* per-axis rate RMS hits the preset target:

```ts
const amplitude = rms / Math.sqrt(count / 2);     // rms = 2 (low) or 4 (high) °/s
```

For `N` sinusoids of amplitude `A` with random phase, the variance is `Σ A²/2 = N·A²/2`, so the RMS is `A·√(N/2)`. Setting `A = rms/√(N/2)` makes the total rate RMS exactly `rms` (2.0 or 4.0 °/s; `A ≈ 1.069` or `1.789 °/s`), independent of `N`. **Note the units: this is the RMS of the rate disturbance (°/s), not of the attitude excursion it produces** — the attitude excursion is the integral and is dominated by the lowest frequencies (each component's attitude contribution scales as `A/(2π fᵢ)`).

### 5.4 Onset envelope

A **raised-cosine** envelope ramps the disturbance from 0 to full amplitude over `onsetS` seconds (default **4 s**):

```ts
function raisedCosineEnvelope(t, onsetS) {
  if (onsetS <= 0) return 1;
  if (t <= 0) return 0;
  if (t >= onsetS) return 1;
  return 0.5 - 0.5 * Math.cos(Math.PI * t / onsetS);
}
```

This avoids a step transient at task start that would otherwise dominate the early error and contaminate the spectrum. The onset window (plus a 5 s settle) is excluded from the steady-state analysis window (§6).

### 5.5 Determinism

Phases come from a seeded `mulberry32` PRNG ([primaryControl.ts:436-445](../../../src/app/sim/primaryControl.ts#L436-L445)), so a `(preset, seed)` pair reproduces the exact disturbance realisation across runs — important for cross-participant comparability and for re-running analysis. The default seed is `2026`. The realised per-frame disturbance rate is *also* persisted per frame (§7), so the analysis does not even need the seed: it detects the active frequencies directly from the recorded disturbance signal ([regulatorSpectralMetrics.ts:134-144](../../../src/app/sim/regulatorSpectralMetrics.ts#L134-L144)).

### 5.6 Candour note

The disturbance is injected as a **rate**, which is the right place for a regulator-against-disturbance paradigm but means the operator never sees the disturbance directly, only its integrated effect on attitude. The header docstring of the pattern file still says "2 s onset" — that is **stale**; the live default is 4 s ([primaryControl.ts:40-43](../../../src/app/sim/primaryControl.ts#L40-L43), pattern config at [physical.joystick.regulator.ts:51-56](../../../src/app/spec/patterns/physical.joystick.regulator.ts#L51-L56)). Amplitudes are equal across frequencies (white-in-the-grid), not shaped to a `1/f`-type spectrum; if a future study wants a velocity- or acceleration-flat forcing function, the amplitude vector is the single place to change it.

---

## 6. Signals and timing: the steady-state window

McRuer's describing-function and remnant analysis assumes a **stationary** stick spectrum. The first seconds of a trial are not stationary: the disturbance is still ramping and the operator is still acquiring the task. So all headline metrics are computed on a **steady-state window** that excludes the transient.

```text
t_warmup = onsetS + ε,      ε = 5 s    (post-onset stabilisation allowance)
steady-state window = { frames : t ≥ t_warmup  AND  trackingStatus = 'running' }
```

With the default 4 s onset, `t_warmup = 9 s` ([`STEADY_STATE_WARMUP_S`](../../../src/app/sim/regulatorSpectralMetrics.ts#L34)). Frames where the operator was not actively controlling (`paused` / `stopped`) are dropped, so a mid-trial pause cannot inject a multi-second gap into the sample-rate estimate. The pre-warmup frames are **kept on disk** for transient inspection but excluded from the numbers. Full rationale: [control-metrics.md §1–§2.3](control-metrics.md).

---

## 7. Raw outputs: the `TrackingSample`

**Code:** [`TrackingSample`](../../../src/app/utils/db.indexeddb.ts#L54-L89); emission at [usePrimaryControlTask.ts:407-439](../../../src/app/hooks/usePrimaryControlTask.ts#L407-L439).

One row is emitted **per frame** (~60 Hz) and persisted to the local SQLite database (`tracking_samples`, via `serverDbClient.ts`; IndexedDB is used only in Vitest test mode). This is the ground truth from which every metric is (re)derived. The fields, grouped by role:

| Field | Units | Role | Notes |
| --- | --- | --- | --- |
| `t` | s | **raw** | session clock |
| `dt` | s | **raw** | this frame's interval (capped 0.1) — the divisor for time-weighting |
| `pitch`, `roll` | deg | **raw** | plant output attitude `θ(t)` |
| `targetPitch`, `targetRoll` | deg | **raw** | commanded attitude (0, 0 for regulator) |
| `userDx`, `userDy` | – | **raw** | pre-scaling input vector |
| `stickX`, `stickY` | ±1 | **raw** | post-scaling stick command `u(t)` — the metric input |
| `disturbancePitchRate`, `disturbanceRollRate` | °/s | **raw** | realised disturbance `d(t)` this frame |
| `trackingStatus` | enum | **raw** | `running` / `paused` / `stopped` — windowing |
| `taskPhase` | enum | **raw** | task-phase tag (baseline for regulator) |
| `sensitivity` | – | **raw** | the ÷3 gain in effect |
| `pitchError`, `rollError` | deg | derived | `θ − target` |
| `rmse`, `nrmse` | deg / – | derived | running time-weighted RMSE (§8) |
| `controlEffort`, `ecs`, `dcContrib`, `ceContrib`, `ecsDcSumTotal`, `ecsCeSumTotal` | mixed | **deprecated** | legacy effort/ECS, see §8.8 |
| `fadeFactor`, `accumulatorsActive`, `isAuto`, `holdProgressS`, `holdComplete` | mixed | bookkeeping | disturbance on/off flag, frame counter, precision-task fields (unused for regulator) |

### 7.1 Derive-on-read

The design stance (ADR 0023, consistent with ADR 0016) is that the **raw inputs are the source of truth** and the spectral metrics are recomputed from the persisted samples, not stored. This keeps the metric *definition reversible* — if a definition is refined, the whole cohort can be recomputed from disk without re-collecting data — and eliminates JS-vs-analysis-tool numerical drift. The derived per-frame columns (`rmse`, `ecs`, …) are populated for the live HUD and back-compat; the deprecated ones (§8.8) remain on existing rows but are no longer the headline. The minimum set the spectral pipeline actually needs is `{t, stickX, stickY, disturbancePitchRate, disturbanceRollRate, pitchError, rollError, trackingStatus}`.

---

## 8. Derived metrics

Two families: **time-domain** metrics computed online in the per-frame accumulator (drive the live HUD and the session summary), and **spectral** metrics computed derive-on-read over the steady-state window. The full derivations and the design argument for each are in [control-metrics.md §2–§4](control-metrics.md); this section gives the as-built definitions and where they live in code.

### 8.1 Notation

- `u(t) = [u_pitch, u_roll] = [stickY, stickX]` — stick command, ±1 per axis.
- `e(t) = [pitchError, rollError]` — attitude error, deg.
- `d(t) = [d_pitch, d_roll]` — disturbance rate, °/s.
- `f₁…f_N` — active disturbance frequencies.
- `‖·‖` — L2 magnitude across the two axes. Time-weighting integrates `· dt` over the steady-state window; `T_ss = Σ dt`.

### 8.2 Time-weighted RMSE (live)

**Code:** [`updateMetrics`](../../../src/app/sim/primaryControl.ts#L353-L420).

```text
ESS  = Σ ‖e(tₙ)‖² · dtₙ
RMSE = √( ESS / T_ss )          [deg]
NRMSE = RMSE / e_normaliser     [–]    (e_normaliser default 90°, scenario-configurable)
```

Time-weighting (Σ·dt, not Σ/N) makes the estimate correct under the variable `dt` of §4.4 — a frame-count average is only correct at constant `dt`. The normaliser default is 90° (full-attitude scale) and is now scenario config rather than a magic constant ([`DEFAULT_ERROR_NORMALISER_DEG`](../../../src/app/sim/primaryControl.ts#L164)).

### 8.3 Stick energy and stick RMS (live)

```text
CE     = Σ ‖u(tₙ)‖² · dtₙ            stick energy   [(stick²)·s]
u_RMS  = √( CE / T_ss )              stick RMS      [stick, unitless]
```

This is McRuer effort: `∫u² dt` is a power quantity, Parseval-consistent with the stick power spectrum, which is what makes the coherent/remnant decomposition in §8.5 well-posed. `u_RMS` is the value the live **"Control Effort"** HUD chip displays (the label was kept; the underlying quantity is now McRuer stick RMS). The accumulator carries `stickEnergy`, `errorSquareSum`, and `totalTime`; RMSE and stick-RMS fall out of the same two sums ([primaryControl.ts:372-378](../../../src/app/sim/primaryControl.ts#L372-L378)).

### 8.4 The spectral primitive: targeted Goertzel

**Code:** [`goertzel`](../../../src/app/sim/spectralAnalysis.ts#L27-L45), [spectralAnalysis.ts](../../../src/app/sim/spectralAnalysis.ts).

The disturbance lives at ≤10 known frequencies, so a full FFT (and resampling to a power of two) is unnecessary. A **Goertzel** evaluates the DTFT at each exact target frequency in `O(N·K)` for `K` frequencies, with no resampling and no constraint that the frequency be an integer DFT bin. Conventions:

- Two-sided coefficient `X(f) = Σ xₙ e^{-j2π f n/fs}`, `power = |X(f)|²` (no `1/N` scaling).
- Total power via Parseval in the same convention: `Σₖ|Xₖ|² = N·Σₙxₙ²` ([`totalSpectralPower`](../../../src/app/sim/spectralAnalysis.ts#L61-L65)) — computed in the time domain, exact and cheap.
- One-sided power `= 2·|X(f)|²` folds the negative-frequency twin so a pure cosine accounts for its full energy ([`oneSidedPower`](../../../src/app/sim/spectralAnalysis.ts#L72-L74)).

The sample rate fed to the Goertzel is estimated **robustly** from the frame timestamps — `fs = 1/median(dt)`, with jitter `= IQR(dt)/median(dt)` ([`estimateSampleRate`](../../../src/app/sim/spectralAnalysis.ts#L120-L141)). The median/IQR (rather than mean/std) keeps a handful of capped long frames from spuriously inflating the jitter of an otherwise clean 60 Hz stream.

### 8.5 Coherent Control Fraction (CCF) — the redesigned "ECS"

**Code:** [`computeRegulatorSpectralMetrics`](../../../src/app/sim/regulatorSpectralMetrics.ts#L108-L198), CCF block at [L146-155](../../../src/app/sim/regulatorSpectralMetrics.ts#L146-L155).

Decompose the steady-state stick spectrum into power **at** the disturbance frequencies (coherent) and power **elsewhere** (remnant):

```text
P_total     = Σ_axes Parseval total stick power
P_coherent  = Σ_axes Σᵢ 2·|U(fᵢ)|²          (one-sided, at active disturbance freqs)
CCF = P_coherent / P_total                   ∈ [0, 1]
```

Combination across axes is **total-power-weighted** (sum the coherent and total powers across pitch and roll before dividing), which handles the case where one axis dominates effort. `CCF` is the fraction of pilot effort sitting at frequencies where it *can* be opposing the disturbance — by orthogonality of sines, stick power at any other frequency cannot be cancelling it. This is McRuer's coherent term over (coherent + remnant); it is bounded [0,1], dimensionless, and sample-rate invariant. A passive operator gives `0/0 → null`; a pure-remnant operator gives a small computable noise floor, not zero (§9, [control-metrics.md §7](control-metrics.md)).

### 8.6 Corrective coherent fraction (CCF_corrective) — the sign check

CCF says how much effort is at the disturbance frequencies; it does **not** say whether the stick is *opposing* or *driving* the disturbance. The corrective variant down-weights each frequency's coherent power by how anti-phase it is to the disturbance:

```text
Δφᵢ = arg U(fᵢ) − arg D(fᵢ)
ψᵢ  = ½(1 − cos Δφᵢ)            ∈ [0,1]   (1 at Δφ=π = anti-phase = correcting; 0 at Δφ=0 = driving)
CCF_corrective = ( Σ_axes Σᵢ 2·ψᵢ·|U(fᵢ)|² ) / P_total
```

To cancel a rate disturbance `θ̇ = u + d` the operator needs `u = −d`, i.e. `Δφ = π` — hence `ψ` peaks at anti-phase. The pairing uses the §3.2 axis map: `stickX` against the roll disturbance, `stickY` against the pitch disturbance ([`correctivePower`](../../../src/app/sim/regulatorSpectralMetrics.ts#L207-L222)). For a well-behaved operator `CCF_corrective ≈ CCF`; a gap means effort is being spent at the right frequency in the wrong phase, which is diagnostic. (The `½(1−cosΔφ)` form is the **corrected** one; an earlier `cos(θ−π)` form was sign-inverted and was fixed 2026-05-23 — see [control-metrics.md §3.3](control-metrics.md).)

### 8.7 Disturbance Rejection Ratio (DRR) — the error-side cross-check

**Code:** DRR block at [regulatorSpectralMetrics.ts:167-187](../../../src/app/sim/regulatorSpectralMetrics.ts#L167-L187).

CCF is computed from the stick and the known disturbance. DRR is computed from the **error** alone and needs no pilot model:

```text
P_error          = Σᵢ |E(fᵢ)|²                         (actual error power at active freqs)
P_error_baseline = Σᵢ |D(fᵢ)|² / (2π fᵢ)²              (open-loop error: rate disturbance through 1/s, unattended)
DRR = 1 − P_error / P_error_baseline                   ∈ (−∞, 1]
```

The baseline is the attitude error the *integrator plant would produce with no pilot*: a rate disturbance `D(f)` integrated is an attitude `D(f)/(2π f)`, hence the `1/ω²` on power. `DRR = 1` is perfect rejection, `DRR = 0` means the operator does no better than leaving the stick, `DRR < 0` means actively worse. CCF (stick side) and DRR (error side) triangulate the same construct from opposite ends; agreement between them is more defensible than either alone. Both DRR terms use the same two-sided `goertzel().power`, so any folding factor cancels in the ratio.

### 8.8 Validity gating and null reasons

The spectral result is returned as `null` with a `reason` when it cannot be trusted ([regulatorSpectralMetrics.ts:55-90](../../../src/app/sim/regulatorSpectralMetrics.ts#L55-L90)):

| `reason` | Trigger |
| --- | --- |
| `insufficient_frames` | fewer than `minFrames` (default 64) in the steady-state window |
| `frame_rate_unstable` | `fs ≤ 0`, or jitter CoV > `maxJitterCoV` (default 0.5) |
| `no_disturbance` | no grid frequency carries power (disturbance was off) |

The result also reports `framesUsed`, `sampleRateHz`, `dtJitterCoV`, and the detected `activeFreqsHz`, so an analyst can judge per-session whether to keep the spectral numbers.

### 8.9 Deprecated: the original ECS and `∫|u| dt`

The Sprint-007 metrics — `controlEffort = ∫‖u‖ dt` and `ECS = Σ max(0, Δ‖e‖) / controlEffort` — are still computed and persisted for back-compat but are **deprecated and not the headline**. They were replaced (ADR 0023) because: `∫|u| dt` is a rectified-mean "time on stick" with no clean frequency-domain dual (not comparable to McRuer literature, not decomposable by frequency); the ECS numerator harvests noise (any frame-to-frame dip in error magnitude credits the operator), is asymmetric, and is sample-rate sensitive. CCF/DRR replace it. A `*_legacy` export column retains the old values for one cohort of comparability. Full critique: [control-metrics.md §"Why this redesign exists"](control-metrics.md), [ADR 0023 Context](../../adr/0023-mcruer-aligned-control-metrics.md).

### 8.10 What was given up: no online CCF

CCF/DRR need a window of data and a DFT, so there is **no true per-frame CCF**. The live HUD therefore shows `RMSE` and `u_RMS` (both online, McRuer-aligned); CCF / CCF_corrective / DRR are post-session numbers computed on the steady-state window. This is a deliberate trade (the alternative, a trailing-window live FFT, lags by half the window and cannot resolve `f₁ = 0.017 Hz`). See [control-metrics.md §3.6](control-metrics.md).

---

## 9. Limitations and open questions

Consolidated for the reader who wants the critique surface in one place. These are deliberate as-built limits, not bugs.

**Plant fidelity.** Pure single-integrator per axis (`Y_c = K/s`); no actuator/airframe dynamics, no rate limits, no aero, no cross-coupling. Pitch and roll gains differ (15 vs 20 °/s) — retained deliberately as a within-subject controlled-element-gain manipulation ([ADR 0026](../../adr/0026-regulator-axis-gain-manipulation.md)), so raw stick units are not cross-axis comparable and axis is a fixed factor; the higher roll gain is predicted to amplify operator remnant (lower roll CCF). Forward-Euler integration on a jittered `dt`.

**Timebase.** `requestAnimationFrame` wall-clock, ~60 Hz, `dt` capped at 0.1 s and variable. Mitigated by time-weighting and the robust sample-rate/jitter gating, but a session run on a slow or backgrounded tab can still degrade the spectral estimate — hence the `frame_rate_unstable` null path.

**Validation status.** The spectral metrics have been validated numerically (Goertzel against hand-computed DFTs, analytic Parseval identities, and TS–Python parity fixtures) and exercised across the N = 18 MSc study cohort (108 dual-task + 36 baseline sessions). In that cohort, `DRR` discriminated secondary-task modality while `CCF` discriminated primary-task load and the within-subject roll-vs-pitch gain manipulation (`CCF_roll < CCF_pitch` in 94/108 cells).

**Open questions** (do not block use; flagged for the thesis Limitations/Defence — full text in [control-metrics.md §7](control-metrics.md)):

- **CCF noise floor.** Under no disturbance, remnant has no preferred frequency, so CCF on the grid → ≈ `N/(N_frames/2)`, a small positive constant. The baseline value should be pinned empirically as the interpretation floor.
- **Sub-windowing.** Whole-window vs averaged rolling sub-windows. Default is whole-window — `f₁ = 0.017 Hz` has a ~60 s period and cannot be resolved in a short sub-window.
- **DFT window function.** Rectangular is used; leakage between the chosen well-separated bins is negligible. A closer future grid would need Hann/flat-top.
- **Axis combination.** Total-power-weighted by default; per-axis values are retained for any analysis that wants to separate pitch and roll workload.
- **Frame-loss weighting.** Sessions with `framesDropped > 0` have reduced spectral power; the mixed-effects analysis should weight by `framesUsed` or drop sessions below a coverage threshold.

**Out of scope here.** The other two primary tasks (attitude-tracking, precision-acquisition) share the plant but not the disturbance/metric design. Gaze capture (Tobii lab path validated in the N = 18 study; WebGazer fallback unvalidated) is not part of the control loop.

---

## 10. Code map and cross-references

| Concern | File |
| --- | --- |
| Rate plant, `PLANT_CONFIG`, `tickAttitude` | [src/app/hooks/useFlightPhysics.ts](../../../src/app/hooks/useFlightPhysics.ts) |
| Frame loop, input capture, sample emission, window lifecycle | [src/app/hooks/usePrimaryControlTask.ts](../../../src/app/hooks/usePrimaryControlTask.ts) |
| Disturbance, targets, time-domain metric accumulator, frequency grid | [src/app/sim/primaryControl.ts](../../../src/app/sim/primaryControl.ts) |
| Goertzel, Parseval total power, robust sample-rate estimate | [src/app/sim/spectralAnalysis.ts](../../../src/app/sim/spectralAnalysis.ts) |
| CCF / CCF_corrective / DRR (derive-on-read) | [src/app/sim/regulatorSpectralMetrics.ts](../../../src/app/sim/regulatorSpectralMetrics.ts) |
| `TrackingSample` schema (raw outputs) | [src/app/utils/db.indexeddb.ts](../../../src/app/utils/db.indexeddb.ts) |
| Regulator pattern definition | [src/app/spec/patterns/physical.joystick.regulator.ts](../../../src/app/spec/patterns/physical.joystick.regulator.ts) |
| Joystick calibration mapping | [src/app/config/joystickMapping.ts](../../../src/app/config/joystickMapping.ts) |

**Companion documents.**

- [control-metrics.md](control-metrics.md) — full metric derivations, pipeline, analysis plan (the math behind §8).
- [ADR 0023](../../adr/0023-mcruer-aligned-control-metrics.md) — the McRuer-aligned redesign decision.
- [ADR 0007](../../adr/0007-primary-control-task-model.md) — primary-control task model.
- [ADR 0008](../../adr/0008-continuous-pattern-execution-emission.md) — continuous-pattern window persistence.
- [regulator-task.md](regulator-task.md) — the regulator task in the thesis framing.

**Theoretical references.** McRuer & Krendel (1959); McRuer & Jex (1967); McRuer (1980).
