/**
 * PFDHost natural-completion integration test (audit P1, 2026-05-22).
 *
 * Every other finalise-path test either goes through the Abandon path or
 * mocks DB.finaliseSession, so the primary research DVs (stickRms,
 * stickEnergy, nrmseFinal) were never asserted AS PERSISTED under the
 * natural-completion flow every real participant takes. This test drives
 * PFDHost end-to-end with the REAL fake-indexeddb adapter (no DB mocks):
 *
 *   seed scenario → mount → select + PID → Start → engine runs to
 *   task_duration → usePrimaryControlTask emits onSessionEnd →
 *   pendingSummaryRef → outcome effect merges outcome:'completed' →
 *   DB.finaliseSession writes the row → we read it back via DB.listSessions.
 *
 * Timer/RAF technique (adapted from PFDHost.test.tsx's completed-finalise
 * characterization oracle, but compatible with real IDB):
 *
 *  - requestAnimationFrame is shimmed through setTimeout(cb, 16) BEFORE
 *    Start, so vi.advanceTimersByTime pumps ~6 physics frames per 100 ms
 *    engine tick with real, non-zero dt (Date is faked, so Date.now()
 *    advances inside each timer callback). Over a 3 s scenario that yields
 *    ~180 tracking samples — comfortably past the >50 assertion.
 *
 * Timeout: this test does a lot of real work (full PFDHost render tree ×
 * ~180 frames, real IDB transactions). In isolation it runs in ~1 s, but
 * under the full 69-file suite on the thread pool it is heavily time-sliced
 * and can take >15 s of wall-clock — slowness, not a hang (it passes in
 * isolation and at low contention). It carries its own generous per-test
 * timeout below; do not lower it without re-checking under full-suite load.
 *
 *  - Fake timers fake ONLY setTimeout/clearTimeout/setInterval/clearInterval/
 *    Date. setImmediate stays REAL because fake-indexeddb's internal task
 *    queue runs on the setImmediate reference it captured at import time;
 *    yielding real macrotask turns (yieldMacrotasks) is what lets IDB
 *    transactions (createSession at Start, the 250 ms buffer drain,
 *    finaliseSession at completion) make progress while the fake clock is
 *    in control.
 *
 *  - Fake intervals (e.g. the 250 ms IDB flush timer) do NOT migrate to
 *    real timers at vi.useRealTimers(); the completion path's explicit
 *    flush is what makes this safe.
 *
 * NO abandon call appears anywhere in this test, and DB write/read methods
 * are NOT mocked. Do not weaken the assertions: a missing DV here means
 * either the summary merge lost the value (real wiring bug) or frames
 * stopped flowing (harness regression) — both must fail loudly.
 */

import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PFDHost } from './PFDHost';
import { MODALITY_REGISTRY } from './modalities';
import { DB } from '../../utils/db';
import type { GeneratedScenario } from '../../scenarios/types';

// Kept short on purpose: this is the heaviest integration test in the suite
// (mounts the full PFDHost and drives ~6 physics re-renders per 100 ms tick
// through the real fake-indexeddb adapter). A 3 s scenario still yields well
// over the 50-sample floor (~180 frames) while cutting render/IDB work ~40 %
// versus 5 s, so the test stays comfortably inside its wall-clock budget when
// the 69-file suite contends for the thread pool.
const TASK_DURATION_S = 3;

/** Short regulator fixture — low disturbance, no callouts, NO assessments
 *  (so the post-session flow runs the capture checklist directly and never
 *  blocks on an assessment overlay). Mirrors PFDHost.test.tsx's fixture. */
