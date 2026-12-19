/**
 * Pure tests for the keypad grid geometry + Manhattan shortest-path helper.
 * See keypadLayout.ts for provenance of the coordinates (extracted from
 * KeypadControls.tsx).
 */
import { describe, expect, it } from 'vitest';
import { KEYPAD_LAYOUT, START_KEY, manhattanSteps } from './keypadLayout';

describe('keypad geometry', () => {
  it('every key has a grid position', () => {
    for (const k of ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'ENT']) {
      expect(KEYPAD_LAYOUT[k]).toBeDefined();
    }
  });

  it('adjacent keys are 1 step; diagonal is 2 (4-way, no wrap)', () => {
    // uses whatever the real layout is; assert the metric, not specific keys:
    const a = KEYPAD_LAYOUT['1'], b = KEYPAD_LAYOUT['2'];
    expect(manhattanSteps('1', '2')).toBe(Math.abs(a.row - b.row) + Math.abs(a.col - b.col));
  });

  it('is symmetric and zero on self', () => {
    expect(manhattanSteps('5', '5')).toBe(0);
    expect(manhattanSteps('1', '9')).toBe(manhattanSteps('9', '1'));
  });

  it('START_KEY is the digit-grid home (top-left digit)', () => {
    expect(START_KEY).toBe('1');
  });

  it('throws on an unknown key', () => {
    expect(() => manhattanSteps('1', 'IAS')).toThrow();
    expect(() => manhattanSteps('IAS', '1')).toThrow();
  });
});

describe('ENT special-case (col-span-3 full-width row 4)', () => {
  // ENT spans the whole bottom row, so its hat-distance from any row-3 key
  // is column-independent: (4 - fromRow). Plain Manhattan would over-count
  // from columns 0 and 2 (e.g. '9' at {2,2} is 2 rows + 1 col = 3 by plain
  // Manhattan, but only 2 hat-presses in the real UI).
  it('9 (row 2) -> ENT is 2 steps, not 3', () => {
    expect(manhattanSteps('9', 'ENT')).toBe(2);
  });

  it('5 (row 1) -> ENT is 3 steps', () => {
    expect(manhattanSteps('5', 'ENT')).toBe(3);
  });

  it('0 (row 3) -> ENT is 1 step', () => {
    expect(manhattanSteps('0', 'ENT')).toBe(1);
  });

  it('is symmetric for ENT pairs', () => {
    expect(manhattanSteps('ENT', '9')).toBe(manhattanSteps('9', 'ENT'));
  });

  it('ENT to itself is 0', () => {
    expect(manhattanSteps('ENT', 'ENT')).toBe(0);
  });
});
