/**
 * Tests for the CaptureTracker. The tracker is stateful (baseline +
 * per-axis hold timers) so each test instantiates a fresh one and
 * drives time explicitly via `tracker.poll(snapshot, now)`.
 *
 * Post-2026-05-21 the detection rule is delta-from-baseline + stability
 * hold (not absolute-threshold crossing) so POV hats with non-zero
 * sentinel centred values (Thrustmaster ≈ 3.28; some drivers -1.0) are
 * captured correctly.
 */

import { describe, expect, it } from 'vitest';
import {
  CaptureTracker,
  AXIS_DELTA_FROM_BASELINE,
  AXIS_HOLD_MS,
  type GamepadSnapshot,
} from './gamepadCapture';

function snap(opts: { id?: string; buttons?: boolean[]; axes?: number[] } = {}): GamepadSnapshot {
  return {
    id:      opts.id      ?? 'test-controller',
    buttons: opts.buttons ?? [],
    axes:    opts.axes    ?? [],
  };
}

describe('CaptureTracker — baseline', () => {
  it('returns null on the first poll (taking the baseline)', () => {
    const t = new CaptureTracker();
    expect(t.poll(snap({ buttons: [false], axes: [0] }), 0)).toBeNull();
  });

  it('exposes the baseline controller id', () => {
    const t = new CaptureTracker();
    t.poll(snap({ id: 'Some Stick' }), 0);
    expect(t.getBaselineId()).toBe('Some Stick');
  });

  it('reset() drops the baseline so the next poll establishes a fresh one', () => {
    const t = new CaptureTracker();
    t.poll(snap({ id: 'A' }), 0);
    t.reset();
    expect(t.getBaselineId()).toBeNull();
    t.poll(snap({ id: 'B' }), 0);
    expect(t.getBaselineId()).toBe('B');
  });
});

describe('CaptureTracker — button captures (instant)', () => {
  it('returns a button capture on the first transition from false → true', () => {
    const t = new CaptureTracker();
    t.poll(snap({ buttons: [false, false, false] }), 0);
    const got = t.poll(snap({ buttons: [false, false, true] }), 16);
    expect(got).toEqual({ kind: 'button', index: 2 });
  });

  it('takes the lowest-indexed button when multiple flip simultaneously', () => {
    const t = new CaptureTracker();
    t.poll(snap({ buttons: [false, false, false] }), 0);
    const got = t.poll(snap({ buttons: [false, true, true] }), 16);
    expect(got).toEqual({ kind: 'button', index: 1 });
  });

  it('does not fire for buttons already pressed in the baseline', () => {
    const t = new CaptureTracker();
    t.poll(snap({ buttons: [true, false] }), 0);
    const got = t.poll(snap({ buttons: [true, false] }), 16);
    expect(got).toBeNull();
  });
});

