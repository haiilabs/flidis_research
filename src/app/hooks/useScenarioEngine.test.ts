/**
 * Tests for the Sprint 007 (ADR 0011) run-to-completion lifecycle.
 *
 * The full timer-driven completion path is exercised end-to-end via the
 * PFDHost smoke renders + the metrics view tests; this file focuses on
 * the state-machine invariants that previously hosted the Sprint 006
 * auto-restart bug and the new outcome surface that /results filters on.
 */

import React from 'react';
import { cleanup, renderHook, act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useScenarioEngine, evaluateTrigger, type ScenarioOutcome } from './useScenarioEngine';
import type { Scenario } from '../scenarios';
import type { ScenarioEventTrigger } from '../scenarios/types';

function refs() {
  return {
    sessionIdRef:   { current: null }   as React.MutableRefObject<string | null>,
    latestRmseRef:  { current: 0 }      as React.MutableRefObject<number>,
    latestEcsRef:   { current: 0 }      as React.MutableRefObject<number>,
    latestPitchRef: { current: 0 }      as React.MutableRefObject<number>,
    latestRollRef:  { current: 0 }      as React.MutableRefObject<number>,
  };
}

const SHORT_SCENARIO: Scenario = {
  id: 'tst-1',
  name: 'Test scenario',
  scenarioType: 'practice',
  task_duration: 60,
  events: [],
};

function renderScenarioEngine(scenario: Scenario | null = SHORT_SCENARIO) {
  const stableRefs = refs();
  return renderHook(() =>
    useScenarioEngine({ scenario, ...stableRefs }),
  );
}

describe('useScenarioEngine (ADR 0011 lifecycle)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('starts idle: outcome=null, isRunning=false, timeElapsed=0', () => {
    const { result } = renderScenarioEngine();
    expect(result.current.outcome).toBeNull();
    expect(result.current.isRunning).toBe(false);
    expect(result.current.timeElapsed).toBe(0);
    expect(result.current.scenarioCompleted).toBe(false);
  });

  it('start() while idle flips isRunning to true without touching outcome', () => {
    const { result } = renderScenarioEngine();
    act(() => result.current.start());
    expect(result.current.isRunning).toBe(true);
    expect(result.current.outcome).toBeNull();
    act(() => result.current.reset());
  });

  it('abandon() while running flips outcome to "abandoned" and stops the engine', () => {
    const { result } = renderScenarioEngine();
    act(() => result.current.start());
    act(() => result.current.abandon('test_reason'));
    expect(result.current.isRunning).toBe(false);
    expect(result.current.outcome).toBe<ScenarioOutcome>('abandoned');
  });

  it('start() is a no-op while a terminal outcome is in play (no auto-restart loop)', () => {
    // This is the invariant that dissolves the Sprint 006 bug: once
    // outcome is non-null, start() refuses until reset() clears it.
    const { result } = renderScenarioEngine();
    act(() => result.current.start());
    act(() => result.current.abandon());
    expect(result.current.outcome).toBe<ScenarioOutcome>('abandoned');

    act(() => result.current.start());
    // Outcome stayed abandoned; engine refused to re-start.
    expect(result.current.outcome).toBe<ScenarioOutcome>('abandoned');
    expect(result.current.isRunning).toBe(false);
  });

  it('reset() clears outcome + timer back to idle so a fresh start() can proceed', () => {
    const { result } = renderScenarioEngine();
    act(() => result.current.start());
    act(() => result.current.abandon());
    act(() => result.current.reset());
    expect(result.current.outcome).toBeNull();
    expect(result.current.timeElapsed).toBe(0);

    act(() => result.current.start());
    expect(result.current.isRunning).toBe(true);
    expect(result.current.outcome).toBeNull();
    act(() => result.current.reset());
  });

  it('start() requires a scenario; calling it with scenario=null is a no-op', () => {
    const { result } = renderScenarioEngine(null);
    act(() => result.current.start());
    expect(result.current.isRunning).toBe(false);
    expect(result.current.outcome).toBeNull();
  });

  it('abandon() while idle is a no-op (no terminal outcome on a never-started session)', () => {
    const { result } = renderScenarioEngine();
    act(() => result.current.abandon('test_reason'));
    expect(result.current.isRunning).toBe(false);
    expect(result.current.outcome).toBeNull();
  });

  it('scenarioCompleted is derived from outcome and only true for "completed"', () => {
    const { result } = renderScenarioEngine();
    expect(result.current.scenarioCompleted).toBe(false);

    act(() => result.current.start());
    act(() => result.current.abandon());
    expect(result.current.outcome).toBe<ScenarioOutcome>('abandoned');
    expect(result.current.scenarioCompleted).toBe(false);
  });

  it('completeCallout clears the active callout without ending the scenario', () => {
    const scenario: Scenario = {
      ...SHORT_SCENARIO,
      events: [
        {
          time: 0,
          target: 'instruction',
          action: 'set_instruction',
          value: { text: 'SET ALT 12000', audio: 'none', calloutId: 'c1', param: 'ALT' },
        },
      ],
    };
    const { result } = renderScenarioEngine(scenario);

    act(() => result.current.start());
    act(() => vi.advanceTimersByTime(100));

    expect(result.current.activeCallout?.id).toBe('c1');
    expect(result.current.currentInstruction).toBe('SET ALT 12000');

    act(() => result.current.completeCallout('c1'));

    expect(result.current.activeCallout).toBeNull();
    expect(result.current.currentInstruction).toBeNull();
    expect(result.current.isRunning).toBe(true);
    act(() => result.current.reset());
  });
});

