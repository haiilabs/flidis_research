import { describe, expect, it } from 'vitest';

import {
  KEYPAD_ATOM_STRATEGY_REGISTRY,
  JOYSTICK_KEYPAD_STRATEGY,
  TOUCH_KEYPAD_STRATEGY,
  getKeypadAtomStrategy,
} from './keypadAtomStrategy';

describe('keypad atom strategy registry', () => {
  it('emits one touch atom per keypad UI action', () => {
    expect(TOUCH_KEYPAD_STRATEGY.modeSelect('ALT')).toEqual([
      { modality: 'touch', role: 'target_select', mechanism: 'tap', value: 'ALT' },
    ]);
    expect(TOUCH_KEYPAD_STRATEGY.valueEntry(5)).toEqual([
      { modality: 'touch', role: 'value_entry', mechanism: 'tap', value: 5 },
    ]);
    expect(TOUCH_KEYPAD_STRATEGY.confirmation()).toEqual([
      { modality: 'touch', role: 'confirmation', mechanism: 'tap' },
    ]);
  });

  it('expands joystick keypad UI actions into physical atom sequences', () => {
    // Corrected grammar (mrt-predictor-revision): hat = navigation,
    // button-1 = the action role (target_select / value_entry / confirmation).
    expect(JOYSTICK_KEYPAD_STRATEGY.modeSelect('HDG')).toEqual([
      { modality: 'physical', role: 'mode_activation', mechanism: 'button-press' },
      { modality: 'physical', role: 'navigation', mechanism: 'hat-direction', value: 'HDG' },
      { modality: 'physical', role: 'target_select', mechanism: 'button-press', value: 'HDG' },
    ]);
    expect(JOYSTICK_KEYPAD_STRATEGY.valueEntry(7)).toEqual([
      { modality: 'physical', role: 'navigation', mechanism: 'hat-direction', value: 7 },
      { modality: 'physical', role: 'value_entry', mechanism: 'button-press', value: 7 },
    ]);
    // confirmation emits ONLY the button — the terminator is a button, and a
    // nav prelude would re-enter the digit loop (same signature as a digit
    // navigation), breaking commit. The confirm-zone move is UI-only.
    expect(JOYSTICK_KEYPAD_STRATEGY.confirmation()).toEqual([
      { modality: 'physical', role: 'confirmation', mechanism: 'button-press' },
    ]);
  });

  it('registers keypad strategies by pattern id', () => {
    expect(KEYPAD_ATOM_STRATEGY_REGISTRY['touch.keypad']).toBe(TOUCH_KEYPAD_STRATEGY);
    expect(KEYPAD_ATOM_STRATEGY_REGISTRY['physical.joystick.keypad']).toBe(JOYSTICK_KEYPAD_STRATEGY);
    expect(getKeypadAtomStrategy('touch.keypad')).toBe(TOUCH_KEYPAD_STRATEGY);
    expect(getKeypadAtomStrategy('physical.joystick.keypad')).toBe(JOYSTICK_KEYPAD_STRATEGY);
    expect(getKeypadAtomStrategy('unknown.pattern')).toBeUndefined();
  });

  it('does not register non-keypad voice interaction lifecycles', () => {
    expect(getKeypadAtomStrategy('voice.handsfree')).toBeUndefined();
  });
});