const NATURAL_SCENARIO: GeneratedScenario = {
  id: 'natural-regulator-5s',
  name: 'Natural Regulator 5s',
  scenarioType: 'practice',
  description: 'Test-authored natural-completion fixture.',
  task_duration: TASK_DURATION_S,
  requireParticipantId: false,
  primaryTask: {
    kind: 'regulator',
    targetPitch: 0,
    targetRoll: 0,
    disturbancePreset: 'low',
    disturbanceSeed: 2026,
    disturbanceOnsetS: 1,
  },
  disturbance: { preset: 'low', startTime: 0 },
  sensitivity: 3,
  autoSolverEnabled: false,
  autoSolverWindows: [],
  callOuts: [],
  assessments: [],
  events: [
    { time: 0, target: 'tracking', action: 'show' },
    { time: 0, target: 'tracking', action: 'set_sensitivity', value: 3 },
    { time: 0, target: 'tracking', action: 'start' },
  ],
};

let dbSeq = 0;

// Captured at module load, BEFORE any vi.useFakeTimers call, so these yields
// are always real macrotask turns — the same queue fake-indexeddb schedules
// its transaction lifecycle on.
const realSetImmediate = setImmediate;

/** Yield `turns` real macrotask turns inside act() so (a) fake-indexeddb
 *  transactions progress and (b) any React state updates from resolved
 *  promises commit before the caller inspects the DOM. */
async function yieldMacrotasks(turns: number): Promise<void> {
  await act(async () => {
    for (let i = 0; i < turns; i++) {
      await new Promise<void>(resolve => realSetImmediate(resolve));
    }
  });
}

