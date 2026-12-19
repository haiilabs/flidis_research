# Control metrics — definitions and pipeline (as built)

**Status:** Implemented in Sprint 013 (ADR 0023). Time-weighted RMSE + stick energy/RMS live in [src/app/sim/primaryControl.ts](../../../src/app/sim/primaryControl.ts) (`updateMetrics`); CCF / CCF_corrective / DRR are computed derive-on-read in [src/app/sim/regulatorSpectralMetrics.ts](../../../src/app/sim/regulatorSpectralMetrics.ts) over the Goertzel primitives in [src/app/sim/spectralAnalysis.ts](../../../src/app/sim/spectralAnalysis.ts). The implementation computes CCF/DRR from persisted tracking samples rather than at window-close (derive-on-read, §5.4), so the metric definition stays reversible.

**Theoretical basis:** McRuer & Krendel (1959), McRuer (1980), McRuer & Jex (1967). The MSc thesis frames pilot control around the crossover model; the metrics named in this document are the ones a McRuer-trained reviewer expects to see and can defend.

**History.** The 2026-05-22 codebase audit (archived with the MSc record) flagged three problems with the then-shipped metrics:

1. `controlEffort = ∫|u| dt` is a time-on-stick metric, not McRuer effort. McRuer literature reports stick **energy** (`∫u² dt`) or stick **RMS** (`√(∫u² dt / T)`).
2. `dcContrib = max(0, |e_{n-1}| − |e_n|)` credits the operator for any frame-to-frame decrease in error magnitude, including noise dips. It is asymmetric (ignores increases) and sample-rate sensitive (more frames → smaller dips → different totals).
3. `ECS = dcContrib_sum / controlEffort_sum` is therefore a ratio of two questionable quantities. It rank-orders participants within a condition but does not survive scrutiny as a control-theoretic measure.

ADR 0023 (Sprint 013) implemented the replacements below. This document describes what is built: the metric definitions and the pipeline that computes them.

---

## 1. Variables and notation

For one regulator session:

- `t ∈ [0, T]` — session time, seconds. `T` = scenario `task_duration`.
- `onsetS` — raised-cosine onset window (see [regulator-task.md](regulator-task.md) §3.5). Default 4 s.
- `t_warmup = onsetS + ε`, where `ε = 5 s` is the **post-onset stabilisation** allowance (default `t_warmup = 9 s`). This warmup applies to the **spectral metrics only** (§3: CCF, CCF_corrective, DRR), which are computed derive-on-read on `t ∈ [t_warmup, T]`. The **time-domain metrics** (§2, §4: stick energy/RMS, RMSE, NRMSE) are accumulated over the whole window from the first running frame — there is no warmup exclusion for them.
- `u(t) = [u_pitch(t), u_roll(t)]` — stick command, unit norm ±1 per axis. (In code the axes are named `stickX`/`stickY`; see §3.5 for how they map onto pitch/roll.)
- `e(t) = [pitch(t) − targetPitch, roll(t) − targetRoll]` — attitude error, degrees.
- `d(t) = [d_pitch(t), d_roll(t)]` — known sum-of-sines disturbance, °/s rate.
- `f₁ … f_N` — disturbance frequencies (7 or 10, preset-dependent).
- `dt(t)` — per-frame interval, seconds. Nominally 1/60 s, but variable.
- `T_active` — accumulated running time: `Σ dt_n` over every frame the task was running, from session start. This is the denominator for the time-domain metrics (§2, §4).
- `T_ss = T − t_warmup` — steady-state window length. This is the denominator for the spectral metrics (§3).

The notation `‖·‖` is L2 magnitude across the two axes.

---

## 2. Control effort — McRuer stick energy

### 2.1 Definition

Per-frame **stick energy contribution**:

```
CE_n = ‖u(t_n)‖² · dt_n
```

Per-session **stick energy** (accumulated over the whole window, from the first running frame — no warmup exclusion):

```
CE = Σ_n CE_n                             [units: (stick²)·s]
```

Per-session **stick RMS** (more commonly reported in the McRuer literature):

```
u_RMS = √( CE / T_active )                [units: stick (unitless)]
```

As built: `updateMetrics` accumulates `stickEnergy` (and time-weighted `errorSquareSum`) on every running frame (`usePrimaryControlTask.ts:382-391`); the accumulator is created fresh when a session starts (`:230`) and read off — undivided by any warmup filter — when the session stops (`:244-276`). `CE` and `u_RMS` therefore include the onset transient.