// ── Reactive trigger evaluator (Sprint 007 Ticket 03) ───────────────────────

describe('evaluateTrigger — rmse_exceeds', () => {
  const trigger: ScenarioEventTrigger = {
    kind: 'rmse_exceeds', threshold: 5, sustainedForS: 4,
  };

  it('returns false when RMSE is below the threshold', () => {
    const state = new Map<number, number | null>();
    expect(evaluateTrigger(trigger, 0, 1.0, state, 3)).toBe(false);
    expect(state.get(0)).toBeNull();
  });

  it('records the sustained-start time on first tick above the threshold + returns false', () => {
    const state = new Map<number, number | null>();
    expect(evaluateTrigger(trigger, 0, 10.0, state, 7)).toBe(false);
    expect(state.get(0)).toBe(10.0);
  });

  it('keeps returning false until sustainedForS has elapsed', () => {
    const state = new Map<number, number | null>();
    evaluateTrigger(trigger, 0, 10.0, state, 7);  // start
    expect(evaluateTrigger(trigger, 0, 12.0, state, 7)).toBe(false);  // 2s in
    expect(evaluateTrigger(trigger, 0, 13.9, state, 7)).toBe(false);  // 3.9s in
    expect(evaluateTrigger(trigger, 0, 14.0, state, 7)).toBe(true);   // 4s in → fire
  });

  it('resets sustained-start when RMSE dips below the threshold', () => {
    const state = new Map<number, number | null>();
    evaluateTrigger(trigger, 0, 10.0, state, 7);  // start tracking
    expect(state.get(0)).toBe(10.0);
    evaluateTrigger(trigger, 0, 12.0, state, 3);  // dip → reset
    expect(state.get(0)).toBeNull();
    // Subsequent breach starts a new clock; the original 10.0 anchor doesn't count.
    evaluateTrigger(trigger, 0, 13.0, state, 7);
    expect(state.get(0)).toBe(13.0);
    expect(evaluateTrigger(trigger, 0, 16.9, state, 7)).toBe(false);  // 3.9s into the new window
    expect(evaluateTrigger(trigger, 0, 17.0, state, 7)).toBe(true);   // 4s → fire
  });

  it('fires immediately when sustainedForS === 0 and the threshold is exceeded', () => {
    const instant: ScenarioEventTrigger = { kind: 'rmse_exceeds', threshold: 5, sustainedForS: 0 };
    const state = new Map<number, number | null>();
    expect(evaluateTrigger(instant, 0, 10.0, state, 6)).toBe(true);
  });

  it('isolates state per event index', () => {
    const state = new Map<number, number | null>();
    evaluateTrigger(trigger, 0, 10.0, state, 7);
    evaluateTrigger(trigger, 1, 12.0, state, 7);
    expect(state.get(0)).toBe(10.0);
    expect(state.get(1)).toBe(12.0);
  });
});
