import type { AtomEvent } from './types';

export type KeypadInputMode = 'IAS' | 'ALT' | 'HDG' | 'VS';

export interface KeypadAtomStrategy {
  modeSelect: (mode: KeypadInputMode) => AtomEvent[];
  valueEntry: (digit: number) => AtomEvent[];
  confirmation: () => AtomEvent[];
}

export const TOUCH_KEYPAD_STRATEGY: KeypadAtomStrategy = {
  modeSelect: (mode) => [
    { modality: 'touch', role: 'target_select', mechanism: 'tap', value: mode },
  ],
  valueEntry: (digit) => [
    { modality: 'touch', role: 'value_entry', mechanism: 'tap', value: digit },
  ],
  confirmation: () => [
    { modality: 'touch', role: 'confirmation', mechanism: 'tap' },
  ],
};

export const JOYSTICK_KEYPAD_STRATEGY: KeypadAtomStrategy = {
  // Corrected grammar (mrt-predictor-revision): hat = pure navigation,
  // button-1 = the action button (mode_activation / target_select /
  // value_entry / confirmation / dismiss). The interpreter matches on
  // modality+role+mechanism, so the hat events carry role 'navigation'
  // and the digit/mode/commit acts are all button-press.
  modeSelect: (mode) => [
    { modality: 'physical', role: 'mode_activation', mechanism: 'button-press' },
    { modality: 'physical', role: 'navigation', mechanism: 'hat-direction', value: mode },
    { modality: 'physical', role: 'target_select', mechanism: 'button-press', value: mode },
  ],
  valueEntry: (digit) => [
    { modality: 'physical', role: 'navigation', mechanism: 'hat-direction', value: digit },
    { modality: 'physical', role: 'value_entry', mechanism: 'button-press', value: digit },
  ],
  // confirmation emits ONLY the confirmation button — no navigation prelude.
  // The iteration terminator is a button (distinct signature from the child's
  // leading hatNav); emitting a nav here would carry the same
  // (modality, role, mechanism) as a digit-zone navigation, so the
  // positional interpreter would re-enter the digit loop instead of firing
  // the terminator, and the transaction would never commit. The confirm-zone
  // move is UI-only (DOM focus), driven by the navigation hook, not an atom.
  confirmation: () => [
    { modality: 'physical', role: 'confirmation', mechanism: 'button-press' },
  ],
};

export const KEYPAD_ATOM_STRATEGY_REGISTRY = {
  'touch.keypad': TOUCH_KEYPAD_STRATEGY,
  'physical.joystick.keypad': JOYSTICK_KEYPAD_STRATEGY,
} as const satisfies Record<string, KeypadAtomStrategy>;

export type KeypadAtomStrategyId = keyof typeof KEYPAD_ATOM_STRATEGY_REGISTRY;

export function getKeypadAtomStrategy(patternId: string): KeypadAtomStrategy | undefined {
  return KEYPAD_ATOM_STRATEGY_REGISTRY[patternId as KeypadAtomStrategyId];
}