### 2.2 Why energy and not `∫|u| dt`

McRuer's pilot-vehicle analysis treats the stick signal as a power signal — `∫u² dt` is Parseval-consistent with the power spectrum, which is what enables the coherent / remnant decomposition in §3. The `∫|u| dt` quantity (the pre-ADR-0023 implementation) is a rectified-mean metric without a clean frequency-domain dual; it cannot be compared to literature values and cannot be decomposed by frequency.

### 2.3 Per-axis vs. combined

Only the **combined** `CE`/`u_RMS` (`‖u‖²`, both axes summed before squaring) is computed and reported — `stickEnergy`/`stickRms` in `MetricAccumulator` and `PrimaryTaskWindowMetrics`. Per-axis stick RMS (`u_pitch_RMS`, `u_roll_RMS`) is **not** computed in the TS runtime. The Python report layer derives it at read time (`generate_participant_report.py:214-215` computes `stickRmsPitch`/`stickRmsRoll`; `export_participant_csv.py:71` exports `stick_rms_pitch`/`stick_rms_roll`) — see §3.5. The raw per-axis stick samples (`stickX`, `stickY`) are retained in every `TrackingSample`, so a per-axis figure can be added to the TS runtime later without a schema change.

---

## 3. ECS — coherent / remnant decomposition

This is the load-bearing redesign. The user's intended meaning of ECS — "ratio of disturbance corrected to the control effort required to make that correction" — maps cleanly onto McRuer's coherent-vs-remnant decomposition of pilot output. Unlike §2 and §4, every metric in this section is computed on the **steady-state window** `t ∈ [t_warmup, T]` only.

**Why a steady-state window.** McRuer's describing-function analysis assumes a stationary stick spectrum. The first `onsetS + ε` seconds are non-stationary (disturbance is ramping, operator is finding the task). Including them biases the spectral estimate. The ε = 5 s allowance comes from pilot data showing that operator stick activity has typically converged to its session-stable level within 5 s of full-amplitude disturbance. This windowing is applied derive-on-read, as a frame filter inside `computeRegulatorSpectralMetrics` — `t >= warmupS` and `trackingStatus === 'running'`, nothing else (`regulatorSpectralMetrics.ts:120-124`; there is no `taskPhase` predicate) — it is not a property of what gets persisted; the pre-warmup frames are stored and available, just excluded from this computation. The default `warmupS` is `STEADY_STATE_WARMUP_S = onsetS + 5`, i.e. 9 s for the default scenario (`regulatorSpectralMetrics.ts:34`).

### 3.1 The decomposition

The stick signal `u(t)` on the steady-state window is decomposed into two power components:

```
P_total(u)      = ∫ |U(f)|² df              ≈ CE_ss / T_ss   (Parseval)
P_coherent(u)   = Σᵢ |U(fᵢ)|²               (power at disturbance frequencies)
P_remnant(u)    = P_total(u) − P_coherent(u) (power elsewhere)
```

Where `U(f)` is the discrete Fourier transform of `u(t)` over the steady-state window (per-axis, then combined across axes as implemented — see §3.5), and `CE_ss` is stick energy computed over that same steady-state window — distinct from the whole-window `CE` in §2, which is not windowed to `t ≥ t_warmup`.

**Interpretation.**
- `P_coherent` is stick activity at the exact frequencies the disturbance is putting energy into. By construction, this is the only stick activity that *can* be a response to the disturbance — at any other frequency, by orthogonality of sines, the stick is not cancelling the disturbance.
- `P_remnant` is everything else: tremor, internal noise, anticipatory dither, attention slips. In McRuer's framework this is the "pilot remnant" term — the part not modelled by the linear describing function.

### 3.2 CCF — the replacement metric

**Coherent control fraction (CCF)**:

```
CCF = P_coherent(u) / P_total(u)            ∈ [0, 1]
```

This is the **redesigned ECS**, shipped as CCF — the name distinguishes it from the retired ECS metric. It satisfies the user's intent — it is the fraction of pilot effort that is directed at the disturbance rather than wasted on remnant — and it has the following properties:

