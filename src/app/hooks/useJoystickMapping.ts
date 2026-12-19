/**
 * useJoystickMapping — code-backed joystick mapping store.
 *
 * The mapping's source of truth is `src/app/config/joystickMapping.ts`
 * (a TS literal the developer edits by hand). The wizard's "save" step
 * applies a captured mapping to the running session (so the user can
 * verify it works) but does NOT persist anywhere — to commit a new
 * mapping across reloads, paste the wizard's snippet into the config
 * file. The 2026-05-21 refactor dropped the prior localStorage-backed
 * persistence at the user's request — manipulating mappings in code is
 * simpler for the dev-researcher audience than reading them out of
 * IndexedDB / DevTools storage.
 */

import { useCallback, useEffect, useState } from 'react';
import { JOYSTICK_MAPPING } from '../config/joystickMapping';

const SESSION_OVERRIDE_WINDOW_KEY = '__flidisJoystickMappingSessionOverride';

/** Hat-switch capture shape. Two variants because real-world hats appear either way. */
export type HatMapping =
  | {
      kind: 'buttons';
      up:    number;
      down:  number;
      left:  number;
      right: number;
    }
  | {
      kind: 'axis';
      /** Either both directions live on one axis (rare but observed on some sticks) or
       *  each direction has its own axis. Stored as 4 (axisIndex, value) pairs so the
       *  consumer can compare against the latest gamepad poll without re-running the
       *  capture logic. */
      up:    { axisIndex: number; value: number };
      down:  { axisIndex: number; value: number };
      left:  { axisIndex: number; value: number };
      right: { axisIndex: number; value: number };
    };

export interface JoystickMapping {
  /** `navigator.getGamepads()[0].id` at capture time — informational. */
  controllerId:  string;
  capturedAt:    string;
  /**
   * Single "activate / select" button — clicks the focused element AND
   * focuses the first cell in the panel when nothing is focused.
   * Captured from the user pressing their physical "1".
   */
  activateIndex: number;
  /**
   * Legacy field retained for back-compat with mappings saved before
   * the 2026-05-21 ACTIVATE+FOCUS merger. New captures alias it to
   * `activateIndex`. Future mappings can drop the field once any
   * persisted-old-mapping risk passes.
   */
  focusIndex?:   number;
  hat:           HatMapping;
}

declare global {
  interface Window {
    __flidisJoystickMappingSessionOverride?: JoystickMapping | null;
  }
}

// ── Session-scoped override + pub/sub ───────────────────────────────────
//
// The config file is the persistent source of truth, but the wizard
// captures a fresh mapping at runtime that needs to apply to the live
// session without a code edit + restart. We keep that override in a
// module-level slot and mirror it on window so Vite HMR does not drop a
// just-captured calibration before the researcher can paste it into config.

function readWindowSessionOverride(): JoystickMapping | null {
  if (typeof window === 'undefined') return null;
  return window[SESSION_OVERRIDE_WINDOW_KEY] ?? null;
}

function writeWindowSessionOverride(next: JoystickMapping | null): void {
  if (typeof window === 'undefined') return;
  if (next === null) {
    delete window[SESSION_OVERRIDE_WINDOW_KEY];
    return;
  }
  window[SESSION_OVERRIDE_WINDOW_KEY] = next;
}

let sessionOverride: JoystickMapping | null = readWindowSessionOverride();
type Listener = () => void;
const listeners = new Set<Listener>();
function notifyMappingChanged(): void {
  for (const fn of listeners) fn();
}

/** Current effective mapping = session override (if any) else the config-file constant. */
function currentMapping(): JoystickMapping | null {
  return sessionOverride ?? JOYSTICK_MAPPING;
}

export function __resetJoystickMappingForTests(): void {
  sessionOverride = null;
  writeWindowSessionOverride(null);
  notifyMappingChanged();
}

export interface UseJoystickMappingResult {
  mapping:    JoystickMapping | null;
  /**
   * Apply `next` to the current session only. To make it survive a
   * reload, paste the captured value into `src/app/config/joystickMapping.ts`.
   * Passing `null` clears the session override (falls back to config).
   */
  setMapping: (next: JoystickMapping | null) => void;
}

export function useJoystickMapping(): UseJoystickMappingResult {
  const [mapping, setMappingState] = useState<JoystickMapping | null>(() => currentMapping());

  // Subscribe to cross-instance mapping changes so the wizard's save
  // surfaces in JoystickKeypadControls without a page reload.
  useEffect(() => {
    const fn = (): void => setMappingState(currentMapping());
    listeners.add(fn);
    return () => { listeners.delete(fn); };
  }, []);

  const setMapping = useCallback((next: JoystickMapping | null) => {
    sessionOverride = next;
    writeWindowSessionOverride(next);
    setMappingState(currentMapping());
    notifyMappingChanged();
  }, []);

  return { mapping, setMapping };
}
