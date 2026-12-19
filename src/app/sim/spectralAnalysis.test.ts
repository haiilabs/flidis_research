import { describe, expect, it } from 'vitest';
import {
  goertzel,
  totalSpectralPower,
  coherentPowerFraction,
  estimateSampleRate,
} from './spectralAnalysis';

const FS = 64;
const N = 256;

function cosine(freqHz: number, n = N, fs = FS): number[] {
  return Array.from({ length: n }, (_, i) => Math.cos((2 * Math.PI * freqHz * i) / fs));
}

describe('goertzel', () => {
  it('matches the analytic DFT magnitude for a pure cosine at an exact bin', () => {
    // A length-N real cosine at a bin frequency has |X(f)| = N/2, power (N/2)^2.
    const bin = goertzel(cosine(4), FS, 4);
    expect(bin.power).toBeCloseTo((N / 2) ** 2, 2); // 16384
  });

  it('reports near-zero power at a frequency the signal does not contain', () => {
    const bin = goertzel(cosine(4), FS, 9);
    expect(bin.power).toBeLessThan(1e-6);
  });
});

describe('totalSpectralPower (Parseval)', () => {
  it('equals N * sum of squares', () => {
    const signal = [1, -2, 3, -4];
    // N * (1 + 4 + 9 + 16) = 4 * 30 = 120
    expect(totalSpectralPower(signal)).toBe(120);
  });
});

describe('coherentPowerFraction', () => {
  it('is 1 when all power sits at a single target frequency', () => {
    expect(coherentPowerFraction(cosine(4), FS, [4]).fraction).toBeCloseTo(1, 6);
  });

  it('is 0 when the target frequency carries none of the signal power', () => {
    expect(coherentPowerFraction(cosine(4), FS, [9]).fraction).toBeCloseTo(0, 6);
  });

  it('splits cleanly across two equal components', () => {
    const sum = cosine(4).map((v, i) => v + Math.cos((2 * Math.PI * 9 * i) / FS));
    expect(coherentPowerFraction(sum, FS, [4]).fraction).toBeCloseTo(0.5, 6);
    expect(coherentPowerFraction(sum, FS, [4, 9]).fraction).toBeCloseTo(1, 6);
  });

  it('returns NaN for a zero signal (no power to apportion)', () => {
    expect(coherentPowerFraction(new Array(N).fill(0), FS, [4]).fraction).toBeNaN();
  });

  it('clamps to [0, 1] under spectral leakage at a non-bin frequency', () => {
    // 4.3 Hz is not an exact bin; the raw ratio can exceed 1 from leakage.
    const result = coherentPowerFraction(cosine(4.3), FS, [4.3]);
    expect(result.fraction).toBeGreaterThanOrEqual(0);
    expect(result.fraction).toBeLessThanOrEqual(1);
  });
});

describe('estimateSampleRate', () => {
  it('recovers a uniform rate with zero jitter', () => {
    const times = Array.from({ length: 60 }, (_, i) => i / 60);
    const est = estimateSampleRate(times);
    expect(est.sampleRateHz).toBeCloseTo(60, 6);
    expect(est.jitterCoV).toBeCloseTo(0, 6);
  });

  it('reports jitter for irregular sampling', () => {
    const times = [0, 0.016, 0.05, 0.06, 0.12];
    expect(estimateSampleRate(times).jitterCoV).toBeGreaterThan(0.1);
  });

  it('shrugs off sparse outlier frames (uniform 60 Hz with a few long frames)', () => {
    // 600 frames at 1/60 s, with every 50th frame stretched to a capped 0.1 s
    // (a dropped/GC frame). IQR ignores the sparse tail → low jitter, ~60 Hz.
    const times: number[] = [0];
    for (let i = 1; i < 600; i += 1) times.push(times[i - 1] + (i % 50 === 0 ? 0.1 : 1 / 60));
    const est = estimateSampleRate(times);
    expect(est.sampleRateHz).toBeCloseTo(60, 1);
    expect(est.jitterCoV).toBeLessThan(0.1);
  });

  it('handles degenerate input', () => {
    expect(estimateSampleRate([]).sampleRateHz).toBe(0);
    expect(estimateSampleRate([1]).sampleRateHz).toBe(0);
  });
});