- **Bounded [0, 1]**. Dimensionless. Directly interpretable as a percentage.
- **Sample-rate invariant**. FFT power normalisation cancels `dt`.
- **Symmetric**. There is no asymmetric thresholding to introduce sample-rate-dependent bias.
- **McRuer-aligned**. The numerator and denominator are exactly the two terms McRuer's coherence analysis decomposes the pilot signal into.
- **Empirically falsifiable**. A passive participant (no stick activity) gives `CCF = 0/0`, reported as `null`. A purely-noise participant (uniform-spectrum stick) gives `CCF ≈ N / (T_ss · f_Nyquist)` — a small constant, not zero. The expected value under random behaviour is computable.

### 3.3 Sign correctness — directional coherence

CCF tells you what fraction of stick effort is at disturbance frequencies, but not whether the stick is **opposing** or **driving** the disturbance. For that, compute the cross-spectrum at each disturbance frequency:

```
Φ_ud(fᵢ) = U(fᵢ) · D*(fᵢ)                  (cross-spectrum at fᵢ)
```

The pilot is anti-phase to the disturbance (correcting) when the phase difference θ is near π. Define **directional coherence** per frequency (corrected 2026-05-23: the earlier `cos(θ − π)` form was inverted — it scored a correcting pilot 0 and a driving pilot 1; the implementation in `regulatorSpectralMetrics.ts` uses the form below):

```
θᵢ = arg( U(fᵢ) / D(fᵢ) )                   (phase difference at fᵢ)
ψᵢ = ½ · (1 − cos θᵢ)                        ∈ [0, 1]   (1 at θ = π = anti-phase = correcting; 0 at θ = 0 = driving)
```

Then the **corrective coherent fraction**:

```
CCF_corrective = ( Σᵢ ψᵢ · |U(fᵢ)|² ) / P_total(u)    ∈ [0, 1]
```

This down-weights any coherent power that is in-phase with the disturbance (i.e. driving it). For a well-behaved participant, `CCF_corrective ≈ CCF`. For a participant who is fighting the wrong direction at one or more frequencies, `CCF_corrective < CCF` and the difference is diagnostic.

Reporting recommendation: report both. `CCF` is the headline number (efficient pilot effort); `CCF_corrective` is the integrity check.

### 3.4 Disturbance rejection ratio — independent validation

CCF is computed from `u(t)` and the known `d(t)`. A complementary metric is computed from `e(t)` alone (no pilot model needed):

```
DRR = 1 − Σᵢ (|E_pitch(fᵢ)|² + |E_roll(fᵢ)|²) / ( Σᵢ (|D_pitch(fᵢ)|² + |D_roll(fᵢ)|²) / (2πfᵢ)² )
```

where the sum runs over the **active disturbance frequencies only** (`fᵢ ∈ activeFreqsHz`, the grid bins Goertzel-detected as carrying disturbance power) — not integrated over the full spectrum (`regulatorSpectralMetrics.ts:179-186`). Broadband/remnant error power (error energy away from the disturbance frequencies — tremor, drift, noise) is deliberately excluded from both the numerator and the denominator; DRR is a rejection-at-the-forcing-frequencies measure, not a total-error measure. RMSE (§4) is the total-error counterpart.

`DRR = 1` means perfect rejection (zero error at the disturbance frequencies). `DRR = 0` means the pilot's behaviour gives the same error at those frequencies as no pilot at all. `DRR < 0` means the pilot is making things actively worse.

DRR and CCF triangulate the same underlying construct from opposite ends — CCF from the stick side, DRR from the error side. A study finding where both metrics agree is more defensible than one metric alone.

### 3.5 Combining stick axes

The **TS runtime** computes only the **combined** `ccf` — there is no `ccfPitch`/`ccfRoll` in `regulatorSpectralMetrics.ts`. `:149-155` implements the total-power-weighted combination: coherent power and total power are each summed across the two stick axes first, then divided —

```
ccf = (P_coh_x + P_coh_y) / (P_tot_x + P_tot_y)
```

— which differs from averaging two independent per-axis ratios (`(CCF_x + CCF_y) / 2`) whenever one axis carries more stick power than the other.

The code's axes are `stickX`/`stickY`, not pitch/roll channels. The stickX↔roll / stickY↔pitch mapping is applied in exactly one place in the TS runtime: inside `ccfCorrective`, where each stick axis is compared against the disturbance rate on its paired attitude channel (`regulatorSpectralMetrics.ts:158-165`: "Roll disturbance ↔ stickX, pitch disturbance ↔ stickY"). Plain `ccf` and `drr` combine both axes without regard to that mapping.

