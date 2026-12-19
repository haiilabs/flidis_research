/**
 * Targeted spectral analysis for the McRuer-aligned control metrics
 * (ADR 0023 / docs/platform/reference/control-metrics.md). The regulator disturbance is a sum
 * of sines at a small set of known frequencies, so we only need the DFT
 * magnitude at those frequencies — a per-frequency Goertzel is O(N·K) and
 * avoids a full FFT and any resampling-to-power-of-two.
 *
 * Pure functions over Float64-style arrays; no DOM, no React. Tested against
 * hand-computed DFT values and analytic Parseval identities.
 */

export interface GoertzelBin {
  frequencyHz: number;
  /** Real part of the (two-sided) DFT coefficient X(f) = Σ x[n] e^{-j2π f n / fs}. */
  real:        number;
  imag:        number;
  /** |X(f)|² — two-sided squared magnitude at this frequency. */
  power:       number;
}

/**
 * Goertzel estimate of the DFT coefficient at `targetHz` for a uniformly
 * sampled real signal. Works for non-integer bins (it evaluates the DTFT at
 * the exact frequency); spectral leakage applies when the frequency is not an
 * exact DFT bin of the window.
 */
export function goertzel(
  samples:      readonly number[],
  sampleRateHz: number,
  targetHz:     number,
): GoertzelBin {
  const N = samples.length;
  const omega = (2 * Math.PI * targetHz) / sampleRateHz;
  const coeff = 2 * Math.cos(omega);
  let s1 = 0;
  let s2 = 0;
  for (let n = 0; n < N; n += 1) {
    const s0 = samples[n] + coeff * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  const real = s1 - s2 * Math.cos(omega);
  const imag = s2 * Math.sin(omega);
  return { frequencyHz: targetHz, real, imag, power: real * real + imag * imag };
}

export function multiBinGoertzel(
  samples:      readonly number[],
  sampleRateHz: number,
  targetsHz:    readonly number[],
): GoertzelBin[] {
  return targetsHz.map(f => goertzel(samples, sampleRateHz, f));
}

/**
 * Total spectral power via Parseval, in the two-sided DFT convention used by
 * `goertzel` (no 1/N scaling): Σ_k |X_k|² = N · Σ_n x_n². Computing it in the
 * time domain is exact and cheap, and keeps it comparable to the Goertzel
 * bin powers.
 */
export function totalSpectralPower(samples: readonly number[]): number {
  let sumSq = 0;
  for (const x of samples) sumSq += x * x;
  return samples.length * sumSq;
}

/**
 * One-sided power at a real frequency: folds the negative-frequency twin so a
 * pure cosine at `targetHz` accounts for its full energy. Equals 2·|X(f)|²
 * for f away from DC / Nyquist.
 */
export function oneSidedPower(bin: GoertzelBin): number {
  return 2 * bin.power;
}

export interface CoherentFractionResult {
  /** Σ one-sided power at the target frequencies. */
  coherentPower: number;
  /** Parseval total power of the signal. */
  totalPower:    number;
  /** coherentPower / totalPower, clamped to [0, 1]. NaN when the signal has no power. */
  fraction:      number;
}

/**
 * Coherent control fraction: the share of a signal's power that sits at the
 * target (disturbance) frequencies. CCF for the McRuer redesign. Clamped to
 * [0, 1]; spectral leakage at non-bin frequencies can otherwise push the raw
 * ratio slightly past 1.
 */
export function coherentPowerFraction(
  samples:      readonly number[],
  sampleRateHz: number,
  targetsHz:    readonly number[],
): CoherentFractionResult {
  const totalPower = totalSpectralPower(samples);
  const bins = multiBinGoertzel(samples, sampleRateHz, targetsHz);
  let coherentPower = 0;
  for (const bin of bins) coherentPower += oneSidedPower(bin);
  const fraction = totalPower > 0
    ? Math.min(1, Math.max(0, coherentPower / totalPower))
    : NaN;
  return { coherentPower, totalPower, fraction };
}

/**
 * Estimate a uniform sample rate (Hz) and its jitter from a monotonically
 * increasing time vector (seconds), ROBUSTLY — the rate is `1 / median(dt)` and
 * `jitterCoV` is `IQR(dt) / median(dt)` (inter-quartile range over the median).
 *
 * Real `requestAnimationFrame` capture is ~uniform but sprinkled with the odd
 * long frame (GC, tab blur; our loop also caps dt at 0.1 s). A mean/std CoV lets
 * a handful of those outliers blow past the "too irregular" threshold even when
 * the bulk of frames are a clean 60 Hz. The IQR ignores the sparse tails (the
 * outliers sit beyond Q3), so a genuinely uniform stream with a few dropped
 * frames reads as low-jitter — but a persistently irregular stream (a large
 * fraction of long frames, e.g. an alternating cadence) still spreads the middle
 * 50 % and reads high. `meanDtS` is the arithmetic mean (informational).
 */
export function estimateSampleRate(times: readonly number[]): {
  sampleRateHz: number;
  meanDtS:      number;
  jitterCoV:    number;
} {
  if (times.length < 2) return { sampleRateHz: 0, meanDtS: 0, jitterCoV: 0 };
  const deltas: number[] = [];
  for (let i = 1; i < times.length; i += 1) {
    const dt = times[i] - times[i - 1];
    if (dt > 0) deltas.push(dt);
  }
  if (deltas.length === 0) return { sampleRateHz: 0, meanDtS: 0, jitterCoV: 0 };
  const mean = deltas.reduce((a, b) => a + b, 0) / deltas.length;
  const sorted = deltas.slice().sort((a, b) => a - b);
  const med = quantile(sorted, 0.5);
  const iqr = quantile(sorted, 0.75) - quantile(sorted, 0.25);
  return {
    sampleRateHz: med > 0 ? 1 / med : 0,
    meanDtS:      mean,
    jitterCoV:    med > 0 ? iqr / med : 0,
  };
}

/** Linear-interpolated quantile of a pre-sorted array. Returns 0 when empty. */
function quantile(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}
