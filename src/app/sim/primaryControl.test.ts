import { describe, expect, it } from 'vitest';

import {
  createPrecisionHoldState,
  createMetricAccumulator,
  createSumOfSinesDisturbance,
  normalisePrimaryTask,
  sampleAttitudeTrackingBackground,
  sampleAttitudeTrackingTarget,
  sampleDisturbance,
  updatePrecisionHold,
  updateMetrics,
} from './primaryControl';

describe('sum-of-sines disturbance', () => {
  it('is deterministic for a preset + seed', () => {
    const a = createSumOfSinesDisturbance('low', 42);
    const b = createSumOfSinesDisturbance('low', 42);

    expect(sampleDisturbance(a, 12.34)).toEqual(sampleDisturbance(b, 12.34));
  });

  it('uses the raised-cosine onset envelope', () => {
    const d = createSumOfSinesDisturbance('low', 42, 2);

    expect(sampleDisturbance(d, 0)).toEqual({ pitch: 0, roll: 0 });

    const atThree = sampleDisturbance(d, 3);
    expect(Math.hypot(atThree.pitch, atThree.roll)).toBeGreaterThan(0);
  });

  it('offsets the raised-cosine onset envelope when startTimeS > 0', () => {
    const d = createSumOfSinesDisturbance('low', 42, 4);

    expect(sampleDisturbance(d, 4, true, 4)).toEqual({ pitch: 0, roll: 0 });
    const midRamp = sampleDisturbance(d, 6, true, 4);
    const fullAmp = sampleDisturbance(d, 6, true, 0);
    // At t=6 with startTimeS=4 and onsetS=4, envelope is 0.5 vs 1.0 when startTimeS=0.
    expect(midRamp.pitch).toBeCloseTo(fullAmp.pitch * 0.5, 10);
    expect(midRamp.roll).toBeCloseTo(fullAmp.roll * 0.5, 10);
  });

  it('returns zero disturbance when disabled', () => {
    const d = createSumOfSinesDisturbance('high', 42);
    expect(sampleDisturbance(d, 10, false)).toEqual({ pitch: 0, roll: 0 });
  });

  it('is byte-stable across rebuilds for the production seed (golden values)', () => {
    // Pins the disturbance trajectory for the canonical production config so
    // any change to mulberry32, the frequency grid, the amplitude formula, or
    // the phase computation fails loudly. If you intend to change the
    // disturbance, update these values deliberately and note the data-set
    // implication. seed=2026, preset=low, onset=4 — the FLIDIS default.
    // 2026-06-06: low-preset RMS doubled 1->2 deg/s (pilot), so every value here
    // is exactly 2x its prior golden — a deliberate difficulty change; data
    // collected before this commit used the 1 deg/s low disturbance.
    const d = createSumOfSinesDisturbance('low', 2026, 4);
    expect(sampleDisturbance(d, 12)).toEqual({
      pitch: -4.345424285022566,
      roll: -1.1570217016769738,
    });
    expect(sampleDisturbance(d, 60)).toEqual({
      pitch: 0.46763058965886284,
      roll: -2.0351672460426062,
    });
    expect(sampleDisturbance(d, 120)).toEqual({
      pitch: -3.337422742011075,
      roll: -0.9988310505089514,
    });
  });
});

