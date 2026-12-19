/**
 * useJoystickKeypadNavigation — drive the keypad via the captured
 * joystick mapping. Polls the active gamepad at ~60Hz, debounces hat
 * direction changes, and routes:
 *
 *   - button-1 (mapping.activateIndex) press → ACTIVATE + FOCUS: click(document.activeElement)
 *                                              and focus the first focusable in container
 *                                              (single button; separate focusIndex branch removed)
 *   - hat direction (mapping.hat)            → spatial-nav focus to the next cell
 *
 * Direction edges only — a held hat doesn't fire repeats. To re-fire,
 * the user must return through neutral and press again. (This matches
 * how console-game menus work; sustained-hat-repeat is an enhancement
 * to add if needed.)
 *
 * No-ops when no mapping is configured.
 */

import { useEffect, useRef } from 'react';
import {
  type JoystickMapping,
} from './useJoystickMapping';
import { readActiveGamepad, type GamepadSnapshot } from '../utils/gamepadCapture';
import { AudioService } from '../utils/audio';
import {
  type Direction,
  findNeighbourInContainer,
  firstFocusableInContainer,
} from '../utils/spatialNavigation';

interface Options {
  mapping:      JoystickMapping | null;
  containerRef: React.RefObject<HTMLElement | null>;
  /** When false the hook does nothing — used to suspend navigation while the wizard is open. */
  enabled?:     boolean;
}

/**
 * Tolerance for matching a live axis value against the mapped sample.
 * POV axes report discrete plateau values (e.g. -1.0, -0.43, 0.14, ...);
 * we allow a generous window around each mapped value so floating-point
 * jitter doesn't drop matches.
 */
const AXIS_MATCH_TOLERANCE = 0.2;

