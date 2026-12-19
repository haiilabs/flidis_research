/**
 * Gamepad input capture for the calibration wizard.
 *
 * Detection model (post-2026-05-21 fix for POV hats):
 *
 *   An axis fires capture when its value has moved away from the baseline
 *   by more than `AXIS_DELTA_FROM_BASELINE`, AND has held within
 *   `AXIS_STABILITY_DELTA` of itself for `AXIS_HOLD_MS`. Buttons fire
 *   instantly on `false → true` transitions.
 *
 * Why delta-from-baseline, not threshold-from-zero:
 *
 *   Windows DirectInput POV hats centre on non-zero sentinel values
 *   (Thrustmaster reports ~3.28 centered; some drivers use -1.0). The
 *   prior "baseline below 0.7, fresh above 0.7" rule never fired
 *   because the baseline was already above 0.7. Comparing each fresh
 *   value to its baseline catches movement regardless of sentinel.
 *
 *   For continuous stick axes, delta-from-baseline behaves the same:
 *   stick at rest = ~0; deliberate push = ±1; delta = ~1 (caught).
 *   Stick wobble of ±0.2 fails the delta threshold (rejected).
 *
 * Stability check protects against hats that report intermediate values
 * mid-transition (e.g. POV passes through several plateaus while the
 * user rolls from N → E). The value must hold within
 * `AXIS_STABILITY_DELTA` of itself for the full hold window, otherwise
 * the timer resets to the new value.
 *
 * Per-axis hold timers race in parallel, so a brief stick wobble can't
 * pre-empt a held hat push — whichever axis accumulates the hold first
 * wins.
 */

export interface GamepadSnapshot {
  id:      string;
  buttons: boolean[];
  axes:    number[];
}

export type GamepadCapture =
  | { kind: 'button'; index: number }
  | { kind: 'axis';   index: number; value: number };

/**
 * Minimum |fresh - baseline| for an axis to be considered "deflected."
 * Sized to clear noise (~0.05–0.2) and brief stick wobble (~0.2–0.3)
 * while admitting the smallest legitimate POV plateau jump (~0.43).
 */
export const AXIS_DELTA_FROM_BASELINE = 0.3;

/**
 * Max |fresh - previousHeldValue| for the held axis to count as
 * "stable" within the hold window. Stops a hat that's mid-rotation
 * from being captured before it settles on a direction.
 */
export const AXIS_STABILITY_DELTA = 0.1;

/** Required continuous hold time (ms) before an axis movement commits. */
export const AXIS_HOLD_MS = 150;

export function snapshotGamepad(gamepad: Gamepad): GamepadSnapshot {
  return {
    id:      gamepad.id,
    buttons: Array.from(gamepad.buttons, b => b.pressed),
    axes:    Array.from(gamepad.axes),
  };
}

export function readActiveGamepad(
  getGamepads: () => (Gamepad | null)[] = () => Array.from(navigator.getGamepads?.() ?? []),
): GamepadSnapshot | null {
  const pads = getGamepads();
  const pad  = pads.find(p => p !== null) as Gamepad | undefined;
  if (!pad) return null;
  return snapshotGamepad(pad);
}

interface AxisHold {
  firstSeenAt:  number;
  lastValue:    number;
}

export interface CaptureTrackerOptions {
  /**
   * Axis indices to ignore entirely during this tracker's lifetime.
   * Used by the wizard's first hat step to exclude the stick axes (0, 1)
   * so an incidental stick nudge can't beat the hat to capture.
   */
  ignoreAxisIndices?: Set<number>;

  /**
   * Allowlist mode — when present, ONLY these axis indices are
   * considered for axis captures (all others ignored). Used by hat
   * steps DOWN / LEFT / RIGHT after UP has locked in the hat axis,
   * so flickering phantom axes (e.g. ax5 on some Thrustmaster
   * drivers) can't interfere.
   */
  onlyAxisIndices?: Set<number>;
}

/**
 * Stateful tracker that consumes snapshots and emits one capture per
 * step. Owns the baseline + per-axis hold timers; the wizard
 * instantiates one tracker, calls `poll` each rAF, and `reset` at
 * step boundaries.
 */
export class CaptureTracker {
  private baseline:  GamepadSnapshot | null = null;
  private axisHolds: Map<number, AxisHold> = new Map();
  private ignored:   Set<number>;
  private only:      Set<number> | null;

  constructor(options: CaptureTrackerOptions = {}) {
    this.ignored = options.ignoreAxisIndices ?? new Set();
    this.only    = options.onlyAxisIndices ?? null;
  }

  reset(): void {
    this.baseline  = null;
    this.axisHolds = new Map();
  }

  getBaselineId(): string | null {
    return this.baseline?.id ?? null;
  }

  getBaseline(): GamepadSnapshot | null {
    return this.baseline;
  }

  /**
   * Feed a fresh snapshot; receive a capture or `null`. `now` is the
   * caller-supplied monotonic timestamp (typically `performance.now()`).
   */
  poll(fresh: GamepadSnapshot, now: number): GamepadCapture | null {
    if (!this.baseline) {
      this.baseline = fresh;
      return null;
    }

    // Button transitions: instant + discrete + priority over any axis hold.
    for (let i = 0; i < fresh.buttons.length; i++) {
      const wasPressed = this.baseline.buttons[i] ?? false;
      const isPressed  = fresh.buttons[i];
      if (!wasPressed && isPressed) {
        this.axisHolds.clear();
        return { kind: 'button', index: i };
      }
    }

    // Axis transitions: track each axis's "deflection from baseline + held
    // stable" status. First axis to clear the AXIS_HOLD_MS hold wins.
    const stillDeflected = new Set<number>();
    for (let i = 0; i < fresh.axes.length; i++) {
      if (this.ignored.has(i)) continue;
      if (this.only !== null && !this.only.has(i)) continue;
      const baselineV = this.baseline.axes[i] ?? 0;
      const freshV    = fresh.axes[i];
      const delta     = Math.abs(freshV - baselineV);
      if (delta < AXIS_DELTA_FROM_BASELINE) continue;        // not deflected enough
      stillDeflected.add(i);

      const prev = this.axisHolds.get(i);
      if (!prev) {
        this.axisHolds.set(i, { firstSeenAt: now, lastValue: freshV });
        continue;
      }
      if (Math.abs(freshV - prev.lastValue) > AXIS_STABILITY_DELTA) {
        // Value moved during the hold window (hat is mid-rotation, or
        // stick is still being pushed). Reset the timer to the new value.
        this.axisHolds.set(i, { firstSeenAt: now, lastValue: freshV });
        continue;
      }
      if (now - prev.firstSeenAt >= AXIS_HOLD_MS) {
        this.axisHolds.clear();
        return { kind: 'axis', index: i, value: freshV };
      }
    }

    // Forget any axes that fell back inside the delta band.
    for (const i of [...this.axisHolds.keys()]) {
      if (!stillDeflected.has(i)) this.axisHolds.delete(i);
    }
    return null;
  }
}
