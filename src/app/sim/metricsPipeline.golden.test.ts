import { describe, expect, it } from 'vitest';

import {
  createMetricAccumulator,
  createSumOfSinesDisturbance,
  sampleDisturbance,
  updateMetrics,
} from './primaryControl';
import {
  computeRegulatorSpectralMetrics,
  type RegulatorFrameSample,
} from './regulatorSpectralMetrics';

// PLANT_CONFIG gains (useFlightPhysics): pitchRate = stickY·K_PITCH + d_pitch,
// rollRate = stickX·K_ROLL + d_roll. Duplicated here (not imported) so this
// test stays a pure sim-layer test with no React-hook module in the graph;
// useFlightPhysics.test.ts pins the real constants.
const K_PITCH = 15.0;
const K_ROLL = 20.0;

const DT = 1 / 60;
const DURATION_S = 60;
const SEED = 2026;

/**
 * Perfect-cancellation pilot: u = −d/K each frame, so the net plant rate
 * (u·K + d) is exactly 0 and the error stays 0. NOTE this is a synthetic
 * trace, not an integrated plant — we feed pitch:0/roll:0 to updateMetrics
 * each frame by construction rather than ticking the integrator. The point is
 * to pin the metrics pipeline itself against analytic invariants: zero error
 * power (RMSE = 0, DRR → 1), all stick power at the disturbance frequencies
 * (CCF → 1), and stick anti-phase w.r.t. the disturbance rate (ψ = 1 at every
 * active frequency ⇒ CCF_corrective → CCF).
 */
function simulatePerfectPilot() {
  const dist = createSumOfSinesDisturbance('low', SEED, 0 /* no onset ramp */);
  let acc = createMetricAccumulator();
  const samples: RegulatorFrameSample[] = [];
  let lastFrame: ReturnType<typeof updateMetrics>['frame'] | null = null;
  for (let i = 0; i < DURATION_S / DT; i += 1) {
    const t = i * DT;
    const d = sampleDisturbance(dist, t);
    const stickY = -d.pitch / K_PITCH;
    const stickX = -d.roll / K_ROLL;
    const out = updateMetrics(acc, {
      pitch: 0, roll: 0, targetPitch: 0, targetRoll: 0,
      stickX, stickY, dt: DT,
    });
    acc = out.next;
    lastFrame = out.frame;
    samples.push({
      t, stickX, stickY,
      disturbancePitchRate: d.pitch, disturbanceRollRate: d.roll,
      pitchError: 0, rollError: 0,
    });
  }
  return { samples, lastFrame: lastFrame! };
}

describe('golden metrics pipeline (perfect-cancellation pilot)', () => {
  const { samples, lastFrame } = simulatePerfectPilot();

  it('time-domain: zero error, finite stick effort', () => {
    expect(lastFrame.rmse).toBe(0);
    expect(lastFrame.nrmse).toBe(0);
    expect(lastFrame.stickRms).toBeGreaterThan(0);
    expect(Number.isFinite(lastFrame.stickEnergy)).toBe(true);
  });

  it('spectral: stick power is coherent, corrective, and rejection is near-total', () => {
    const m = computeRegulatorSpectralMetrics(samples, { warmupS: 0 });
    expect(m.reason).toBeUndefined();
    expect(m.activeFreqsHz.length).toBeGreaterThan(0);
    expect(m.ccf!).toBeGreaterThan(0.95);
    expect(m.ccfCorrective!).toBeGreaterThan(0.9);
    expect(m.drr!).toBeGreaterThan(0.95);
  });

  it('is byte-stable across rebuilds for seed 2026 / low preset (golden value)', () => {
    // Pins the end-to-end time-domain metrics path (disturbance generator →
    // perfect-pilot stick → updateMetrics stick RMS) so any change to
    // mulberry32, the frequency grid, the amplitude formula, the phase
    // computation, or the time-weighted accumulator fails loudly. If you
    // intend to change any of those, update this value deliberately and note
    // the data-set implication. seed=2026, preset=low, onset=0, 60 s @ 60 Hz.
    expect(lastFrame.stickRms).toBeCloseTo(0.163578461241593, 12);
  });

  it('passive pilot: no stick power => ccf null, drr ~ 0 against open-loop error', () => {
    // Passive pilot: stick stays at 0, so the error is the Euler integral of
    // the disturbance rate — exactly the open-loop baseline DRR divides by.
    // DRR ≈ 0; |drr| < 0.2 tolerance covers spectral leakage at the finite
    // window (the 0.017 Hz component completes only ~1 cycle in 60 s).
    const dist = createSumOfSinesDisturbance('low', SEED, 0);
    let pitchErr = 0;
    let rollErr = 0;
    const passive: RegulatorFrameSample[] = [];
    for (let i = 0; i < DURATION_S / DT; i += 1) {
      const t = i * DT;
      const d = sampleDisturbance(dist, t);
      pitchErr += d.pitch * DT;
      rollErr += d.roll * DT;
      passive.push({
        t, stickX: 0, stickY: 0,
        disturbancePitchRate: d.pitch, disturbanceRollRate: d.roll,
        pitchError: pitchErr, rollError: rollErr,
      });
    }
    const m = computeRegulatorSpectralMetrics(passive, { warmupS: 0 });
    expect(m.ccf).toBeNull();
    expect(Math.abs(m.drr ?? 1)).toBeLessThan(0.2);
  });
});