describe('primary-control metrics', () => {
  it('accumulates RMSE, control effort, and ECS', () => {
    let acc = createMetricAccumulator();

    let result = updateMetrics(acc, {
      pitch: 4, roll: 3, targetPitch: 0, targetRoll: 0,
      stickX: 1, stickY: 0, dt: 1,
    });
    acc = result.next;
    expect(result.frame.rmse).toBeCloseTo(5);
    expect(result.frame.ecs).toBe(0);

    result = updateMetrics(acc, {
      pitch: 0, roll: 0, targetPitch: 0, targetRoll: 0,
      stickX: 0.5, stickY: 0, dt: 1,
    });

    expect(result.frame.dcContrib).toBeCloseTo(5);
    expect(result.frame.controlEffort).toBeCloseTo(1.5);
    expect(result.frame.ecs).toBeCloseTo(5 / 1.5);
  });

  it('computes time-weighted RMSE and McRuer stick energy / RMS', () => {
    let acc = createMetricAccumulator();
    // Two frames with non-uniform dt; error magnitude 5 then 0.
    let r = updateMetrics(acc, { pitch: 3, roll: 4, targetPitch: 0, targetRoll: 0, stickX: 1, stickY: 0, dt: 2 });
    acc = r.next;
    // errMag=5, dt=2 -> errorSquareSum=50, totalTime=2, rmse=sqrt(50/2)=5
    expect(r.frame.rmse).toBeCloseTo(5);
    // stickEnergy = 1^2 * 2 = 2; stickRms = sqrt(2/2) = 1
    expect(r.frame.stickEnergy).toBeCloseTo(2);
    expect(r.frame.stickRms).toBeCloseTo(1);

    r = updateMetrics(acc, { pitch: 0, roll: 0, targetPitch: 0, targetRoll: 0, stickX: 0, stickY: 0, dt: 2 });
    // errorSquareSum=50 (0 added), totalTime=4, rmse=sqrt(50/4)=3.5355
    expect(r.frame.rmse).toBeCloseTo(Math.sqrt(50 / 4));
    // stickEnergy unchanged = 2; stickRms = sqrt(2/4)=0.7071
    expect(r.frame.stickEnergy).toBeCloseTo(2);
    expect(r.frame.stickRms).toBeCloseTo(Math.sqrt(2 / 4));
  });

  it('honours a custom NRMSE normaliser, defaulting to 90 deg', () => {
    const acc = createMetricAccumulator();
    const def = updateMetrics(acc, { pitch: 9, roll: 0, targetPitch: 0, targetRoll: 0, stickX: 0, stickY: 0, dt: 1 });
    expect(def.frame.nrmse).toBeCloseTo(9 / 90);
    const custom = updateMetrics(acc, { pitch: 9, roll: 0, targetPitch: 0, targetRoll: 0, stickX: 0, stickY: 0, dt: 1, errorNormaliserDeg: 45 });
    expect(custom.frame.nrmse).toBeCloseTo(9 / 45);
  });
});

describe('attitude tracking task helpers', () => {
  it('normalises attitude tracking defaults and samples a bounded target', () => {
    const task = normalisePrimaryTask({ kind: 'attitude-tracking' });
    expect(task.kind).toBe('attitude-tracking');
    if (task.kind !== 'attitude-tracking') return;

    const target = sampleAttitudeTrackingTarget(task, task.targetPeriodS / 4);
    expect(Math.abs(target.pitch)).toBeLessThanOrEqual(task.targetAmplitudePitch);
    expect(Math.abs(target.roll)).toBeLessThanOrEqual(task.targetAmplitudeRoll);
  });

  it('keeps null background condition free of disturbance', () => {
    const task = normalisePrimaryTask({
      kind: 'attitude-tracking',
      backgroundCondition: 'null',
    });
    expect(task.kind).toBe('attitude-tracking');
    if (task.kind !== 'attitude-tracking') return;

    expect(sampleAttitudeTrackingBackground(task, 12)).toEqual({ pitch: 0, roll: 0 });
  });
});

describe('precision acquisition task helpers', () => {
  it('advances hold progress only while inside tolerance', () => {
    let state = createPrecisionHoldState();

    let result = updatePrecisionHold(state, {
      errorMagnitude: 2,
      holdToleranceDeg: 3,
      holdDurationS: 4,
      dt: 1.5,
    });
    state = result.next;
    expect(result.frame.phase).toBe('sustained-hold');
    expect(result.frame.holdProgressS).toBeCloseTo(1.5);
    expect(result.frame.holdComplete).toBe(false);

    result = updatePrecisionHold(state, {
      errorMagnitude: 5,
      holdToleranceDeg: 3,
      holdDurationS: 4,
      dt: 1,
    });
    state = result.next;
    expect(result.frame.phase).toBe('active-acquisition');
    expect(result.frame.holdProgressS).toBe(0);

    result = updatePrecisionHold(state, {
      errorMagnitude: 1,
      holdToleranceDeg: 3,
      holdDurationS: 4,
      dt: 4,
    });
    expect(result.frame.holdComplete).toBe(true);
  });
});