export function useJoystickKeypadNavigation({ mapping, containerRef, enabled = true }: Options): void {
  // Edge-detection state for button-1 / button-3 / hat — held inputs only
  // fire ONCE per press.
  const prevSnapshotRef     = useRef<GamepadSnapshot | null>(null);
  const lastHatDirectionRef = useRef<Direction | null>(null);

  useEffect(() => {
    if (!enabled || !mapping) {
      prevSnapshotRef.current     = null;
      lastHatDirectionRef.current = null;
      return;
    }

    let raf = 0;
    const tick = (): void => {
      const fresh = readActiveGamepad();
      const prev  = prevSnapshotRef.current;

      if (fresh) {
        // Single ACTIVATE/SELECT button: focuses the panel if nothing
        // is focused yet, otherwise clicks the focused element. One
        // physical button handles both jobs (post-2026-05-21).
        if (prev && wasPressedNow(prev, fresh, mapping.activateIndex)) {
          const acted = activateOrFocus(containerRef.current);
          if (acted) {
            AudioService.playKeyTap();
            triggerHapticPulse(0.4, 50);
          }
        }

        // Hat direction edges: navigation.
        const direction = deriveHatDirection(fresh, mapping);
        if (direction !== lastHatDirectionRef.current) {
          if (direction !== null) {
            // Transition from null→direction OR direction→different-direction.
            const moved = navigateHat(containerRef.current, direction);
            if (moved) {
              AudioService.playKnobTurn();
              triggerHapticPulse(0.2, 30);
            }
          }
          lastHatDirectionRef.current = direction;
        }

        prevSnapshotRef.current = fresh;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      prevSnapshotRef.current     = null;
      lastHatDirectionRef.current = null;
    };
  }, [enabled, mapping, containerRef]);
}

// ── Action helpers ──────────────────────────────────────────────────────────

/**
 * One button does both jobs:
 *  - If focus is currently INSIDE the container, click the focused
 *    element (the participant is interacting with the keypad).
 *  - Otherwise focus the first interactive cell (the participant
 *    just woke up the panel).
 *
 * Returns `true` if some action fired (so the caller can play
 * feedback), `false` if it was a no-op.
 */
function activateOrFocus(container: HTMLElement | null): boolean {
  const active = document.activeElement as HTMLElement | null;
  if (container && active && container.contains(active) && typeof active.click === 'function') {
    active.click();
    return true;
  }
  if (container) {
    const first = firstFocusableInContainer(container);
    if (first) { first.focus(); return true; }
  }
  return false;
}

/** Returns `true` when focus actually moved (so the caller can play feedback). */
function navigateHat(container: HTMLElement | null, direction: Direction): boolean {
  if (!container) return false;
  const active = document.activeElement as HTMLElement | null;
  // If focus isn't currently inside the panel, behave like "press focus":
  // give the user the first focusable element so the next hat press
  // actually navigates somewhere predictable.
  if (!active || !container.contains(active)) {
    const first = firstFocusableInContainer(container);
    if (first) { first.focus(); return true; }
    return false;
  }
  const next = findNeighbourInContainer(container, active, direction);
  if (next) { next.focus(); return true; }
  return false;  // at the edge — no neighbour in this direction
}

/**
 * Short rumble on the first connected gamepad's actuator. Used to
 * confirm hat moves + activate presses with a tactile cue beside the
 * audio + visual ring.
 *
 * Browser support: Chromium (Chrome, Edge). Firefox / Safari silently
 * no-op. Older gamepads may not expose `vibrationActuator`; the API
 * call is wrapped in try / catch so unsupported hardware is invisible.
 */
function triggerHapticPulse(weakMagnitude: number, durationMs: number): void {
  try {
    const pads = navigator.getGamepads?.() ?? [];
    for (let i = 0; i < pads.length; i++) {
      const pad = pads[i];
      if (!pad) continue;
      const actuator = (pad as Gamepad & { vibrationActuator?: GamepadHapticActuator }).vibrationActuator;
      if (!actuator) continue;
      // playEffect returns a Promise; rejections (unsupported effect type, etc.) are silenced.
      void (actuator as unknown as {
        playEffect: (type: string, params: { startDelay: number; duration: number; weakMagnitude: number; strongMagnitude: number }) => Promise<unknown>;
      }).playEffect('dual-rumble', {
        startDelay:      0,
        duration:        durationMs,
        weakMagnitude,
        strongMagnitude: 0,
      }).catch(() => { /* unsupported effect */ });
      return;
    }
  } catch {
    /* no controller, or actuator API missing — silent fallback */
  }
}

// ── Mapping → live state helpers ────────────────────────────────────────────

function wasPressedNow(prev: GamepadSnapshot, fresh: GamepadSnapshot, index: number): boolean {
  const was = prev.buttons[index]   ?? false;
  const now = fresh.buttons[index]  ?? false;
  return !was && now;
}

/**
 * Map the live gamepad snapshot against `mapping.hat` to determine
 * which direction (if any) is currently pressed. Returns `null` for
 * the neutral / no-direction state.
 *
 * For button-style hats: a direction is "pressed" iff its mapped button
 * index is true in fresh.buttons.
 *
 * For axis-style hats: a direction is "pressed" iff the current axis
 * value is within `AXIS_MATCH_TOLERANCE` of the captured plateau value.
 * The check is per-direction (since each direction can in principle
 * live on a different axis); first match wins, in N/S/E/W priority.
 */
function deriveHatDirection(fresh: GamepadSnapshot, mapping: JoystickMapping): Direction | null {
  if (mapping.hat.kind === 'buttons') {
    if (fresh.buttons[mapping.hat.up]    ?? false) return 'up';
    if (fresh.buttons[mapping.hat.down]  ?? false) return 'down';
    if (fresh.buttons[mapping.hat.left]  ?? false) return 'left';
    if (fresh.buttons[mapping.hat.right] ?? false) return 'right';
    return null;
  }
  // axis-style
  if (axisMatches(fresh, mapping.hat.up))    return 'up';
  if (axisMatches(fresh, mapping.hat.down))  return 'down';
  if (axisMatches(fresh, mapping.hat.left))  return 'left';
  if (axisMatches(fresh, mapping.hat.right)) return 'right';
  return null;
}

function axisMatches(fresh: GamepadSnapshot, target: { axisIndex: number; value: number }): boolean {
  const live = fresh.axes[target.axisIndex];
  if (live === undefined) return false;
  return Math.abs(live - target.value) <= AXIS_MATCH_TOLERANCE;
}