describe('CaptureTracker — axis captures: delta-from-baseline + stability hold', () => {
  it('does NOT fire on a single tick of deflection (debounce must elapse)', () => {
    const t = new CaptureTracker();
    t.poll(snap({ axes: [0] }), 0);
    const got = t.poll(snap({ axes: [1.0] }), 16);
    expect(got).toBeNull();
  });

  it('fires once an axis has held a deflected value for AXIS_HOLD_MS', () => {
    const t = new CaptureTracker();
    t.poll(snap({ axes: [0] }), 0);
    t.poll(snap({ axes: [1.0] }), 16);
    const got = t.poll(snap({ axes: [1.0] }), 16 + AXIS_HOLD_MS);
    expect(got).toEqual({ kind: 'axis', index: 0, value: 1.0 });
  });

  it('captures a POV hat with sentinel-centered baseline (the Thrustmaster bug)', () => {
    // Baseline: hat centred at sentinel 3.28. The user pushes UP → value drops to 1.0.
    // The OLD threshold-based rule never fired because 3.28 was already > 0.7.
    // The new delta-from-baseline rule: |1.0 - 3.28| = 2.28, well over 0.3. Captures cleanly.
    const t = new CaptureTracker();
    t.poll(snap({ axes: [0, 3.28] }), 0);                         // baseline: POV centred
    t.poll(snap({ axes: [0, 1.0] }), 16);                          // user pushes UP
    const got = t.poll(snap({ axes: [0, 1.0] }), 16 + AXIS_HOLD_MS);
    expect(got).toEqual({ kind: 'axis', index: 1, value: 1.0 });
  });

  it('captures a POV hat with negative sentinel baseline (-1.0 → 0.43)', () => {
    // Some DirectInput drivers report POV centred as -1.0.
    const t = new CaptureTracker();
    t.poll(snap({ axes: [-1.0] }), 0);
    t.poll(snap({ axes: [0.43] }), 16);
    const got = t.poll(snap({ axes: [0.43] }), 16 + AXIS_HOLD_MS);
    expect(got).toEqual({ kind: 'axis', index: 0, value: 0.43 });
  });

  it('resets the hold timer when the axis returns inside the delta band', () => {
    const t = new CaptureTracker();
    t.poll(snap({ axes: [0] }), 0);
    t.poll(snap({ axes: [1.0] }), 16);
    t.poll(snap({ axes: [0.1] }), 50);                              // back near baseline — reset
    t.poll(snap({ axes: [1.0] }), 100);                             // pushed again — new hold
    expect(t.poll(snap({ axes: [1.0] }), 100 + AXIS_HOLD_MS - 1)).toBeNull();
    expect(t.poll(snap({ axes: [1.0] }), 100 + AXIS_HOLD_MS)).toEqual({
      kind: 'axis', index: 0, value: 1.0,
    });
  });

  it('resets the hold timer when the held value moves outside AXIS_STABILITY_DELTA (hat mid-rotation)', () => {
    // Simulates a POV that passes through intermediate values while the
    // user rolls from N → E. The hat shouldn't latch on a passing value.
    const t = new CaptureTracker();
    t.poll(snap({ axes: [0] }), 0);
    t.poll(snap({ axes: [1.0] }), 16);                             // start tracking at 1.0
    // Value moves significantly mid-hold → timer resets to new value.
    t.poll(snap({ axes: [0.5] }), 100);
    // Now needs the full hold window from this point at 0.5.
    expect(t.poll(snap({ axes: [0.5] }), 200)).toBeNull();
    const got = t.poll(snap({ axes: [0.5] }), 100 + AXIS_HOLD_MS);
    expect(got).toEqual({ kind: 'axis', index: 0, value: 0.5 });
  });

  it('races multiple axes — the first to accumulate AXIS_HOLD_MS wins (hat-vs-stick fix)', () => {
    const t = new CaptureTracker();
    const padded = (a0: number, a9: number) => snap({ axes: [a0, 0, 0, 0, 0, 0, 0, 0, 0, a9] });
    t.poll(padded(0, 0), 0);                                       // baseline
    t.poll(padded(1.0, 1.0), 16);                                  // both start tracking
    t.poll(padded(0.1, 1.0), 50);                                  // stick dropped, hat holding
    t.poll(padded(0, 1.0), 100);                                   // stick fully released
    const got = t.poll(padded(0, 1.0), 16 + AXIS_HOLD_MS);
    expect(got).toEqual({ kind: 'axis', index: 9, value: 1.0 });   // hat wins
  });

  it('rejects stick wobble of 0.2 (delta below AXIS_DELTA_FROM_BASELINE)', () => {
    const t = new CaptureTracker();
    t.poll(snap({ axes: [0] }), 0);
    const got = t.poll(snap({ axes: [0.2] }), 16 + AXIS_HOLD_MS);
    expect(got).toBeNull();
    expect(AXIS_DELTA_FROM_BASELINE).toBeGreaterThan(0.2);
  });

  it('button capture takes priority over a held axis on the same tick', () => {
    const t = new CaptureTracker();
    t.poll(snap({ buttons: [false], axes: [0] }), 0);
    t.poll(snap({ buttons: [false], axes: [1.0] }), 16);
    const got = t.poll(snap({ buttons: [true], axes: [1.0] }), 16 + AXIS_HOLD_MS);
    expect(got).toEqual({ kind: 'button', index: 0 });
  });

  it('honours ignoreAxisIndices — listed axes never fire capture', () => {
    // The 2026-05-21 fix: stick X/Y on axes 0/1 are excluded during hat capture
    // so an incidental stick nudge can't beat the hat to the AXIS_HOLD_MS window.
    const t = new CaptureTracker({ ignoreAxisIndices: new Set([0, 1]) });
    t.poll(snap({ axes: [0, 0, 0, 0, 0] }), 0);                       // baseline
    t.poll(snap({ axes: [1.0, 1.0, 0, 0, 0] }), 16);                  // stick deflected — should be ignored
    expect(t.poll(snap({ axes: [1.0, 1.0, 0, 0, 0] }), 16 + AXIS_HOLD_MS)).toBeNull();

    // A non-ignored axis (index 9 wraps via padding) still fires.
    const padded = (a9: number) => snap({ axes: [1.0, 1.0, 0, 0, 0, 0, 0, 0, 0, a9] });
    t.poll(padded(0), 200);                                            // re-baseline-like; new deflection on ax9
    t.poll(padded(0.5), 216);
    const got = t.poll(padded(0.5), 216 + AXIS_HOLD_MS);
    expect(got).toEqual({ kind: 'axis', index: 9, value: 0.5 });
  });

  it('honours onlyAxisIndices — axes outside the allowlist never fire (ax5 phantom flicker fix)', () => {
    // After hat-UP captures axis 9 as the hat, DOWN/LEFT/RIGHT trackers
    // restrict to {9} so a flickering phantom axis (e.g. ax5) can't
    // win the capture race. 2026-05-21 fix.
    const t = new CaptureTracker({ onlyAxisIndices: new Set([9]) });
    const ten = (...vals: number[]): GamepadSnapshot => snap({ axes: [...vals, ...Array(10 - vals.length).fill(0)].slice(0, 10) });

    t.poll(ten(0, 0, 0, 0, 0, 0, 0, 0, 0, 0), 0);                     // baseline
    // ax5 deflects to 1.0 and holds — should be IGNORED because it's
    // not in the allowlist.
    t.poll(ten(0, 0, 0, 0, 0, 1.0, 0, 0, 0, 0), 16);
    expect(t.poll(ten(0, 0, 0, 0, 0, 1.0, 0, 0, 0, 0), 16 + AXIS_HOLD_MS)).toBeNull();

    // ax9 deflects and holds — caught (allowlist member).
    t.poll(ten(0, 0, 0, 0, 0, 1.0, 0, 0, 0, 0.5), 300);
    t.poll(ten(0, 0, 0, 0, 0, 1.0, 0, 0, 0, 0.5), 316);
    const got = t.poll(ten(0, 0, 0, 0, 0, 1.0, 0, 0, 0, 0.5), 316 + AXIS_HOLD_MS);
    expect(got).toEqual({ kind: 'axis', index: 9, value: 0.5 });
  });
});
