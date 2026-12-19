/**
 * Set 2 — procedural execution-count predictor (threaded-cognition proxy).
 * Structural, load-invariant. See predictionSets.ts for provenance.
 */
import { describe, expect, it } from 'vitest';
import { executionCount, STUDY_VALUES, predictProceduralCount } from './predictionSets';

describe('Set 2 — execution count N', () => {
  it('voice is digits.length + 4 (wake + SET + target word + digits + confirm)', () => {
    expect(executionCount('voice.handsfree', [1, 2, 4, 7, 0])).toBe(9);
    expect(executionCount('voice.handsfree', [2, 5, 0])).toBe(7);
  });

  it('touch is digits + 2 (target + confirm), direct taps', () => {
    expect(executionCount('touch.keypad', [1, 2, 4, 7, 0])).toBe(7);
    expect(executionCount('touch.keypad', [2, 5, 0])).toBe(5);
  });

  it('joystick sums shortest-path hat-steps + one select per digit + activate + confirm', () => {
    const n = executionCount('physical.joystick.keypad', [1, 2, 4, 7, 0]);
    expect(n).toBeGreaterThan(executionCount('touch.keypad', [1, 2, 4, 7, 0])); // navigation makes it larger
    expect(Number.isInteger(n)).toBe(true);
  });

  it('golden-pin: joystick executionCount for [1,2,4,7,0] is 14', () => {
    // activate 1 + [1→1:1, 1→2:2, 2→4:3, 4→7:2, 7→0:3] + ENT-from-0:2
    expect(executionCount('physical.joystick.keypad', [1, 2, 4, 7, 0])).toBe(14);
  });

  it('throws on an unsupported modality', () => {
    expect(() => executionCount('unknown.modality', [1, 2, 3])).toThrow();
  });
});

describe('Set 2 — STUDY_VALUES + predictProceduralCount (golden-pin)', () => {
  it('STUDY_VALUES has per-modality low/high digit arrays for the three fields', () => {
    for (const id of ['touch.keypad', 'voice.handsfree', 'physical.joystick.keypad']) {
      expect(STUDY_VALUES[id].low).toHaveLength(3);
      expect(STUDY_VALUES[id].high).toHaveLength(3);
    }
  });

  it('voice N ≈ 23/3 (digits.length + 4, meaned over the study values)', () => {
    expect(predictProceduralCount('voice.handsfree')).toBeCloseTo(23 / 3, 10);
  });

  it('touch N ≈ 17/3 (invariant across load, digit-count driven)', () => {
    expect(predictProceduralCount('touch.keypad')).toBeCloseTo(17 / 3, 10);
  });

  it('joystick N ≈ 76/6 (shortest-path ideal, low+high across IAS/ALT/HDG)', () => {
    expect(predictProceduralCount('physical.joystick.keypad')).toBeCloseTo(76 / 6, 10);
  });

  it('throws when no study values are registered for a modality', () => {
    expect(() => predictProceduralCount('unknown.modality')).toThrow();
  });

  it('ranks joystick > voice > touch', () => {
    const voice = predictProceduralCount('voice.handsfree');
    const touch = predictProceduralCount('touch.keypad');
    const joystick = predictProceduralCount('physical.joystick.keypad');
    expect(joystick).toBeGreaterThan(voice);
    expect(voice).toBeGreaterThan(touch);
  });
});