describe('PFDHost natural completion persists research DVs (audit P1)', () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    await DB._resetForTests({ name: `pfd-host-natural-${++dbSeq}` });
    await DB.saveScenario(NATURAL_SCENARIO);
  });

  afterEach(() => {
    // If an assertion threw mid-flight, make sure the next test (and
    // Testing Library's auto-cleanup) sees real timers and real globals.
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('finalises a naturally-completed session with persisted stickRms / stickEnergy / nrmseFinal and >50 tracking samples', async () => {
    // ── 1. Mount + select scenario + participant id (real timers) ────────────
    const keypad = MODALITY_REGISTRY.find(m => m.id === 'touch.keypad')!;
    render(
      <MemoryRouter>
        <PFDHost modality={keypad} />
      </MemoryRouter>,
    );
    await screen.findByRole('option', { name: 'Natural Regulator 5s' }, { timeout: 5_000 });

    const scenarioSelect = screen.getByLabelText('Scenario') as HTMLSelectElement;
    fireEvent.change(scenarioSelect, { target: { value: 'natural-regulator-5s' } });
    await waitFor(() => expect(scenarioSelect.value).toBe('natural-regulator-5s'));

    const participantInput = screen.getByLabelText('Participant id') as HTMLInputElement;
    fireEvent.change(participantInput, { target: { value: 'P-NAT' } });
    await waitFor(() => expect(participantInput).toHaveValue('P-NAT'));

    const startButton = await screen.findByTitle('Start scenario', {}, { timeout: 3_000 });

    // ── 2. Install the RAF→setTimeout(16) shim, then fake timers ─────────────
    // The shim must be in place BEFORE Start so that when the first engine
    // tick flips tracking status to 'running' and usePrimaryControlTask's
    // frame-loop effect re-registers RAF, the loop lands on the fake timer
    // queue (the setup.ts no-op RAF would otherwise leave it dead).
    // `window.setTimeout` is resolved at CALL time, i.e. after useFakeTimers
    // below has patched it, so every frame is clock-driven.
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback): number =>
      window.setTimeout(() => cb(Date.now()), 16));
    vi.stubGlobal('cancelAnimationFrame', (id: number): void => {
      window.clearTimeout(id);
    });

    // setImmediate deliberately NOT faked — see file header.
    vi.useFakeTimers({
      now: Date.now(),
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    });

    // ── 3. Start the run ──────────────────────────────────────────────────────
    await act(async () => {
      fireEvent.click(startButton);
    });

    // handleStart awaits a REAL DB.createSession (fake-indexeddb transaction)
    // before calling engine.start(). Pump real macrotask turns until the run
    // is live (the Abandon button only renders while the engine is running).
    // The loop is bounded by a wall-clock deadline via performance.now(), which
    // is NOT intercepted by vi.useFakeTimers — this eliminates the fixed-count
    // cold-start race that flaked under full-suite thread-pool contention
    // (mirrors PFDHost.driven.test.tsx, commit adb533c).
    const runDeadline = performance.now() + 5_000;
    let started = false;
    while (performance.now() < runDeadline && !started) {
      await yieldMacrotasks(2);
      started = screen.queryByTitle('Abandon scenario (records as incomplete)') !== null;
    }
    expect(started).toBe(true);

    // ── 4. Drive the engine PAST task_duration — natural completion ──────────
    // Inject real stick input for the duration of the run so that
    // stickRms / stickEnergy are non-zero in the persisted summary.
    // usePrimaryControlTask listens on window keydown/keyup (codes:
    // ArrowUp/Down/Left/Right and KeyW/A/S/D) and accumulates stick input
    // each frame via updateMetrics. ArrowRight → userDx = +1 → stickX > 0.
    await act(async () => {
      fireEvent.keyDown(window, { code: 'ArrowRight' });
    });

    // 100 ms per tick (the engine's interval); the RAF chain fires ~6 frames
    // inside each advance. 3 s duration → completion at tick ~30; run 45 so
    // the terminal tick fires even with float drift. One real macrotask turn
    // per tick lets the 250 ms IDB buffer drain keep up.
    for (let i = 0; i < 45; i++) {
      await act(async () => {
        vi.advanceTimersByTime(100);
      });
      await yieldMacrotasks(1);
    }

    await act(async () => {
      fireEvent.keyUp(window, { code: 'ArrowRight' });
    });

    // ── 5. Restore real timers and settle the async finalise ─────────────────
    vi.useRealTimers();
    vi.unstubAllGlobals();

    // The completed-only post-session branch renders the data-check dialog in
    // the experimenter window — waiting for it proves the natural-completion
    // branch (not Abandon) ran, and that finalise + capture checklist settled.
    await waitFor(() => {
      expect(screen.getByText('Session complete — data check')).toBeInTheDocument();
    }, { timeout: 10_000 });

    // ── 6. Assert the persisted record through the real adapter ──────────────
    const sessions = await DB.listSessions();
    expect(sessions).toHaveLength(1);
    const session = sessions[0];

    const summary = session.summary;
    expect(summary).toBeDefined();

    // Outcome: natural completion, NOT the abandon path.
    expect(summary!.outcome).toBe('completed');
    expect(summary!.abandonReason).toBeUndefined();

    // Duration covered the run.
    expect(summary!.durationS).toBeGreaterThan(0);

    // Research DVs (McRuer control metrics) must be present, FINITE, and
    // strictly positive — their absence is exactly the audit finding this
    // test exists to catch (pendingSummaryRef lost between onSessionEnd and
    // the outcome effect). greaterThan(0) on a NaN/Infinity would also fail,
    // but the explicit isFinite pair is kept so failures name the exact fault.
    expect(Number.isFinite(summary!.stickRms)).toBe(true);
    expect(summary!.stickRms).toBeGreaterThan(0);
    expect(Number.isFinite(summary!.stickEnergy)).toBe(true);
    expect(summary!.stickEnergy).toBeGreaterThan(0);

    // nrmseFinal: null-with-reason is acceptable, undefined is not.
    expect(summary!.nrmseFinal).not.toBeUndefined();

    // Tracking samples were actually produced and persisted (frames flowed).
    const samples = await DB.getTrackingSamples(session.id);
    expect(samples.length).toBeGreaterThan(50);
  // Generous per-test timeout: heavy end-to-end render + real-IDB test that is
  // ~1 s in isolation but heavily time-sliced under full-suite thread-pool
  // contention (the 15 s global default flaked here under load). It is not a
  // hang — see the header note.
  }, 30_000);
});
