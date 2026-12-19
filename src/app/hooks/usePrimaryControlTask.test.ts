/**
 * usePrimaryControlTask — research-DV natural-completion path.
 *
 * The global test setup stubs requestAnimationFrame as () => 0 (a no-op)
 * to prevent runaway animation loops. The frame loop in usePrimaryControlTask
 * therefore never accumulates metrics under the default stub.
 *
 * This file locally overrides RAF with a fake that drives a finite number of
 * synchronous frames so that metricsRef.current.frames > 0 when the
 * status transitions from 'running' → 'stopped'. That transition fires the
 * status-transition useEffect (lines 243-295 of the hook) which computes
 * stickRms / stickEnergy / nrmseFinal and calls onSessionEnd — the path that
 * was previously untested because the PFDHost tests only drove the Abandon
 * path (which leaves pendingSummaryRef null and skips the DV payload).
 */

import React from 'react';
import { renderHook, act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePrimaryControlTask } from './usePrimaryControlTask';
import type { SessionSummary } from '../utils/db';

// ── RAF frame driver ──────────────────────────────────────────────────────────
//
// Install a synchronous RAF that runs at most MAX_FRAMES callbacks before it
// silently becomes a no-op. This lets the frame loop accumulate real metric
// frames without an infinite recursion. The outer test drives the frame count
// by advancing the fake timer clock between RAF bursts.
//
// We also rely on vi.useFakeTimers() so that Date.now() is controllable and
// the per-frame `dt = (now - lastTimeRef) / 1000` is deterministic.

const MAX_FRAMES = 10;

function installSyncRaf(frameCountRef: { remaining: number }): void {
  (globalThis as unknown as { requestAnimationFrame: (cb: FrameRequestCallback) => number }).requestAnimationFrame =
    (cb: FrameRequestCallback): number => {
      if (frameCountRef.remaining > 0) {
        frameCountRef.remaining -= 1;
        cb(performance.now());
      }
      return 0;
    };
}

function restoreNoOpRaf(): void {
  (globalThis as unknown as { requestAnimationFrame: (cb: FrameRequestCallback) => number }).requestAnimationFrame =
    () => 0;
}

// ── Minimal plant API stubs ───────────────────────────────────────────────────

