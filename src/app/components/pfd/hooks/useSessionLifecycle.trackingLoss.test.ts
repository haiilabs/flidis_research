/**
 * Tracking-loss void guard (spec 2026-06-10, ADR 0029).
 *
 * When per-session tracking loss crosses the void threshold (≥1% of
 * attempted frames dropped, ≥600 attempted), useSessionLifecycle must:
 *   - abort the run exactly ONCE via engine.abandon('data_loss'),
 *   - tag the continuous window via setPendingAbortReason('data_loss'),
 *   - expose the loss account as `trackingLossAlarm` for the banner,
 *   - finalise with outcome 'voided_data_loss' + abandonReason 'data_loss'
 *     when the engine outcome lands.
 * Sub-threshold loss must NOT abort.
 */
import { renderHook, act } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TrackingLossSummary } from '../../../utils/trackingLossPolicy';
import type { SessionLifecycleDeps } from './useSessionLifecycle';

vi.mock('../../../utils/db', () => ({
  DB: {
    logTracking:     vi.fn(),
    getTrackingLoss: vi.fn((): TrackingLossSummary | null => null),
    flushTracking:   vi.fn(() => Promise.resolve()),
    finaliseSession: vi.fn(() => Promise.resolve()),
    createSession:   vi.fn(() => Promise.resolve('sid-1')),
  },
}));

// The hook pulls clearSessionIdIfStillCurrent from PFDHost; importing the
// real component would drag the whole host tree into this unit test.
vi.mock('../PFDHost', () => ({
  clearSessionIdIfStillCurrent: vi.fn(),
}));

// useParticipantAutoStart reads router search params; irrelevant here.
vi.mock('../../../hooks/useParticipantAutoStart', () => ({
  useParticipantAutoStart: vi.fn(),
}));

// Unmount cleanup reads the live gaze store; keep the import light.
vi.mock('../../../utils/gaze/gazeSource', () => ({
  getGazeStatus: () => ({ source: null, health: null }),
}));

import { DB } from '../../../utils/db';
import { useSessionLifecycle } from './useSessionLifecycle';

const VOID_LOSS: TrackingLossSummary = {
  attemptedFrames: 6000,
  droppedFrames:   120,
  fraction:        0.02,
};

const MINOR_LOSS: TrackingLossSummary = {
  attemptedFrames: 6000,
  droppedFrames:   30,
  fraction:        0.005,
};

function makeRef<T>(value: T): { current: T } {
  return { current: value };
}

function makeDeps(overrides: { outcome?: 'completed' | 'abandoned' | 'orphaned' | null } = {}): {
  deps: SessionLifecycleDeps;
  engine: { outcome: string | null; timeElapsed: number; reset: ReturnType<typeof vi.fn>; start: ReturnType<typeof vi.fn>; abandon: ReturnType<typeof vi.fn> };
  setPendingAbortReason: ReturnType<typeof vi.fn>;
} {
  const engine = {
    outcome:     overrides.outcome ?? null,
    timeElapsed: 12,
    reset:       vi.fn(),
    start:       vi.fn(),
    abandon:     vi.fn(),
  };
  const setPendingAbortReason = vi.fn();
  const deps = {
    engine:           engine as unknown,
    physics:          { resetPhysics: vi.fn() } as unknown,
    modality:         { interactionStyle: 'touch' } as unknown,
    scenarios:        [],
    sessionConfig:    {} as unknown,
    setSessionConfig: vi.fn(),
    sessionIdRef:     makeRef<string | null>('sid-1'),
    latestRefs: {
      rmse:  makeRef(0),
      nrmse: makeRef(0),
      pitch: makeRef(0),
      roll:  makeRef(0),
      ecs:   makeRef(0),
    },
    timeElapsedRef:   makeRef(0),
    gazeAoisRef:      makeRef(null),
    getGazeOutcome:   () => ({ source: null, lost: false }),
    resetGazeForNewSession: vi.fn(),
    flushNow:         vi.fn(),
    setPendingAbortReason,
    logSource:        null,
    startPostSession: vi.fn(),
    resetModalitySlots: vi.fn(),
  } as unknown as SessionLifecycleDeps;
  return { deps, engine, setPendingAbortReason };
}

const SAMPLE = { t: 1, rmse: 0.1, nrmse: 0.05, pitch: 1, roll: 2, ecs: 0.9 } as never;

beforeEach(() => {
  vi.clearAllMocks();
});

