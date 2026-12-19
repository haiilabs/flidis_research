/**
 * McRuer-aligned spectral metrics for the regulator task, computed
 * derive-on-read from persisted tracking samples (ADR 0023). No FFT-of-2,
 * no resampling — a targeted Goertzel at the disturbance frequencies (which
 * are detected from the persisted disturbance-rate signal, so this needs no
 * seed or preset).
 *
 *   CCF  — coherent control fraction: share of stick power at the disturbance
 *          frequencies. The redesigned "ECS".
 *   CCF_corrective — CCF down-weighted by phase, so stick power that drives
 *          the disturbance (in-phase) rather than opposing it doesn't count.
 *   DRR  — disturbance rejection ratio: error-side cross-check, 1 − error
 *          power / predicted open-loop error power.
 *
 * See docs/platform/reference/control-metrics.md §3 for the derivations.
 */

import { FREQUENCY_GRID_HZ, DEFAULT_REGULATOR_TASK } from './primaryControl';
import {
  goertzel,
  coherentPowerFraction,
  totalSpectralPower,
  estimateSampleRate,
  type GoertzelBin,
} from './spectralAnalysis';

/** Post-onset stabilisation allowance (seconds) added to disturbance onset. */
export const POST_ONSET_SETTLE_S = 5;

/**
 * Default steady-state warmup (seconds) for the derive-on-read spectral metrics:
 * the disturbance onset ramp plus a 5 s settle, per control-metrics.md §1/§2.3.
 * Excluding it keeps the Goertzel estimate stationary. Callers that compute
 * over the full trial window should pass `steadyStateWarmupS(session.summary?.disturbanceOnsetT)`
 * (or this default when onset metadata is unavailable) as `options.warmupS`.
 * The function default stays 0 so synthetic-signal tests (t≈0) aren't filtered out.
 */
export const STEADY_STATE_WARMUP_S = DEFAULT_REGULATOR_TASK.disturbanceOnsetS + POST_ONSET_SETTLE_S;

/**
 * Derive per-session spectral steady-state warmup (seconds) from a session's
 * recorded `disturbanceOnsetT` (onset completion time), falling back to the
 * canonical default when absent or non-finite.
 */
export function steadyStateWarmupS(disturbanceOnsetT?: number | null): number {
  const onset = typeof disturbanceOnsetT === 'number' && Number.isFinite(disturbanceOnsetT) && disturbanceOnsetT >= 0
    ? disturbanceOnsetT
    : DEFAULT_REGULATOR_TASK.disturbanceOnsetS;
  return onset + POST_ONSET_SETTLE_S;
}

/**
 * Minimal per-frame shape the spectral metrics need (a subset of
 * TrackingSample). Disturbance rates are optional because TrackingSample
 * leaves them undefined on non-regulator frames; they coerce to 0.
 */
export interface RegulatorFrameSample {
  t:                     number;
  stickX:                number;
  stickY:                number;
  disturbancePitchRate?: number;
  disturbanceRollRate?:  number;
  pitchError:            number;
  rollError:             number;
  /** Frame status; non-'running' frames (paused/auto) are dropped from the
   *  steady-state window per control-metrics.md §5.2. Optional so synthetic
   *  test signals (no status) are kept. */
  trackingStatus?:       string;
}

export interface RegulatorSpectralMetrics {
  /** Number of steady-state frames used. */
  framesUsed:     number;
  /** Estimated sample rate (Hz) of the steady-state window. */
  sampleRateHz:   number;
  /** Coefficient of variation of the frame interval. > `maxJitterCoV` (default 0.5) → spectral metrics unreliable. */
  dtJitterCoV:    number;
  /** Disturbance frequencies detected as active (Hz). */
  activeFreqsHz:  number[];
  /** Coherent control fraction (combined axes), [0,1] or null if unreliable / no power. */
  ccf:            number | null;
  /** Phase-aware corrective coherent fraction, [0,1] or null. */
  ccfCorrective:  number | null;
  /** Disturbance rejection ratio, (-inf, 1] or null. */
  drr:            number | null;
  /** Reason the spectral metrics are null, when applicable. */
  reason?:        'insufficient_frames' | 'frame_rate_unstable' | 'no_disturbance';
}

