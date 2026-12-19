/**
 * PFDHost driven-mode tests (Plan 2 / Task 2).
 *
 * Driven mode = the experiment runner supplies an `ExperimentTrialDriver`
 * (scenario + per-trial assessments + an onTrialComplete callback) and PFDHost:
 *   1. seeds its sessionConfig from the driver (so activeScenario resolves);
 *   2. overrides the post-session assessment set with the driver's battery;
 *   3. suppresses the SessionBar scenario picker and shows a minimal driven
 *      header ("Trial N of 8") with a Start button (no auto-start, ADR 0011);
 *   4. fires driver.onTrialComplete() exactly once when the post-session
 *      checklist is dismissed for this trial;
 *   5. surfaces a live gaze indicator + revalidation affordance in the driven
 *      header (not the full start/stop toggle) so the operator can monitor gaze
 *      health and re-validate between trials.
 *
 * The non-driven (no `driver`) path must be byte-for-byte behavior-identical;
 * the regression case here mirrors the existing PFDHost.test.tsx assertion that
 * the scenario dropdown IS rendered when no driver is present.
 */

import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PFDHost, type ExperimentTrialDriver } from './PFDHost';
import { MODALITY_REGISTRY } from './modalities';
import { DB } from '../../utils/db';
import type { GeneratedScenario } from '../../scenarios/types';

// Force a gaze source to be "supported" so the driven header's revalidation pill
// renders deterministically in jsdom (webcam getUserMedia is unavailable there).
vi.mock('../../utils/gaze/gazeAdapter', async (importActual) => {
  const actual = await importActual<typeof import('../../utils/gaze/gazeAdapter')>();
  return { ...actual, isAnyGazeSupported: () => true };
});

let dbSeq = 0;