function makeStubs() {
  const stickXRef = { current: 0 } as React.MutableRefObject<number>;
  const stickYRef = { current: 0 } as React.MutableRefObject<number>;
  return {
    stickXRef,
    stickYRef,
    setStickInput:      vi.fn((_sx: number, _sy: number) => {}),
    setDisturbanceRate: vi.fn((_p: number, _r: number) => {}),
    stepAttitude:       vi.fn((_dt: number) => {}),
  };
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('usePrimaryControlTask — research-DV natural-completion path', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    restoreNoOpRaf();
  });

  afterEach(() => {
    restoreNoOpRaf();
    vi.useRealTimers();
  });

  it('fires onSessionEnd with finite stickRms / stickEnergy / nrmseFinal when status goes running → stopped after real frames', () => {
    const stubs = makeStubs();
    const capturedSummaries: SessionSummary[] = [];
    const onSessionEnd = vi.fn((s: SessionSummary) => { capturedSummaries.push(s); });
    const frameCount = { remaining: MAX_FRAMES };

    // Primary task: regulator (the thesis instrument's main task kind).
    const primaryTask = {
      kind: 'regulator' as const,
      targetPitch: 0,
      targetRoll: 0,
      disturbancePreset: 'low' as const,
      disturbanceSeed: 42,
      disturbanceOnsetS: 2,
    };

    type Status = 'stopped' | 'running' | 'paused';
    const statusRef = { current: 'stopped' as Status };

    const { result, rerender } = renderHook(
      () => usePrimaryControlTask({
        status:             statusRef.current,
        primaryTask,
        flightData:         { pitch: 2, roll: -3 }, // non-zero so error accumulates
        timeElapsed:        5,
        onSessionEnd,
        setStickInput:      stubs.setStickInput,
        setDisturbanceRate: stubs.setDisturbanceRate,
        stepAttitude:       stubs.stepAttitude,
        stickXRef:          stubs.stickXRef,
        stickYRef:          stubs.stickYRef,
      }),
    );

    // ── Phase 1: transition to 'running', allow frames to accumulate ──────────
    //
    // Install the synchronous RAF so that when the frame-loop useEffect fires
    // (triggered by status → 'running'), it immediately runs MAX_FRAMES frames.
    installSyncRaf(frameCount);

    act(() => {
      statusRef.current = 'running';
      // Advance fake clock so Date.now() returns a non-trivial dt across frames.
      vi.advanceTimersByTime(160); // 160 ms → ~10 × 16 ms frames
    });
    rerender();

    // ── Phase 2: transition to 'stopped' — triggers onSessionEnd ─────────────
    act(() => {
      statusRef.current = 'stopped';
    });
    rerender();

    // ── Assertions ────────────────────────────────────────────────────────────
    expect(onSessionEnd).toHaveBeenCalledTimes(1);

    const summary = capturedSummaries[0];

    // The primary DVs that were previously never exercised:
    expect(summary.stickRms).toBeTypeOf('number');
    expect(Number.isFinite(summary.stickRms)).toBe(true);
    // stickRms ≥ 0 (it's a root-mean-square)
    expect(summary.stickRms).toBeGreaterThanOrEqual(0);

    expect(summary.stickEnergy).toBeTypeOf('number');
    expect(Number.isFinite(summary.stickEnergy)).toBe(true);
    expect(summary.stickEnergy).toBeGreaterThanOrEqual(0);

    expect(summary.nrmseFinal).toBeTypeOf('number');
    expect(Number.isFinite(summary.nrmseFinal)).toBe(true);
    expect(summary.nrmseFinal).toBeGreaterThanOrEqual(0);

    // Also verify the basic session-end fields are present.
    expect(summary.endedAt).toBeInstanceOf(Date);
    expect(typeof summary.durationS).toBe('number');
    expect(typeof summary.rmseMean).toBe('number');
  });

  it('does NOT fire onSessionEnd when status goes stopped → running → stopped but no frames accumulated (zero frames fallback — abort path)', () => {
    // This guards the existing behaviour: when RAF is a no-op (0 frames),
    // onSessionEnd must NOT be called (the hook emits onPrimaryTaskWindow
    // 'abort' instead). Confirms the guard condition m.frames > 0 is live.
    const stubs = makeStubs();
    const onSessionEnd = vi.fn((_s: SessionSummary) => {});

    // RAF remains no-op (default).
    type Status = 'stopped' | 'running' | 'paused';
    const statusRef = { current: 'stopped' as Status };

    const { rerender } = renderHook(
      () => usePrimaryControlTask({
        status:             statusRef.current,
        onSessionEnd,
        setStickInput:      stubs.setStickInput,
        setDisturbanceRate: stubs.setDisturbanceRate,
        stepAttitude:       stubs.stepAttitude,
        stickXRef:          stubs.stickXRef,
        stickYRef:          stubs.stickYRef,
      }),
    );

    act(() => { statusRef.current = 'running'; });
    rerender();
    act(() => { statusRef.current = 'stopped'; });
    rerender();

    expect(onSessionEnd).not.toHaveBeenCalled();
  });

  it('emits onPrimaryTaskWindow close event carrying same metrics as onSessionEnd', () => {
    const stubs = makeStubs();
    const capturedSummaries2: SessionSummary[] = [];
    const onSessionEnd = vi.fn((s: SessionSummary) => { capturedSummaries2.push(s); });
    const windowEvents: Array<{ kind: string; [k: string]: unknown }> = [];
    const onPrimaryTaskWindow = vi.fn((evt: { kind: string; [k: string]: unknown }) => { windowEvents.push(evt); });
    const frameCount = { remaining: MAX_FRAMES };

    const primaryTask = {
      kind: 'regulator' as const,
      targetPitch: 0,
      targetRoll: 0,
      disturbancePreset: 'low' as const,
      disturbanceSeed: 7,
      disturbanceOnsetS: 0,
    };

    type Status = 'stopped' | 'running' | 'paused';
    const statusRef = { current: 'stopped' as Status };

    const { rerender } = renderHook(
      () => usePrimaryControlTask({
        status:               statusRef.current,
        primaryTask,
        flightData:           { pitch: 5, roll: 0 },
        timeElapsed:          10,
        onSessionEnd,
        onPrimaryTaskWindow,
        setStickInput:        stubs.setStickInput,
        setDisturbanceRate:   stubs.setDisturbanceRate,
        stepAttitude:         stubs.stepAttitude,
        stickXRef:            stubs.stickXRef,
        stickYRef:            stubs.stickYRef,
      }),
    );

    installSyncRaf(frameCount);

    act(() => {
      statusRef.current = 'running';
      vi.advanceTimersByTime(160);
    });
    rerender();

    act(() => { statusRef.current = 'stopped'; });
    rerender();

    // Both the onSessionEnd and onPrimaryTaskWindow 'close' event must fire.
    expect(onSessionEnd).toHaveBeenCalledTimes(1);

    const closeEvent = windowEvents.find(evt => evt.kind === 'close');
    expect(closeEvent).toBeDefined();

    const windowMetrics = (closeEvent as { kind: string; metrics: { stickRms: number; stickEnergy: number; rmseFinal: number } }).metrics;
    const sessionSummary = capturedSummaries2[0];

    // The close-event metrics and the session summary must agree on the DVs.
    expect(windowMetrics.stickRms).toBe(sessionSummary.stickRms);
    expect(windowMetrics.stickEnergy).toBe(sessionSummary.stickEnergy);
    // nrmseFinal in the summary = rmseFinal / DEFAULT_ERROR_NORMALISER_DEG
    expect(sessionSummary.nrmseFinal).toBeCloseTo(
      windowMetrics.rmseFinal / 90,
      10,
    );
  });
});