export interface RegulatorSpectralOptions {
  /** Exclude frames before this session time (the onset + stabilisation window). Default 0. */
  warmupS?:        number;
  /**
   * Max frame-interval jitter (IQR(dt)/median(dt), see estimateSampleRate)
   * before the spectral estimate is treated as unreliable. Default 0.5 — solid
   * 60 Hz rAF capture sits near 0 even with sparse dropped frames (the IQR
   * ignores the tails); a persistently irregular cadence spreads the middle 50 %
   * well past this. (Was 0.10 against a mean/std CoV, which spurious-rejected
   * real sessions that had a few capped frames.)
   */
  maxJitterCoV?:   number;
  /** Min frames required to attempt the analysis. Default 64. */
  minFrames?:      number;
  /** Power threshold (relative to the strongest bin) for a disturbance frequency to count as active. Default 0.01. */
  activeThreshold?: number;
}

const NULL_RESULT = (
  reason: NonNullable<RegulatorSpectralMetrics['reason']>,
  framesUsed: number,
  sampleRateHz = 0,
  dtJitterCoV = 0,
): RegulatorSpectralMetrics => ({
  framesUsed,
  sampleRateHz,
  dtJitterCoV,
  activeFreqsHz: [],
  ccf: null,
  ccfCorrective: null,
  drr: null,
  reason,
});

