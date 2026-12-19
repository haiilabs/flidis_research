import { describe, it, expect } from 'vitest';
import { gazeStampFromTick } from './useGazeSession';

describe('gazeStampFromTick', () => {
  it('returns the engine tick when no wall-clock has elapsed since it', () => {
    expect(gazeStampFromTick(12.0, 5000, 5000)).toBe(12.0);
  });

  it('refines the tick with sub-tick wall-clock elapsed (restores resolution)', () => {
    // 33 ms after the tick was recorded → 12.000 + 0.033
    expect(gazeStampFromTick(12.0, 5000, 5033)).toBeCloseTo(12.033, 6);
    // two samples within the same 100 ms tick get distinct stamps
    const a = gazeStampFromTick(12.0, 5000, 5010);
    const b = gazeStampFromTick(12.0, 5000, 5040);
    expect(b).toBeGreaterThan(a);
  });

  it('never moves time backwards on clock skew (negative delta clamps to 0)', () => {
    expect(gazeStampFromTick(12.0, 5000, 4990)).toBe(12.0);
  });

  it('clamps a stale tick reference so it cannot inject a huge offset', () => {
    // perfNow is 9 s past the recorded tick (stale ref) → capped at +0.25
    expect(gazeStampFromTick(12.0, 5000, 14000)).toBe(12.25);
  });

  it('is monotonic across a tick boundary (base jumps, delta resets)', () => {
    const justBefore = gazeStampFromTick(12.0, 5000, 5099); // 12.099
    const justAfter  = gazeStampFromTick(12.1, 5099, 5100); // 12.100 + ~0.001
    expect(justAfter).toBeGreaterThanOrEqual(justBefore);
  });
});