describe('useSessionLifecycle tracking-loss void guard', () => {
  it('aborts exactly once with data_loss and raises the alarm when loss crosses the void threshold', () => {
    vi.mocked(DB.getTrackingLoss).mockReturnValue(VOID_LOSS);
    const { deps, engine, setPendingAbortReason } = makeDeps();
    const { result } = renderHook((p: { deps: SessionLifecycleDeps }) => useSessionLifecycle(p.deps), {
      initialProps: { deps },
    });

    act(() => {
      result.current.handleTrackingSample(SAMPLE);
      result.current.handleTrackingSample(SAMPLE);
      result.current.handleTrackingSample(SAMPLE);
    });

    expect(engine.abandon).toHaveBeenCalledTimes(1);
    expect(engine.abandon).toHaveBeenCalledWith('data_loss');
    expect(setPendingAbortReason).toHaveBeenCalledWith('data_loss');
    expect(result.current.trackingLossAlarm).toEqual(VOID_LOSS);
    // Samples are still logged — the account must keep accruing.
    expect(DB.logTracking).toHaveBeenCalledTimes(3);
  });

  it('finalises a voided session with outcome voided_data_loss and abandonReason data_loss', async () => {
    vi.mocked(DB.getTrackingLoss).mockReturnValue(VOID_LOSS);
    const { deps, engine } = makeDeps();
    const { result, rerender } = renderHook(
      (p: { deps: SessionLifecycleDeps }) => useSessionLifecycle(p.deps),
      { initialProps: { deps } },
    );

    act(() => {
      result.current.handleTrackingSample(SAMPLE);
    });
    expect(engine.abandon).toHaveBeenCalledWith('data_loss');

    // The engine flips outcome → 'abandoned'; rerender so the outcome
    // effect (single finalise owner, ADR 0011) observes the transition.
    const ended = makeDeps({ outcome: 'abandoned' });
    ended.deps.sessionIdRef = deps.sessionIdRef; // same live session id ref
    await act(async () => {
      rerender({ deps: ended.deps });
    });

    expect(DB.finaliseSession).toHaveBeenCalledTimes(1);
    const [sid, summary] = vi.mocked(DB.finaliseSession).mock.calls[0];
    expect(sid).toBe('sid-1');
    expect(summary.outcome).toBe('voided_data_loss');
    expect(summary.abandonReason).toBe('data_loss');
  });

  it('does not abort when loss is below the void threshold', () => {
    vi.mocked(DB.getTrackingLoss).mockReturnValue(MINOR_LOSS);
    const { deps, engine, setPendingAbortReason } = makeDeps();
    const { result } = renderHook((p: { deps: SessionLifecycleDeps }) => useSessionLifecycle(p.deps), {
      initialProps: { deps },
    });

    act(() => {
      result.current.handleTrackingSample(SAMPLE);
      result.current.handleTrackingSample(SAMPLE);
    });

    expect(engine.abandon).not.toHaveBeenCalled();
    expect(setPendingAbortReason).not.toHaveBeenCalled();
    expect(result.current.trackingLossAlarm).toBeNull();
  });

  it('keeps handleTrackingSample referentially stable across rerenders with a fresh engine object', () => {
    const { deps } = makeDeps();
    const { result, rerender } = renderHook(
      (p: { deps: SessionLifecycleDeps }) => useSessionLifecycle(p.deps),
      { initialProps: { deps } },
    );

    const before = result.current.handleTrackingSample;

    // Simulate a parent re-render: useScenarioEngine returns a fresh object
    // literal every render, so build a new deps object with a new engine —
    // but the same refs and the same stable setPendingAbortReason.
    const next = makeDeps();
    next.deps.sessionIdRef = deps.sessionIdRef;
    (next.deps as { setPendingAbortReason: unknown }).setPendingAbortReason =
      (deps as { setPendingAbortReason: unknown }).setPendingAbortReason;
    rerender({ deps: next.deps });

    // Identity must survive — handleTrackingSample is a dep of the RAF
    // frame-loop effect in usePrimaryControlTask; a new identity per render
    // would cancel/restart the loop and reset its metric accumulators.
    expect(result.current.handleTrackingSample).toBe(before);
  });

  it('preserves voided_data_loss when the host unmounts before the engine outcome lands', () => {
    vi.mocked(DB.getTrackingLoss).mockReturnValue(VOID_LOSS);
    const { deps, engine } = makeDeps();
    const { result, unmount } = renderHook(
      (p: { deps: SessionLifecycleDeps }) => useSessionLifecycle(p.deps),
      { initialProps: { deps } },
    );

    act(() => {
      result.current.handleTrackingSample(SAMPLE);
    });
    expect(engine.abandon).toHaveBeenCalledWith('data_loss');

    // Unmount BEFORE engine.outcome flips to 'abandoned' — the outcome
    // effect never runs, so the unmount cleanup is the finalise site. It
    // must not clobber the voided record with 'abandoned'/'host_unmount'.
    unmount();

    expect(DB.finaliseSession).toHaveBeenCalledTimes(1);
    const [sid, summary] = vi.mocked(DB.finaliseSession).mock.calls[0];
    expect(sid).toBe('sid-1');
    expect(summary.outcome).toBe('voided_data_loss');
    expect(summary.abandonReason).toBe('data_loss');
  });

  it('clears the alarm when a new run starts', async () => {
    vi.mocked(DB.getTrackingLoss).mockReturnValue(VOID_LOSS);
    const { deps } = makeDeps();
    const { result } = renderHook((p: { deps: SessionLifecycleDeps }) => useSessionLifecycle(p.deps), {
      initialProps: { deps },
    });

    act(() => {
      result.current.handleTrackingSample(SAMPLE);
    });
    expect(result.current.trackingLossAlarm).not.toBeNull();

    await act(async () => {
      await result.current.handleStart();
    });
    expect(result.current.trackingLossAlarm).toBeNull();
  });
});
