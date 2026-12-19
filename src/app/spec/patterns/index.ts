/**
 * Pattern catalog. The single source of truth for which patterns the
 * platform admits. Adding a new pattern: write the spec file, append it
 * to PATTERN_CATALOG below, and the validator + tests pick it up
 * automatically.
 *
 * Every pattern is run through validateOrThrow at module-load time, so
 * a malformed spec fails the build / test boot rather than landing in
 * the registry.
 */

import { validateOrThrow } from '../validate';
import type { Pattern } from '../types';

import { PHYSICAL_JOYSTICK_REGULATOR } from './physical.joystick.regulator';
import { PHYSICAL_JOYSTICK_ATTITUDE_TRACKING } from './physical.joystick.attitude-tracking';
import { PHYSICAL_JOYSTICK_PRECISION_ACQUISITION } from './physical.joystick.precision-acquisition';
import { PHYSICAL_JOYSTICK_KEYPAD } from './physical.joystick.keypad';
import { TOUCH_KEYPAD } from './touch.keypad';
import { TOUCH_SLIDER_MULTI } from './touch.slider.multi';
import { TOUCH_SLIDER_SINGLE } from './touch.slider.single';
import { TOUCH_GESTURE_TAPE } from './touch.gesture.tape';
import { VOICE_PTT } from './voice.ptt';
import { VOICE_HANDSFREE } from './voice.handsfree';

/**
 * All ten patterns adopted in Sprint 001 (Ticket 02). Three continuous
 * primary-control tasks + seven transactional secondary patterns. Order
 * is documentation: continuous patterns first, transactional second,
 * grouped by channel.
 */
export const PATTERN_CATALOG: readonly Pattern[] = [
  // Primary continuous-kind tasks
  PHYSICAL_JOYSTICK_REGULATOR,
  PHYSICAL_JOYSTICK_ATTITUDE_TRACKING,
  PHYSICAL_JOYSTICK_PRECISION_ACQUISITION,

  // Secondary transactional-kind data-entry patterns
  TOUCH_KEYPAD,
  TOUCH_SLIDER_MULTI,
  TOUCH_SLIDER_SINGLE,
  TOUCH_GESTURE_TAPE,
  VOICE_PTT,
  VOICE_HANDSFREE,
  PHYSICAL_JOYSTICK_KEYPAD,
].map(validateOrThrow);

const PATTERNS_BY_ID: ReadonlyMap<string, Pattern> = new Map(
  PATTERN_CATALOG.map(p => [p.id, p]),
);

/** Look up a pattern by its dotted ID. Returns null if not in the catalog. */
export function getPattern(id: string | undefined): Pattern | null {
  if (!id) return null;
  return PATTERNS_BY_ID.get(id) ?? null;
}

// Re-export every pattern by name for direct imports.
export {
  PHYSICAL_JOYSTICK_REGULATOR,
  PHYSICAL_JOYSTICK_ATTITUDE_TRACKING,
  PHYSICAL_JOYSTICK_PRECISION_ACQUISITION,
  PHYSICAL_JOYSTICK_KEYPAD,
  TOUCH_KEYPAD,
  TOUCH_SLIDER_MULTI,
  TOUCH_SLIDER_SINGLE,
  TOUCH_GESTURE_TAPE,
  VOICE_PTT,
  VOICE_HANDSFREE,
};