export function computeRegulatorSpectralMetrics(
  samples: readonly RegulatorFrameSample[],
  options: RegulatorSpectralOptions = {},
): RegulatorSpectralMetrics {
  const warmupS = options.warmupS ?? 0;
  const maxJitterCoV = options.maxJitterCoV ?? 0.5;
  const minFrames = options.minFrames ?? 64;
  const activeThreshold = options.activeThreshold ?? 0.01;

  // Steady-state window: after the onset+settle warmup, and only frames the
  // operator was actively controlling (drop paused/auto frames so a pause
  // can't inject a multi-second gap into the Goertzel's sample-rate estimate).
  const window = samples.filter(s =>
    Number.isFinite(s.t)
    && s.t >= warmupS
    && (s.trackingStatus === undefined || s.trackingStatus === 'running'),
  );
  if (window.length < minFrames) return NULL_RESULT('insufficient_frames', window.length);

  const times = window.map(s => s.t);
  const { sampleRateHz, jitterCoV } = estimateSampleRate(times);
  if (sampleRateHz <= 0) return NULL_RESULT('frame_rate_unstable', window.length, 0, jitterCoV);
  if (jitterCoV > maxJitterCoV) {
    return NULL_RESULT('frame_rate_unstable', window.length, sampleRateHz, jitterCoV);
  }

  // Detect which grid frequencies the disturbance actually injects power at,
  // from the persisted disturbance-rate signal (auto-distinguishes low/high
  // presets without needing the seed/preset).
  const dPitch = window.map(s => s.disturbancePitchRate ?? 0);
  const dRoll  = window.map(s => s.disturbanceRollRate ?? 0);
  const gridBinsPitch = FREQUENCY_GRID_HZ.map(f => goertzel(dPitch, sampleRateHz, f));
  const gridBinsRoll  = FREQUENCY_GRID_HZ.map(f => goertzel(dRoll,  sampleRateHz, f));
  const gridPower = FREQUENCY_GRID_HZ.map((_, i) => gridBinsPitch[i].power + gridBinsRoll[i].power);
  const maxGridPower = Math.max(...gridPower);
  if (maxGridPower <= 0) return NULL_RESULT('no_disturbance', window.length, sampleRateHz, jitterCoV);
  const activeFreqsHz = FREQUENCY_GRID_HZ.filter((_, i) => gridPower[i] >= activeThreshold * maxGridPower);

  // ── CCF: stick power at disturbance freqs / total stick power (both axes) ──
  const stickX = window.map(s => s.stickX);
  const stickY = window.map(s => s.stickY);
  const ccfX = coherentPowerFraction(stickX, sampleRateHz, activeFreqsHz);
  const ccfY = coherentPowerFraction(stickY, sampleRateHz, activeFreqsHz);
  const totalStickPower = ccfX.totalPower + ccfY.totalPower;
  const coherentStickPower = ccfX.coherentPower + ccfY.coherentPower;
  const ccf = totalStickPower > 0
    ? clamp01(coherentStickPower / totalStickPower)
    : null;

  // ── CCF_corrective: weight coherent power by phase opposition to disturbance ──
  // Roll disturbance ↔ stickX, pitch disturbance ↔ stickY (rate-plant axis map).
  const ccfCorrective = totalStickPower > 0
    ? clamp01(
        (correctivePower(stickX, dRoll, sampleRateHz, activeFreqsHz)
          + correctivePower(stickY, dPitch, sampleRateHz, activeFreqsHz))
        / totalStickPower,
      )
    : null;

  // ── DRR: 1 − error power / predicted open-loop error power ──
  // Open-loop error from a rate disturbance through the integrator plant:
  // E_ol(f) = D(f) / (2π f). Compare actual error power to that prediction
  // at the active frequencies.
  const ePitch = window.map(s => s.pitchError);
  const eRoll  = window.map(s => s.rollError);
  // Both terms use the same two-sided goertzel().power, so DRR is a
  // self-consistent ratio — any one-sided folding factor would cancel. (DRR
  // need not share CCF's one-sided convention; each metric is internally
  // consistent.)
  let baselineErrPower = 0;
  let actualErrPower = 0;
  for (const f of activeFreqsHz) {
    const w = 2 * Math.PI * f;
    if (w <= 0) continue;
    const dP = goertzel(dPitch, sampleRateHz, f).power;
    const dR = goertzel(dRoll,  sampleRateHz, f).power;
    baselineErrPower += (dP + dR) / (w * w);
    actualErrPower += goertzel(ePitch, sampleRateHz, f).power + goertzel(eRoll, sampleRateHz, f).power;
  }
  const drr = baselineErrPower > 0 ? 1 - actualErrPower / baselineErrPower : null;

  return {
    framesUsed: window.length,
    sampleRateHz,
    dtJitterCoV: jitterCoV,
    activeFreqsHz,
    ccf,
    ccfCorrective,
    drr,
  };
}

/**
 * Coherent power of `signal` at `freqs` that opposes `reference` (anti-phase).
 * Each frequency's |U(f)|² is scaled by ψ = ½(1 − cos Δφ), which is 1 at exact
 * anti-phase (Δφ = π → stick opposes the disturbance: correcting) and 0
 * in-phase (Δφ = 0 → stick drives the disturbance). To cancel a rate
 * disturbance dθ/dt = u + d the operator needs u = −d, i.e. Δφ = π. One-sided (×2).
 */
function correctivePower(
  signal:    readonly number[],
  reference: readonly number[],
  fs:        number,
  freqs:     readonly number[],
): number {
  let total = 0;
  for (const f of freqs) {
    const u = goertzel(signal, fs, f);
    const d = goertzel(reference, fs, f);
    const phaseDiff = phaseOf(u) - phaseOf(d);
    const psi = 0.5 * (1 - Math.cos(phaseDiff));
    total += 2 * u.power * psi;
  }
  return total;
}

function phaseOf(bin: GoertzelBin): number {
  return Math.atan2(bin.imag, bin.real);
}

function clamp01(x: number): number {
  if (!Number.isFinite(x)) return 0;
  return Math.min(1, Math.max(0, x));
}

/** Re-export so callers can compute total power without importing two modules. */
export { totalSpectralPower };
