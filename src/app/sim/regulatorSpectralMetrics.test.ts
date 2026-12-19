import { describe, expect, it } from 'vitest';
import {
  computeRegulatorSpectralMetrics,
  steadyStateWarmupS,
  STEADY_STATE_WARMUP_S,
  type RegulatorFrameSample,
} from './regulatorSpectralMetrics';

const FS = 60;
const FREQ = 0.317; // a frequency present in FREQUENCY_GRID_HZ
const AMP = 1;

/**
 * Build a synthetic regulator window. Disturbance is a pitch-axis cosine at a
 * grid frequency; stickY either cancels it (correct), adds to it (drive), or
 * is absent (passive). pitchError is the integral of the net rate through the
 * unit-gain integrator plant (dθ/dt = stickY + disturbancePitchRate).
 */
function buildWindow(stickMode: 'correct' | 'drive' | 'passive', durationS = 100): RegulatorFrameSample[] {
  const dt = 1 / FS;
  const n = Math.round(durationS * FS);
  const frames: RegulatorFrameSample[] = [];
  let pitchError = 0;
  for (let i = 0; i < n; i += 1) {
    const t = i * dt;
    const dPitch = AMP * Math.cos(2 * Math.PI * FREQ * t);
    const stickY =
      stickMode === 'correct' ? -dPitch :
      stickMode === 'drive'   ?  dPitch :
      0;
    const netRate = stickY + dPitch;
    pitchError += netRate * dt;
    frames.push({
      t,
      stickX: 0,
      stickY,
      disturbancePitchRate: dPitch,
      disturbanceRollRate:  0,
      pitchError,
      rollError: 0,
    });
  }
  return frames;
}

describe('computeRegulatorSpectralMetrics', () => {
  it('detects the active disturbance frequency from the persisted signal', () => {
    const m = computeRegulatorSpectralMetrics(buildWindow('passive'));
    expect(m.activeFreqsHz).toContain(FREQ);
    // Only the injected frequency should be active (others ~0 power).
    expect(m.activeFreqsHz).toHaveLength(1);
  });

  it('correcting stick: high CCF, high corrective fraction, strong rejection', () => {
    const m = computeRegulatorSpectralMetrics(buildWindow('correct'));
    expect(m.ccf).not.toBeNull();
    expect(m.ccf!).toBeGreaterThan(0.9);
    expect(m.ccfCorrective!).toBeGreaterThan(0.9);
    expect(m.drr!).toBeGreaterThan(0.9); // error nearly cancelled
  });

  it('driving stick: high CCF but near-zero corrective fraction and negative rejection', () => {
    const m = computeRegulatorSpectralMetrics(buildWindow('drive'));
    expect(m.ccf!).toBeGreaterThan(0.9);       // all stick power is at the disturbance freq
    expect(m.ccfCorrective!).toBeLessThan(0.1); // but in-phase, so not corrective
    expect(m.drr!).toBeLessThan(0);             // error made worse than open-loop
  });

  it('passive pilot: no stick power (CCF null), rejection near zero', () => {
    const m = computeRegulatorSpectralMetrics(buildWindow('passive'));
    expect(m.ccf).toBeNull();                   // no stick energy to apportion
    expect(Math.abs(m.drr!)).toBeLessThan(0.05); // error ≈ open-loop prediction
  });

  it('flags insufficient frames', () => {
    const m = computeRegulatorSpectralMetrics(buildWindow('correct', 0.5));
    expect(m.ccf).toBeNull();
    expect(m.reason).toBe('insufficient_frames');
  });

  it('flags an unstable frame rate', () => {
    // Rebuild the time vector with alternating 5 ms / 50 ms gaps — all
    // positive but highly irregular (CoV well above the 0.10 threshold).
    const base = buildWindow('correct');
    let t = 0;
    const jittered = base.map((f, i) => {
      const next = { ...f, t };
      t += i % 2 === 0 ? 0.005 : 0.05;
      return next;
    });
    const m = computeRegulatorSpectralMetrics(jittered);
    expect(m.ccf).toBeNull();
    expect(m.reason).toBe('frame_rate_unstable');
  });

  it('tolerates sparse dropped frames (real rAF capture is not perfectly uniform)', () => {
    // A clean correcting window, but every 30th frame is stretched to a capped
    // 0.1 s gap — the kind of sparse jitter real 60 Hz rAF capture produces. The
    // robust (IQR-based) jitter gate must not spurious-reject this.
    const base = buildWindow('correct');
    let t = 0;
    const jittered = base.map((f, i) => {
      const next = { ...f, t };
      t += i % 30 === 0 ? 0.1 : 1 / FS;
      return next;
    });
    const m = computeRegulatorSpectralMetrics(jittered);
    expect(m.reason).toBeUndefined();
    expect(m.ccf).not.toBeNull();
  });

  it('excludes the warmup window', () => {
    const full = buildWindow('correct', 100);
    const m = computeRegulatorSpectralMetrics(full, { warmupS: 10 });
    // Frames before t=10 dropped: 100s * 60Hz - 10s*60Hz = 5400 frames.
    expect(m.framesUsed).toBe(5400);
  });

  it('derives per-session warmup as onset + 5 s with default fallback', () => {
    expect(steadyStateWarmupS()).toBe(STEADY_STATE_WARMUP_S);
    expect(steadyStateWarmupS(null)).toBe(9);
    expect(steadyStateWarmupS(8)).toBe(13);
    expect(steadyStateWarmupS(0)).toBe(5);
  });
});