// Short regulator fixture with NO assessments of its own — the per-trial
// battery comes from the driver, not the scenario (req 2). Empty driver
// assessments here keep completion driving cheap: the post-session flow runs
// the capture checklist directly without an assessment overlay to fill in.
const DRIVEN_SCENARIO: GeneratedScenario = {
  id: 'driven-regulator-2s',
  name: 'Driven Regulator 2s',
  scenarioType: 'experiment',
  description: 'Test-authored driven-mode fixture.',
  task_duration: 2,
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

const realSetImmediate = setImmediate;

async function yieldMacrotasks(turns: number): Promise<void> {
  await act(async () => {
    for (let i = 0; i < turns; i++) {
      await new Promise<void>(resolve => realSetImmediate(resolve));
    }
  });
}

function makeDriver(overrides: Partial<ExperimentTrialDriver> = {}): ExperimentTrialDriver {
  return {
    runId:         'run-1',
    trialIndex:    3,            // → "Trial 4 of 8"
    scenarioId:    'driven-regulator-2s',
    participantId: 'P-DRIVEN',
    assessments:   [],          // empty so the checklist runs without an overlay
    onTrialComplete: vi.fn(),
    ...overrides,
  };
}

function renderDriven(driver: ExperimentTrialDriver) {
  const keypad = MODALITY_REGISTRY.find(m => m.id === 'touch.keypad')!;
  return render(
    <MemoryRouter>
      <PFDHost modality={keypad} driver={driver} />
    </MemoryRouter>,
  );
}

describe('PFDHost driven mode', () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    await DB._resetForTests({ name: `pfd-host-driven-${++dbSeq}` });
    await DB.saveScenario(DRIVEN_SCENARIO);
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    window.localStorage.clear();
  });

  it('does NOT render the scenario-selection dropdown in driven mode', () => {
    renderDriven(makeDriver());
    expect(screen.queryByLabelText('Scenario')).not.toBeInTheDocument();
  });

  it('renders the no-driver scenario dropdown (regression guard)', async () => {
    const keypad = MODALITY_REGISTRY.find(m => m.id === 'touch.keypad')!;
    render(
      <MemoryRouter>
        <PFDHost modality={keypad} />
      </MemoryRouter>,
    );
    await screen.findByRole('option', { name: 'Driven Regulator 2s' }, { timeout: 5_000 });
    expect(screen.getByLabelText('Scenario')).toBeInTheDocument();
  });

  it('shows a "Trial 4 of 8" header and the participant id in driven mode', () => {
    renderDriven(makeDriver({ trialIndex: 3, participantId: 'P-HDR' }));
    expect(screen.getByText(/Trial 4 of 8/)).toBeInTheDocument();
    expect(screen.getByText(/P-HDR/)).toBeInTheDocument();
  });

  it('surfaces a gaze revalidation affordance (not the full toggle) in driven mode', () => {
    renderDriven(makeDriver());
    // The driven header shows a live gaze indicator that re-validates between
    // trials — but NOT the SessionBar's full start/stop toggle (which could
    // release the camera mid-block).
    expect(screen.getByLabelText('revalidate-eye-tracking')).toBeInTheDocument();
    expect(screen.queryByLabelText('toggle-eye-tracking')).not.toBeInTheDocument();
    // Idle (pre-Start): revalidation is enabled. (It is disabled once a trial is
    // running — `disabled={engine.isRunning}` — so the calibrator can never paint
    // over a live trial; the health dot stays live either way.)
    expect(screen.getByLabelText('revalidate-eye-tracking')).not.toBeDisabled();
  });

  it('seeds the scenario from the driver (Start is available without picking a scenario)', () => {
    renderDriven(makeDriver());
    // The driven header carries a Start control; the scenario is already seeded
    // so the trial can start without any dropdown interaction.
    expect(screen.getByTitle('Start scenario')).toBeInTheDocument();
  });

  it('calls driver.onTrialComplete exactly once after the trial completes and the checklist is dismissed', async () => {
    const onTrialComplete = vi.fn();
    renderDriven(makeDriver({ onTrialComplete }));

    // Wait for the Start button to exist AND be enabled. Under full-suite
    // contention useScenarios (which async-loads from fake-indexeddb) may not
    // have populated ALL_SCENARIOS by the time the element first appears, so
    // the button starts disabled and a click on it would be a no-op.
    const startButton = await waitFor(() => {
      const btn = screen.getByTitle('Start scenario');
      expect(btn).not.toBeDisabled();
      return btn;
    }, { timeout: 10_000 });

    // RAF→setTimeout shim BEFORE Start, then fake timers (mirrors the
    // natural-completion test's driving technique; setImmediate stays real so
    // fake-indexeddb transactions progress).
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback): number =>
      window.setTimeout(() => cb(Date.now()), 16));
    vi.stubGlobal('cancelAnimationFrame', (id: number): void => { window.clearTimeout(id); });
    vi.useFakeTimers({
      now: Date.now(),
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    });

    await act(async () => { fireEvent.click(startButton); });

    // handleStart awaits a REAL DB.createSession (fake-indexeddb transaction)
    // before engine.start(). Under full-suite thread-pool contention that
    // transaction is heavily time-sliced, so we pump real macrotasks (via
    // setImmediate, which is intentionally NOT faked) until the run is live
    // (the Abandon control only renders while the engine is running).
    // The loop is bounded by a wall-clock deadline via performance.now(), which
    // is NOT intercepted by vi.useFakeTimers, eliminating the fixed-count race.
    const runDeadline = performance.now() + 20_000;
    let started = false;
    while (performance.now() < runDeadline && !started) {
      await yieldMacrotasks(3);
      started = screen.queryByTitle('Abandon scenario (records as incomplete)') !== null;
    }
    expect(started).toBe(true);

    // 2 s duration → completion at tick ~20; run 35 with float drift margin.
    for (let i = 0; i < 35; i++) {
      await act(async () => { vi.advanceTimersByTime(100); });
      await yieldMacrotasks(1);
    }

    vi.useRealTimers();
    vi.unstubAllGlobals();

    // The checklist is the terminal post-session step (no assessment overlay
    // because the driver's battery is empty).
    const confirm = await waitFor(() => {
      const heading = screen.getByText('Session complete — data check');
      return heading.closest('div')!.querySelector('button')!;
    }, { timeout: 10_000 });

    // Not yet complete — the checklist is still shown.
    expect(onTrialComplete).not.toHaveBeenCalled();

    await act(async () => { fireEvent.click(confirm); });

    await waitFor(() => {
      expect(onTrialComplete).toHaveBeenCalledTimes(1);
    });
  }, 60_000);
});
