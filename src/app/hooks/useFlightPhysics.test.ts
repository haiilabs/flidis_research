/**
 * tickAttitude - pure Euler-step plant integration. Cheap to test and
 * the contract the simulator plugs into.
 */

import { describe, expect, it } from 'vitest';
import { tickAttitude, PLANT_CONFIG } from './useFlightPhysics';

describe('tickAttitude', () => {
  const start = { pitch: 0, roll: 0 };
  const noDist = { pitch: 0, roll: 0 };

  it('integrates pitch from positive stickY (nose up)', () => {
    const next = tickAttitude(start, { x: 0, y: 1 }, noDist, 0.1);
    expect(next.pitch).toBeCloseTo(PLANT_CONFIG.K_PITCH * 0.1, 5);
    expect(next.roll).toBe(0);
  });

  it('integrates roll from positive stickX (right roll)', () => {
    const next = tickAttitude(start, { x: 1, y: 0 }, noDist, 0.1);
    expect(next.roll).toBeCloseTo(PLANT_CONFIG.K_ROLL * 0.1, 5);
    expect(next.pitch).toBe(0);
  });

  it('does not clamp pitch; sustained input must be corrected by opposite input', () => {
    let s = { pitch: 0, roll: 0 };
    for (let i = 0; i < 100; i++) s = tickAttitude(s, { x: 0, y: 1 }, noDist, 0.1);
    expect(s.pitch).toBeCloseTo(PLANT_CONFIG.K_PITCH * 10, 5);

    for (let i = 0; i < 100; i++) s = tickAttitude(s, { x: 0, y: -1 }, noDist, 0.1);
    expect(s.pitch).toBeCloseTo(0, 5);
  });

  it('does not clamp roll; sustained input must be corrected by opposite input', () => {
    let r = { pitch: 0, roll: 0 };
    for (let i = 0; i < 100; i++) r = tickAttitude(r, { x: -1, y: 0 }, noDist, 0.1);
    expect(r.roll).toBeCloseTo(-PLANT_CONFIG.K_ROLL * 10, 5);

    for (let i = 0; i < 100; i++) r = tickAttitude(r, { x: 1, y: 0 }, noDist, 0.1);
    expect(r.roll).toBeCloseTo(0, 5);
  });

  it('disturbance rate is additive to stick rate', () => {
    const next = tickAttitude(start, { x: 0, y: 0 }, { pitch: 5, roll: -3 }, 1);
    expect(next.pitch).toBeCloseTo(5, 5);
    expect(next.roll).toBeCloseTo(-3, 5);
  });
});