**Per-axis read-out.** `ccfPitch`, `ccfRoll`, `drrPitch`, `drrRoll` exist — computed at read time in the **Python report layer** (`docs/reports/generate_participant_report.py:206-231`, using the same `stickX`↔roll / `stickY`↔pitch mapping), not in the TS runtime. This is the read-out for the deliberate axis-gain manipulation (pitch `K_PITCH = 15 °/s` vs roll `K_ROLL = 20 °/s` per unit stick; [ADR 0026](../../adr/0026-regulator-axis-gain-manipulation.md)). Because disturbance-rejection error is gain-neutral under the crossover model while the operator's remnant is amplified by the controlled-element gain, the pre-specified prediction is `CCF_roll < CCF_pitch` (and `DRR_roll < DRR_pitch`) at approximately equal per-axis stick RMS — a control-behaviour signature held distinct from secondary-task interference. **Open item**: per-axis values are computed in the Python report layer and surfaced by its outputs — the participant report (`generate_participant_report.py`), the participant CSV export (`export_participant_csv.py:69-70`, `ccf_pitch`/`ccf_roll`/`drr_pitch`/`drr_roll` columns), and the cohort report (`cohort_report.py:746-752`, tabulated per modality × load). What's open is exposing per-axis stick RMS and CCF/DRR in the **TS runtime** and the **TS cohort export** (`metricsExport.ts`, §5).

### 3.6 What was given up by switching

The old `dcContrib`/`ECS` formulation had one property the new metric does not: it was computable **online**, frame by frame, with no FFT. The replacement needs a window of stick data and an FFT, so a true per-frame ECS reading is not available — and the live per-frame ECS chip was dropped (ADR 0023).

As built, the live researcher HUD shows `rmse` (time-weighted, running) and `stickRms` (running stick RMS) — no ECS/CCF field — updated on a 0.25 s throttle (`usePrimaryControlTask.ts:444-453`). CCF, CCF_corrective, and DRR are **not** shown live; they are derive-on-read on the results pages, computed once from the persisted tracking samples for that session. They are **never persisted** — there is no `RegulatorWindowMetrics`-shaped payload written at `execution_commit` time; every read recomputes them from raw frames.

---

## 4. RMSE — time-weighted

