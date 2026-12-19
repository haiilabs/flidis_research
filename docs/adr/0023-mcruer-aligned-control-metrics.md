# ADR 0023 — McRuer-aligned control-effort and ECS redesign

**Status:** Accepted — 2026-05-23.

## Context

The primary-control metrics shipped in Sprint 007 (`updateMetrics` in
[src/app/sim/primaryControl.ts](../../src/app/sim/primaryControl.ts)) were
authored before the thesis committed to the McRuer–Krendel crossover model
as the theoretical basis for pilot control. The 2026-05-22 codebase audit
([../audits/2026-05-22-codebase-audit.md](../audits/2026-05-22-codebase-audit.md),
findings 4.1–4.5) flagged three problems:

- **RMSE is frame-count-weighted, not time-weighted** — biased under frame-rate
  jitter.
- **Control effort uses `∫|u| dt`** — a rectified-mean "time on stick" metric
  with no Parseval-clean frequency-domain dual; not comparable to McRuer
  literature.
- **ECS = Σ max(0, Δ|e|) / controlEffort** — the numerator harvests noise
  (any downward fluctuation in error magnitude credits the operator), is
  asymmetric, and is sample-rate sensitive. It rank-orders within a condition
  but is not defensible as a control-theoretic figure of merit.

The full redesign rationale, math, and pipeline are in
[../control-metrics.md](../platform/reference/control-metrics.md).

## Decision

Replace the metric set with McRuer-aligned quantities.

**Live (per-frame, scalar) — drives the HUD and the session summary:**

- **Time-weighted RMSE**: `RMSE = √(Σ ‖e‖²·dt / Σ dt)`.
- **NRMSE**: `RMSE / errorNormaliserDeg`, where the normaliser is scenario
  config (default 90°) rather than a hardcoded constant.
- **Stick energy** `Σ ‖u‖²·dt` and **stick RMS** `√(stickEnergy / Σ dt)`.
  Stick RMS is the value the "Control Effort" HUD chip displays — the label
  stays, the underlying quantity becomes McRuer stick RMS.

**Post-window (spectral, derive-on-read) — shown on `/results` and exported:**

- **Coherent control fraction (CCF)**: power of the stick signal at the
  disturbance frequencies / total stick power. Bounded [0, 1], dimensionless,
  sample-rate invariant. The redesigned "ECS" — the fraction of pilot effort
  directed at the disturbance rather than wasted on remnant.
- **Corrective coherent fraction (CCF_corrective)**: CCF down-weighted by the
  phase alignment at each frequency, so coherent power that *drives* the
  disturbance (in-phase) doesn't count as correction.
- **Disturbance rejection ratio (DRR)**: `1 − P_error / P_error_baseline`,
  computed from the error signal — the error-side cross-check on CCF.

Spectral metrics are computed from the persisted `tracking_samples`
(`stickX/Y`, `disturbancePitchRate/RollRate`, `pitchError/rollError`, `t`)
via a targeted Goertzel DFT at the disturbance frequencies. Per ADR 0016
("derive on read"), they are not persisted in the window payload; the raw
samples are the source of truth and the analysis layer recomputes. This
keeps the metric definition reversible and avoids JS-vs-analysis-tool drift.

The legacy `ecs` / `controlEffort` fields persist on existing rows but are no
longer the headline; the cohort export carries the new metrics. A `*_legacy`
column retains the old values for one cohort of comparability.

## Consequences

- The HUD keeps two chips — `RMSE` and `Control Effort` — with McRuer
  semantics underneath; the `ECS` chip is removed (CCF/DRR are post-session).
- `/results` gains CCF / CCF_corrective / DRR per session.
- Spectral metrics require a stable-enough frame rate; a `dtJitterCoV`
  diagnostic flags windows where the FFT is unreliable.
- `errorNormaliserDeg` moves to scenario config; existing scenarios default
  to 90.
- The disturbance frequencies are fixed (`FREQUENCY_GRID_HZ`) and the per-frame
  disturbance rate is persisted, so spectral metrics need only the samples —
  no seed reconstruction.

## Alternatives considered

- **Compute spectral metrics at window close, persist in the payload.**
  Rejected for this sprint: requires the metric accumulator to retain the
  full signal history, destabilising a hot, well-tested path. Derive-on-read
  is cleaner and the raw samples are persisted anyway.
- **Keep ECS, document the caveat.** Rejected — the thesis needs a metric a
  McRuer-trained reviewer can defend, not a caveated ad-hoc ratio.
- **Full FFT (FFT-of-2 windowing).** Unnecessary — only 7–10 known
  frequencies need evaluating; Goertzel is O(N·K) and avoids resampling.

## Follow-ups

- Slim the derived fields from `TrackingSample` (audit 8.1) once nothing reads
  the legacy per-frame `ecs`/`controlEffort`.
- Pilot-block recompute: compare old vs new metrics on real data once a timed
  human pilot block exists (Sprint 011 follow-up).
