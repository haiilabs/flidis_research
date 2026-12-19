/**
 * Gaze liveness watchdog (bugfix gaze-liveness-watchdog).
 *
 * `gazeStatus.health` tracks only the bridge CONNECTION state. In a real
 * session the Tobii stream went silent for 44 s mid-run and died ~20 s before
 * the end, yet the connection never flipped to 'lost', so
 * `gazeLostDuringSession` came back undefined — a low-quality session read as
 * OK. The watchdog latches the SAME data-quality ref (gazeLostThisSessionRef,
 * surfaced via getGazeOutcome().lost) when no gaze sample arrives for >2 s
 * during an active, gaze-running session. It must NOT touch connection health.
 */
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MutableRefObject } from 'react';
import type { RawGaze } from '../../../utils/gaze/gazeAdapter';

// Capture the live sink the hook registers; the gaze adapter is mocked so we
// drive samples by calling this directly (no real WebGazer/Tobii bridge).
let capturedSink: ((g: RawGaze) => void) | null = null;
const isGazeRunning = vi.fn(() => true);

vi.mock('../../../utils/gaze/gazeAdapter', () => ({
  isAnyGazeSupported: () => true,
  isGazeRunning:      () => isGazeRunning(),
  stopGaze:           vi.fn(),
  setGazeSink:        (s: ((g: RawGaze) => void) | null) => { capturedSink = s; },
}));

// gazeStatus stays healthy throughout — the point is the watchdog latches on
// silence WITHOUT any connection-health 'lost' transition.
vi.mock('../../../utils/gaze/gazeSource', () => ({
  useGazeSourceStatus: () => ({ source: 'tobii', health: 'connected' }),
  resetGazeStatus:     vi.fn(),
}));

// Importing the real host drags the whole PFD tree into this unit test.
vi.mock('../PFDHost', () => ({
  measureGazeAois: () => null,
}));

vi.mock('../../../utils/db', () => ({
  DB: { logGaze: vi.fn() },
}));

import { useGazeSession } from './useGazeSession';

function makeRef<T>(value: T): MutableRefObject<T> {
  return { current: value };
}

function fireSample(): void {
  capturedSink?.({ x: 100, y: 200 });
}

beforeEach(() => {
  capturedSink = null;
  isGazeRunning.mockReturnValue(true);
  vi.useFakeTimers();
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('useGazeSession liveness watchdog', () => {
  it('latches lost when no gaze sample arrives for >2 s during an active run', () => {
    const sessionIdRef = makeRef<string | null>('s1');
    const { result } = renderHook(() =>
      useGazeSession(sessionIdRef, () => 0, false),
    );

    fireSample();
    expect(result.current.getGazeOutcome().lost).toBe(false);

    // Stream goes silent: well past STALL_MS (2000) of no samples while
    // running. The 1 s watchdog tick that first sees gap > STALL_MS latches.
    vi.advanceTimersByTime(3500);

    expect(result.current.getGazeOutcome().lost).toBe(true);
  });

  it('does not false-positive while gaze keeps streaming', () => {
    const sessionIdRef = makeRef<string | null>('s1');
    const { result } = renderHook(() =>
      useGazeSession(sessionIdRef, () => 0, false),
    );

    fireSample();
    // ~5 s of healthy streaming: a sample every 500 ms, never a >2 s gap.
    for (let i = 0; i < 10; i++) {
      vi.advanceTimersByTime(500);
      fireSample();
    }

    expect(result.current.getGazeOutcome().lost).toBe(false);
  });

  it('resetForNewSession clears a latched lost', () => {
    const sessionIdRef = makeRef<string | null>('s1');
    const { result } = renderHook(() =>
      useGazeSession(sessionIdRef, () => 0, false),
    );

    fireSample();
    vi.advanceTimersByTime(3500);
    expect(result.current.getGazeOutcome().lost).toBe(true);

    result.current.resetForNewSession();
    expect(result.current.getGazeOutcome().lost).toBe(false);
  });
});