`updateMetrics` accumulates the error-squared-second sum every running frame, time-weighted by `dt`, from the first frame of the session — no warmup exclusion (same accumulator, same window as §2's `CE`):

```
ESS  = Σ_n ‖e(t_n)‖² · dt_n        (error-squared-second sum, whole window)
RMSE = √( ESS / T_active )
NRMSE = RMSE / e_normaliser
```

As built, `e_normaliser` is the exported `DEFAULT_ERROR_NORMALISER_DEG = 90` (`primaryControl.ts:170`). `updateMetrics` accepts an optional `errorNormaliserDeg` argument that would override it per call (`primaryControl.ts:370,385`), but no scenario field feeds that argument, and the committed `nrmseFinal` (computed at session end in `usePrimaryControlTask.ts`, not inside `updateMetrics`) divides by the module constant directly. Every session today is normalised against 90°. A per-scenario normaliser is an open follow-up (§6).

---

## 5. Data pipeline

### 5.1 Sampling — what goes into one tracking row

The frame-loop driver (`TrackingTask` component, ~60 Hz `requestAnimationFrame`) emits one `TrackingSample` per frame (`db.indexeddb.ts:101-136`). All of the fields the metrics in §1–§4 need are present:

| Field | Why |
| --- | --- |
| `t` | absolute session time |
| `dt` | per-frame interval |
| `pitch`, `roll` | observed attitude |
| `targetPitch`, `targetRoll` | so error can be re-derived |
| `pitchError`, `rollError` | required spectral input — read directly by `RegulatorFrameSample` for DRR (`regulatorSpectralMetrics.ts:47-48`, `:171-172`), not re-derived |
| `stickX`, `stickY` | raw stick command |
| `disturbancePitchRate`, `disturbanceRollRate` | the disturbance d(t) at this frame |
| `trackingStatus` | 'running' / 'paused' / 'stopped' for windowing |
| `taskPhase` | `TrackingPhase` — `'baseline'` / `'pre-acquisition'` / `'active-acquisition'` / `'sustained-hold'`; on regulator frames this is always `'baseline'` — the phase machine belongs to the precision-acquisition task (`primaryControl.ts:3`, `usePrimaryControlTask.ts:402`) |

`TrackingSample` also carries runtime-state fields outside the metrics above — `primaryTaskId`, `isAuto`, `sensitivity` (`db.indexeddb.ts:101-136`) — and the derived/legacy fields from the pre-ADR-0023 metrics — `rmse`, `nrmse`, `controlEffort`, `ecs`, `dcContrib`, `ceContrib`, `ecsDcSumTotal`, `ecsCeSumTotal`, `userDx`, `userDy`, `fadeFactor`, `accumulatorsActive`, `holdProgressS?`, `holdComplete?` — the latter deliberately, for back-compat with pre-Sprint-013 readers. Stripping the schema down to raw inputs and recomputing everything derivable on read (consistent with ADR 0016's "derive headers on read" stance) is an open ADR 0023 follow-up (§6), not yet done.

Storage arithmetic: a 180 s session at 60 Hz is ≈10,800 frames (the superseded 240 s / 14,400-frame figure is retired). At N=18 the redundant JSON on the still-present derived/legacy fields is the accepted cost of not yet doing the strip above; it is not a blocking storage problem at this cohort size.

### 5.2 Windowing — what data feeds each metric

For one regulator session, restating the split from §1:

```
raw frames          = tracking_samples where sessionId = S
time_domain frames  = raw frames where trackingStatus = 'running'
                      (§2, §4 — whole window from the first running frame; no warmup)
spectral frames     = raw frames where trackingStatus = 'running' AND t >= warmupS
                      (§3 — steady-state window only)
```

There is no `taskPhase` predicate in either filter — `taskPhase` is not part of the windowing logic, and on regulator frames it is always `'baseline'` (§5.1). As built, the spectral filter is implemented exactly as `trackingStatus === 'running' && t >= warmupS` inside `computeRegulatorSpectralMetrics` (`regulatorSpectralMetrics.ts:120-124`); it is a frame filter applied at read time, not a property of what gets persisted. The pre-warmup and paused/stopped rows are kept on disk (for diagnostic plots, onset-transient inspection) and available to both filters above — they are simply excluded from the spectral computation.

### 5.3 Per-window aggregation — what gets persisted

When the regulator pattern's continuous execution closes, its `execution_commit` payload (per ADR 0008) is, as built (`persistContinuousWindow.ts:95-105`):

```ts
{
  taskKind:           'regulator',
  durationS:          number,
  rmseMean:           number,
  rmseFinal:          number,
  stickRms:           number,
  stickEnergy:        number,
  controlEffortTotal: number,  // legacy (§2.2)
  ecsFinal:           number,  // legacy (§3.6)
  finalPhase:         TrackingPhase,
}
```

CCF, CCF_corrective, and DRR are **never persisted** — there is no `RegulatorWindowMetrics`-shaped payload. Per ADR 0023 (`docs/adr/0023-mcruer-aligned-control-metrics.md:52-57`), they are computed derive-on-read from the persisted `tracking_samples`, independently on the results pages and again at cohort export, which keeps the metric definition reversible and avoids JS-vs-analysis-tool drift.

**Quality gate.** The derive-on-read spectral computation estimates frame-interval jitter as `IQR(dt) / median(dt)` (`estimateSampleRate`, `spectralAnalysis.ts:107-141`) and rejects the window when that jitter exceeds `maxJitterCoV`, default **0.5** (`regulatorSpectralMetrics.ts:78-113`) — this replaced an earlier 0.10 std/mean coefficient-of-variation threshold that spurious-rejected real sessions with a handful of capped long frames. A rejected window returns `ccf`/`ccfCorrective`/`drr` as `null` with `reason: "frame_rate_unstable"`. Independently, the cohort export blanks the `ccf`/`ccfCorrective`/`drr` cells outright whenever the session's `droppedFrames > 0` (ADR 0029; `metricsExport.ts:349-353,382-384`) — any tracking loss invalidates the spectral metrics because CCF/CCF_corrective/DRR need contiguous windows, regardless of whether the remaining frames' jitter passed the gate above.

### 5.4 Compute step — where the FFT runs

What shipped is a targeted Goertzel-per-bin DFT over the disturbance frequencies (7–10 bins), computed in JavaScript at **read** time — on the results pages and again at cohort export — not at `execution_commit` time. No FFT library is used and nothing spectral is persisted; every read recomputes from the raw `tracking_samples` for that session (`spectralAnalysis.ts`, `regulatorSpectralMetrics.ts`).

### 5.5 Analysis — what the R/Python script does

The canonical cohort-export column list is [databook.md §6.1](databook.md#61-session-level-cohort-table); it is not duplicated here. The columns this document's metrics map onto: `rmseMean`, `nrmseFinal`, `stickRms`, `stickEnergy` (time-domain, §2/§4); `ccf`, `ccfCorrective`, `drr` (spectral, §3 — blanked to empty whenever `droppedFrames > 0`, ADR 0029); `droppedFrames`, `droppedFraction` (the quality gate itself, §5.3).

An earlier draft of the Methods chapter specified a mixed-effects analysis over the 2 (load) × 3 (modality) design:

```
lmer(rmseDeg ~ load * modality + (1 | participantId), data = ...)
lmer(ccfCombined ~ load * modality + (1 | participantId), data = ...)
```

*(Note: the MSc thesis reported descriptive effect sizes and direction counts per [ADR 0036](../../adr/0036-exploratory-stance-multilens-triangulation.md); journal analyses may apply formal mixed-effects / RM-ANOVA models over this same 2 × 3 within-subject DV structure.)*

CCF and RMSE are independent dependent variables — a high-CCF participant can still have high RMSE if their loop gain is low, and a low-CCF participant can have low RMSE if their remnant happens to average out. Reporting both gives the reader the workload-efficiency and the workload-outcome separately, which is the Wickens-MRT prediction structure ("interference reduces *both* output performance and operator efficiency").

The within-condition rank-order interpretation of CCF and DRR should be the same: harder modality → lower CCF (more remnant, less coherent effort) and lower DRR (worse rejection). Disagreement between the two within a condition is diagnostic of a specific operator failure mode and is worth a paragraph in the Discussion.

---

## 6. Status and open follow-ups

Implemented (Sprint 013, ADR 0023): dt per frame; time-weighted RMSE/NRMSE; stick energy/RMS;
CCF, CCF_corrective, DRR derive-on-read; legacy metrics exported as `*_legacy` columns
(unconditional — no flag).

Open follow-ups:

- Strip derived/legacy fields from `TrackingSample` (raw inputs only) — open ADR 0023 follow-up.
- Retire the `*_legacy` export columns once the legacy-comparability window closes.
- Scenario-level `errorNormaliserDeg` (updateMetrics accepts it; no scenario field or caller yet).
- Per-axis CCF/DRR are computed today only in the Python report layer (`generate_participant_report.py`); expose them in the TS runtime / cohort export (§3.5).

---

## 7. Open questions

These do not block the redesign but should be answered before the thesis Defence:

- **CCF baseline under no-disturbance**: with `disturbance = OFF`, the operator's stick remnant has no preferred frequencies. CCF on the standard 7-frequency grid will be ≈ 7/(N_frames/2) — a tiny positive number. Worth pinning a baseline-condition value as the "noise floor" for CCF interpretation.
- **Windowing inside the steady-state window**: should `CCF` be computed on the whole steady-state window, or on rolling sub-windows that are averaged? Sub-windowing reduces variance but trades off frequency resolution for low frequencies (f₁ = 0.017 Hz has a 60 s period; a 30 s sub-window cannot resolve it). Default: whole window.
- **FFT windowing function**: rectangular vs Hann vs flat-top. For closely-spaced disturbance bins with the chosen grid, leakage between bins is negligible and rectangular is fine. Flagging in case a future grid uses closer spacing.
- **Combining `droppedFrames > 0` sessions with full sessions**: as built this is not a weighting question — the cohort export blanks a session's `ccf`/`ccfCorrective`/`drr` cells outright whenever `droppedFrames > 0` (ADR 0029), and the descriptive analysis (ADR 0036) excludes sessions that fail a quality gate rather than down-weighting them. Open question: is the current gate too coarse — should a session that lost one frame at t = 178 s (outside the steady-state spectral window) really be treated the same as one that lost frames throughout the window?

These belong in the thesis Limitations section and in the cohort-export documentation.
