/**
 * Pure orchestrator for the Tobii click-free validation walk. Walks a list of
 * target points; per point it lets the eyes SETTLE, then COLLECTS samples for a
 * fixed window and auto-advances — no clicks, no spatial gating (so the residual
 * is unbiased; only the sink's valid-filter excludes blinks). All timing and the
 * sample buffer are injected, so the sequencing/abort/skip logic is unit-testable
 * without a camera or real timers. See ADR 0025 and the 2026-06-12 design spec.
 */
import type { CalibrationCapture, Point } from './calibration';

export interface DwellTiming {
  /** Time to let the eyes land on a freshly shown dot before collecting. */
  settleMs: number;
  /** Time to collect samples once settled. */
  collectMs: number;
}

export const DEFAULT_DWELL_TIMING: DwellTiming = { settleMs: 700, collectMs: 700 };

export interface DwellDeps {
  /** Resolves after `ms`, or earlier if the injected impl observes a skip/abort. */
  sleep: (ms: number) => Promise<void>;
  /** Arm the sample buffer for the next collect window (clears prior samples). */
  beginCollect: () => void;
  /** Close the buffer and return the samples gathered during the window. */
  endCollect: () => Point[];
  /** UI hook: which point, and which sub-phase, is active now. For the collect
   *  sub-phase this is called before `beginCollect`. */
  onPoint?: (idx: number, sub: 'settle' | 'collect') => void;
}

/** Cooperative cancellation + force-advance, polled between awaits. */
export interface DwellControl {
  /** When true, the walk stops ASAP and returns the captures completed so far. */
  aborted: boolean;
  /** When true, the active wait is hastened (operator pressed Space); the
   *  orchestrator clears it after each sleep so it never leaks to the next wait. */
  skipRequested: boolean;
}

/**
 * Walk `points` in order. Per point: onPoint(i,'settle') → sleep(settleMs) →
 * onPoint(i,'collect') → beginCollect() → sleep(collectMs) → push {target, samples}.
 * `aborted` ends the walk (no partial capture is pushed); `skipRequested` is
 * cleared after each sleep. Returns the captures gathered (length ≤ points.length).
 */
export async function runDwellValidation(
  points: readonly Point[],
  timing: DwellTiming,
  deps: DwellDeps,
  control: DwellControl,
): Promise<CalibrationCapture[]> {
  const captures: CalibrationCapture[] = [];
  for (let i = 0; i < points.length; i++) {
    if (control.aborted) break;

    deps.onPoint?.(i, 'settle');
    await deps.sleep(timing.settleMs);
    if (control.aborted) break;
    control.skipRequested = false;

    deps.onPoint?.(i, 'collect');
    deps.beginCollect();
    await deps.sleep(timing.collectMs);
    if (control.aborted) break;
    control.skipRequested = false;
    captures.push({ target: points[i], samples: deps.endCollect() });
  }
  return captures;
}
