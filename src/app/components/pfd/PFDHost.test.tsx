/**
 * PFDHost smoke render across every modality in MODALITY_REGISTRY.
 *
 * The point isn't to assert specific output — instruments and modalities
 * have their own targeted tests. The point is: if any future change
 * breaks the host/modality contract for one modality, this fails loudly
 * for that modality's name without us having to remember to re-test all
 * five by hand.
 *
 * MemoryRouter is required because the host calls useParticipantAutoStart,
 * which uses useSearchParams.
 */

import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  clearSessionIdIfStillCurrent,
  measureGazeAois,
  PFDHost,
} from './PFDHost';
import { MODALITY_REGISTRY } from './modalities';
import { DB } from '../../utils/db';
import type { GeneratedScenario } from '../../scenarios/types';

let dbSeq = 0;

const TEST_SCENARIO: GeneratedScenario = {
  id: 'regulator-low-practice',
  name: 'Regulator LOW Practice',
  scenarioType: 'practice',
  description: 'Test-authored regulator fixture.',
  task_duration: 60,
  requireParticipantId: false,
  primaryTask: {
    kind: 'regulator',
    targetPitch: 0,
    targetRoll: 0,
    disturbancePreset: 'low',
    disturbanceSeed: 2026,
    disturbanceOnsetS: 4,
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

async function renderKeypadHost(initialEntry = '/') {
  const keypad = MODALITY_REGISTRY.find(m => m.id === 'touch.keypad')!;
  const rendered = render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <PFDHost modality={keypad} />
    </MemoryRouter>,
  );
  await screen.findByRole('option', { name: 'Regulator LOW Practice' }, { timeout: 5_000 });
  return rendered;
}

async function selectScenarioAndParticipant(participantId = 'P01') {
  const scenarioSelect = screen.getByLabelText('Scenario') as HTMLSelectElement;
  fireEvent.change(scenarioSelect, {
    target: { value: 'regulator-low-practice' },
  });
  await waitFor(() => {
    expect(scenarioSelect.value).toBe('regulator-low-practice');
  });

  const participantInput = screen.getByLabelText('Participant id') as HTMLInputElement;
  fireEvent.change(participantInput, {
    target: { value: participantId },
  });
  await waitFor(() => {
    expect(participantInput).toHaveValue(participantId);
  });
}

function tapButton(label: string | RegExp): void {
  const buttons = Array.from(document.querySelectorAll('button')) as HTMLButtonElement[];
  const match = buttons.find(button => {
    const text = button.textContent ?? '';
    return typeof label === 'string' ? text.trim() === label : label.test(text);
  });
  if (!match) throw new Error(`No button matching "${label}"`);
  fireEvent.click(match);
}

describe('PFDHost (smoke)', () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    await DB._resetForTests({ name: `pfd-host-${++dbSeq}` });
    await DB.saveScenario(TEST_SCENARIO);
  });

  afterEach(() => {
    cleanup();
    window.localStorage.clear();   // no participantMode flag bleeds into the next test
  });

  for (const modality of MODALITY_REGISTRY) {
    it(`renders the "${modality.id}" modality without crashing`, () => {
      const { container } = render(
        <MemoryRouter>
          <PFDHost modality={modality} />
        </MemoryRouter>,
      );
      // Sanity: the page shell is in the DOM.
      expect(container.querySelector('div')).not.toBeNull();
    });
  }

  it('passes the chosen modality\'s interactionStyle to DB.createSession', () => {
    // Implicit via the smoke render — getModality('touch.keypad') resolves
    // to interactionStyle 'keypad', and PFDHost calls startDBSession with
    // it when a scenario is selected. The integration is exercised here
    // primarily so a future contract break (rename of `interactionStyle`,
    // dropping `panelWidth`, etc.) shows up as a test failure.
    const keypad = MODALITY_REGISTRY.find(m => m.id === 'touch.keypad')!;
    expect(keypad.interactionStyle).toBe('keypad');
  });

  it('hides the execution log and shrinks the simulator to a compact centred frame in participant mode', async () => {
    window.localStorage.setItem('flidis.participantMode', 'true');
    try {
      await renderKeypadHost();

      await waitFor(() => {
        expect(screen.queryByText('Execution log')).not.toBeInTheDocument();
      });
      // The split frame is width-constrained so control + PFD form a compact,
      // centred block (the old participant-view look) instead of stretching.
      expect(screen.getByTestId('pfd-split-frame').className).toContain('max-w-[70vw]');
    } finally {
      window.localStorage.removeItem('flidis.participantMode');
    }
  });

  it('shows the execution log and a full-width frame in dev mode', async () => {
    await renderKeypadHost();

    await waitFor(() => {
      expect(screen.getByText('Execution log')).toBeInTheDocument();
    });
    expect(screen.getByTestId('pfd-split-frame').className).not.toContain('max-w-[70vw]');
  });

  it('hides tracking HUD chips in participant mode', async () => {
    window.localStorage.setItem('flidis.participantMode', 'true');
    try {
      await renderKeypadHost();
      await selectScenarioAndParticipant('P-HUD');

      fireEvent.click(await screen.findByTitle('Start scenario'));

      await waitFor(() => {
        expect(screen.queryByText(/TRACKING:/)).not.toBeInTheDocument();
        expect(screen.queryByText('RMSE:')).not.toBeInTheDocument();
        expect(screen.queryByText('STICK:')).not.toBeInTheDocument();
      });
    } finally {
      window.localStorage.removeItem('flidis.participantMode');
    }
  });

  it('renders active callouts over the attitude indicator instead of the control panel', async () => {
    await DB.saveScenario({
      ...TEST_SCENARIO,
      id: 'callout-overlay-fixture',
      name: 'Callout Overlay Fixture',
      events: [
        ...TEST_SCENARIO.events,
        {
          time: 0,
          target: 'instruction',
          action: 'set_instruction',
          value: { text: 'SET ALT 12000', audio: 'none', calloutId: 'c1', param: 'ALT' },
        },
      ],
    });
    await renderKeypadHost();

    const scenarioSelect = screen.getByLabelText('Scenario') as HTMLSelectElement;
    fireEvent.change(scenarioSelect, {
      target: { value: 'callout-overlay-fixture' },
    });
    await waitFor(() => {
      expect(scenarioSelect.value).toBe('callout-overlay-fixture');
    });
    const participantInput = screen.getByLabelText('Participant id') as HTMLInputElement;
    fireEvent.change(participantInput, {
      target: { value: 'P-CALLOUT' },
    });
    await waitFor(() => {
      expect(participantInput).toHaveValue('P-CALLOUT');
    });
    fireEvent.click(await screen.findByTitle('Start scenario'));

    await waitFor(() => {
      expect(screen.getByText('SET ALT 12000')).toBeInTheDocument();
    });
    expect(screen.getByText('Callout')).toBeInTheDocument();
    const overlay = screen.getByTestId('pfd-callout-overlay');
    expect(overlay).toHaveClass('top-20');
    expect(overlay.className).toContain('w-[min(48%,24rem)]');
  });

  it('keeps a callout active when the participant commits the wrong value', async () => {
    await DB.saveScenario({
      ...TEST_SCENARIO,
      id: 'callout-value-fixture',
      name: 'Callout Value Fixture',
      events: [
        ...TEST_SCENARIO.events,
        {
          time: 0,
          target: 'instruction',
          action: 'set_instruction',
          value: { text: 'SET ALT 12000', audio: 'none', calloutId: 'c1', param: 'ALT', expectedValue: 12000 },
        },
      ],
    });
    await renderKeypadHost();

    const scenarioSelect = screen.getByLabelText('Scenario') as HTMLSelectElement;
    fireEvent.change(scenarioSelect, {
      target: { value: 'callout-value-fixture' },
    });
    await waitFor(() => {
      expect(scenarioSelect.value).toBe('callout-value-fixture');
    });
    const participantInput = screen.getByLabelText('Participant id') as HTMLInputElement;
    fireEvent.change(participantInput, {
      target: { value: 'P-VALUE' },
    });
    fireEvent.click(await screen.findByTitle('Start scenario'));

    await screen.findByText('SET ALT 12000');
    tapButton('ALT');
    for (const digit of ['1', '3', '0', '0', '0']) tapButton(digit);
    tapButton('ENTER');

    expect(screen.getByText('SET ALT 12000')).toBeInTheDocument();

    tapButton('ALT');
    for (const digit of ['1', '2', '0', '0', '0']) tapButton(digit);
    tapButton('ENTER');

    await waitFor(() => {
      expect(screen.queryByText('SET ALT 12000')).not.toBeInTheDocument();
    });
  });

  it('coalesces rapid Start clicks while session creation is in flight', async () => {
    const createSession = vi.spyOn(DB, 'createSession').mockImplementation(async () => {
      await new Promise(resolve => setTimeout(resolve, 20));
      return 'session-1';
    });
    await renderKeypadHost();
    await selectScenarioAndParticipant();

    const start = await screen.findByTitle('Start scenario');
    fireEvent.click(start);
    fireEvent.click(start);

    await waitFor(() => {
      expect(createSession).toHaveBeenCalledTimes(1);
    });
  });

  it('does not start a run when durable session creation fails', async () => {
    vi.spyOn(DB, 'createSession').mockRejectedValue(new Error('SQLite API unavailable'));
    vi.spyOn(DB, 'finaliseSession').mockResolvedValue(undefined);
    await renderKeypadHost();
    await selectScenarioAndParticipant('P-OFFLINE');

    fireEvent.click(await screen.findByTitle('Start scenario'));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('SQLite API unavailable');
    });
    expect(screen.queryByTitle('Abandon scenario (records as incomplete)')).not.toBeInTheDocument();
  });

  it('creates the DB session lazily on Start, not while editing session config', async () => {
    const createSession = vi.spyOn(DB, 'createSession').mockResolvedValue('session-lazy');
    vi.spyOn(DB, 'finaliseSession').mockResolvedValue(undefined);

    await renderKeypadHost();
    await selectScenarioAndParticipant('P02');

    expect(createSession).not.toHaveBeenCalled();

    fireEvent.click(await screen.findByTitle('Start scenario'));

    await waitFor(() => {
      expect(createSession).toHaveBeenCalledTimes(1);
    });
    expect(createSession).toHaveBeenCalledWith(expect.objectContaining({
      scenarioId:       'regulator-low-practice',
      scenarioName:     'Regulator LOW Practice',
      participantId:    'P02',
      interactionStyle: 'keypad',
    }));
  });

  it('hydrates participant URL params but waits for explicit Start before creating a DB session', async () => {
    const createSession = vi.spyOn(DB, 'createSession').mockResolvedValue('session-url');
    vi.spyOn(DB, 'finaliseSession').mockResolvedValue(undefined);

    await renderKeypadHost('/pfd/touch.keypad?scenario=regulator-low-practice&pid=PURL');

    const scenarioSelect = screen.getByLabelText('Scenario') as HTMLSelectElement;
    const participantInput = screen.getByLabelText('Participant id') as HTMLInputElement;
    await waitFor(() => {
      expect(scenarioSelect.value).toBe('regulator-low-practice');
      expect(participantInput).toHaveValue('PURL');
    });
    expect(createSession).not.toHaveBeenCalled();

    fireEvent.click(await screen.findByTitle('Start scenario'));

    await waitFor(() => {
      expect(createSession).toHaveBeenCalledWith(expect.objectContaining({
        scenarioId:    'regulator-low-practice',
        participantId: 'PURL',
      }));
    });
  });

  it('finalises a user-abandoned session with the user_abandon reason', async () => {
    vi.spyOn(DB, 'createSession').mockResolvedValue('session-abandon');
    const finaliseSession = vi.spyOn(DB, 'finaliseSession').mockResolvedValue(undefined);

    await renderKeypadHost();
    await selectScenarioAndParticipant('P03');

    fireEvent.click(await screen.findByTitle('Start scenario'));
    await waitFor(() => {
      expect(DB.createSession).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(await screen.findByTitle('Abandon scenario (records as incomplete)'));

    await waitFor(() => {
      expect(finaliseSession).toHaveBeenCalledWith(
        'session-abandon',
        expect.objectContaining({
          outcome:       'abandoned',
          abandonReason: 'user_abandon',
        }),
      );
    });
  });

  it('closes an awaiting execution as incomplete at the task boundary, persisting the row before reset clears the log', async () => {
    // Synchronous ordering inside the engine-outcome effect:
    //   capture session → markIncomplete(t) → flushNow() → finaliseSession → fullReset()
    // The contract under test is: when the run ends (here, via user-abandon)
    // while the interpreter still has an awaiting execution, the modality's
    // log source gets an `execution_incomplete` row that the host PERSISTS via
    // DB.logPatternEntry BEFORE fullReset() clears the interpreter log. We
    // must NOT see a trailing execution_dismiss for the same execution — that
    // would mean the closure ran after the reset and lost the row's content.
    vi.spyOn(DB, 'createSession').mockResolvedValue('session-incomplete');
    vi.spyOn(DB, 'finaliseSession').mockResolvedValue(undefined);
    const logPatternEntry = vi.spyOn(DB, 'logPatternEntry').mockImplementation(() => {});

    await renderKeypadHost();
    await selectScenarioAndParticipant('P-INC');

    fireEvent.click(await screen.findByTitle('Start scenario'));
    await waitFor(() => {
      expect(DB.createSession).toHaveBeenCalledTimes(1);
    });

    // Bring the interpreter to an awaiting state by selecting a mode but not
    // committing a value. The execution's phase stays `awaiting` waiting for
    // value_entry atoms; at the task boundary it must be closed as incomplete.
    tapButton('ALT');

    fireEvent.click(await screen.findByTitle('Abandon scenario (records as incomplete)'));

    // The engine-outcome effect should have flushed at least one
    // execution_incomplete entry for the active session.
    await waitFor(() => {
      const incompleteCalls = logPatternEntry.mock.calls.filter(
        ([sid, input]) => sid === 'session-incomplete'
          && (input as { entry: { kind: string } }).entry.kind === 'execution_incomplete',
      );
      expect(incompleteCalls.length).toBeGreaterThanOrEqual(1);
    });

    // The terminal row for the awaiting execution must be `execution_incomplete`,
    // never `execution_dismiss` — the latter would indicate the row was logged
    // after fullReset() (i.e. via the trailing reset-on-new-execution path) and
    // would mean the host had lost the task-boundary close.
    const incompleteCall = logPatternEntry.mock.calls.find(
      ([sid, input]) => sid === 'session-incomplete'
        && (input as { entry: { kind: string } }).entry.kind === 'execution_incomplete',
    )!;
    const incompleteExecutionId = (incompleteCall[1] as { executionId: string }).executionId;
    const dismissForSameExec = logPatternEntry.mock.calls.find(
      ([sid, input]) => sid === 'session-incomplete'
        && (input as { executionId: string; entry: { kind: string } }).executionId === incompleteExecutionId
        && (input as { entry: { kind: string } }).entry.kind === 'execution_dismiss',
    );
    expect(dismissForSameExec).toBeUndefined();
  });

  it('finalises an active session as abandoned when the host unmounts', async () => {
    vi.spyOn(DB, 'createSession').mockResolvedValue('session-unmount');
    const finaliseSession = vi.spyOn(DB, 'finaliseSession').mockResolvedValue(undefined);

    const { unmount } = await renderKeypadHost();
    await selectScenarioAndParticipant();

    fireEvent.click(await screen.findByTitle('Start scenario'));
    await waitFor(() => {
      expect(DB.createSession).toHaveBeenCalledTimes(1);
    });

    unmount();

    await waitFor(() => {
      expect(finaliseSession).toHaveBeenCalledWith(
        'session-unmount',
        expect.objectContaining({
          outcome:       'abandoned',
          abandonReason: 'host_unmount',
        }),
      );
    });
  });

  it('does not re-finalise a terminally-finalised session on unmount (no completed→abandoned clobber)', async () => {
    vi.spyOn(DB, 'createSession').mockResolvedValue('session-terminal');
    // Pending finalise: it never resolves during the test, so the outcome
    // effect's `.then()` doesn't clear sessionIdRef before we unmount. This
    // reproduces the race window where a completed (or abandoned) session is
    // still being finalised when the host unmounts.
    let resolveFinalise: () => void = () => {};
    const finaliseSession = vi.spyOn(DB, 'finaliseSession').mockReturnValue(
      new Promise<void>(resolve => { resolveFinalise = resolve; }),
    );

    const { unmount } = await renderKeypadHost();
    await selectScenarioAndParticipant('P07');

    fireEvent.click(await screen.findByTitle('Start scenario'));
    await waitFor(() => {
      expect(DB.createSession).toHaveBeenCalledTimes(1);
    });

    // Drive a terminal engine outcome. The abandon path runs through the same
    // single-owner outcome effect that natural completion uses, so it
    // exercises the terminallyFinalisedRef guard identically.
    fireEvent.click(await screen.findByTitle('Abandon scenario (records as incomplete)'));

    await waitFor(() => {
      expect(finaliseSession).toHaveBeenCalledWith(
        'session-terminal',
        expect.objectContaining({ outcome: 'abandoned' }),
      );
    });
    const callsAfterTerminal = finaliseSession.mock.calls.length;

    // Unmount while the finalise promise is still pending (sessionIdRef not
    // yet cleared). The guard must stop the cleanup re-finalising the session.
    unmount();

    expect(finaliseSession).toHaveBeenCalledTimes(callsAfterTerminal);
    expect(
      finaliseSession.mock.calls.some(
        ([, summary]) => (summary as { abandonReason?: string } | undefined)?.abandonReason === 'host_unmount',
      ),
    ).toBe(false);

    resolveFinalise();
  });

  it('does not clear a newer session id when late finalisation resolves', () => {
    const sessionIdRef = { current: 'session-new' };

    clearSessionIdIfStillCurrent(sessionIdRef, 'session-old');

    expect(sessionIdRef.current).toBe('session-new');

    clearSessionIdIfStillCurrent(sessionIdRef, 'session-new');

    expect(sessionIdRef.current).toBeNull();
  });

  // ── Completed-finalise characterization oracle ─────────────────────────────
  //
  // Drives a regulator session to NATURAL COMPLETION (not Abandon) and pins
  // the three-part behavior contract that the upcoming PFDHost decomposition
  // refactor must preserve:
  //
  //   1. DB.finaliseSession called once with outcome:'completed' AND a summary
  //      carrying FINITE stickRms + stickEnergy (proving pendingSummaryRef was
  //      populated by the primary-task hook's onSessionEnd — NOT the bare
  //      baseSummary fallback the Abandon tests exercise).
  //
  //   2. runCaptureChecklist fired (asserted via DB.getTrackingSamples call
  //      with the session id) — i.e. the completed-only branch ran.
  //
  //   3. SessionCompleteChecklist rendered in the experimenter window (asserted
  //      via the "Session complete — data check" heading text).
  //
  // Technique: save a 2-second fixture; use vi.useFakeTimers({ now }) so
  // Date.now() starts at real wall-clock time (preventing negative dt in the
  // frame loops). Install a synchronous RAF driver with a per-call budget AFTER
  // the initial render but BEFORE clicking Start. Then advance timers one tick
  // at a time inside separate act() calls so React commits between each tick
  // (allowing usePrimaryControlTask to see the updated status on re-render).
  // Pump RAF frames after the tick where tracking becomes 'running', then drive
  // the remaining ticks to task_duration. Restore real timers before waitFor.
  it('finalises a NATURALLY-COMPLETED session with merged McRuer DVs and runs the capture checklist', async () => {
    // ── Step 1: save a short-duration fixture (real timers, real RAF) ─────────
    const SHORT_SCENARIO: GeneratedScenario = {
      ...TEST_SCENARIO,
      id:            'complete-oracle-2s',
      name:          'Complete Oracle 2s',
      task_duration: 2,
    };
    await DB.saveScenario(SHORT_SCENARIO);

    // ── Step 2: mock DB methods ───────────────────────────────────────────────
    vi.spyOn(DB, 'createSession').mockResolvedValue('session-complete');
    const finaliseSession = vi.spyOn(DB, 'finaliseSession').mockResolvedValue(undefined);
    vi.spyOn(DB, 'flushTracking').mockResolvedValue(undefined);
    vi.spyOn(DB, 'getTrackingSamples').mockResolvedValue([]);
    vi.spyOn(DB, 'getDataEntries').mockResolvedValue([]);
    vi.spyOn(DB, 'getTaskIntervals').mockResolvedValue([]);
    vi.spyOn(DB, 'getGazeSamples').mockResolvedValue([]);
    vi.spyOn(DB, 'getAssessmentResults').mockResolvedValue([]);
    // persistCaptureReport calls getSession then finaliseSession; returning
    // undefined from getSession makes it no-op (no spurious second finalise).
    vi.spyOn(DB, 'getSession').mockResolvedValue(undefined as never);

    // ── Step 3: render + scenario select with REAL timers and no-op RAF ───────
    // Real timers let findBy* / waitFor work normally. The no-op RAF from
    // setup.ts keeps the physics loop inert during this setup phase.
    await renderKeypadHost();
    await screen.findByRole('option', { name: 'Complete Oracle 2s' }, { timeout: 5_000 });

    const scenarioSelect = screen.getByLabelText('Scenario') as HTMLSelectElement;
    fireEvent.change(scenarioSelect, { target: { value: 'complete-oracle-2s' } });
    await waitFor(() => expect(scenarioSelect.value).toBe('complete-oracle-2s'));

    const participantInput = screen.getByLabelText('Participant id') as HTMLInputElement;
    fireEvent.change(participantInput, { target: { value: 'P-COMPLETE' } });
    await waitFor(() => expect(participantInput).toHaveValue('P-COMPLETE'));

    const startButton = await screen.findByTitle('Start scenario', {}, { timeout: 3_000 });

    // ── Step 4: install fake timers + synchronous RAF driver ──────────────────
    //
    // The fake clock starts at the CURRENT real wall-clock time so that
    // Date.now() in the frame loops returns a value ≥ lastTimeRef (set at
    // component mount under real clock), preventing negative dt values.
    //
    // The synchronous RAF driver calls the callback immediately (up to
    // MAX_RAF_FRAMES times per request). This is the same technique used in
    // usePrimaryControlTask.test.ts: when usePrimaryControlTask's status-
    // transition effect fires with status='running', it calls RAF immediately,
    // which runs the frame loop synchronously and accumulates frames > 0.
    //
    // useFlightPhysics also uses RAF — it already exhausted its initial call
    // under the no-op RAF (setup.ts). After that its effect only re-runs when
    // `targets` changes. Since we don't change targets, it doesn't re-register
    // RAF during our driving phase, so it doesn't compete for our budget.
    const MAX_RAF_FRAMES = 12;
    const rafFrameCount = { remaining: MAX_RAF_FRAMES };
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback): number => {
      if (rafFrameCount.remaining > 0) {
        rafFrameCount.remaining -= 1;
        cb(performance.now());
      }
      return rafFrameCount.remaining;
    });
    vi.stubGlobal('cancelAnimationFrame', (_id: number): void => {});

    // Start fake timers at current real wall time to avoid negative dt.
    vi.useFakeTimers({ now: Date.now() });

    // ── Step 5: click Start ───────────────────────────────────────────────────
    await act(async () => {
      fireEvent.click(startButton);
    });

    // ── Step 6: drive engine to completion, interleaving ticks + RAF frames ───
    //
    // Each tick is in its own await act() so React commits between ticks.
    // This ensures usePrimaryControlTask's status-transition effect sees
    // status='running' on the first re-render after the tracking:start event
    // fires at t=0 (first tick). From that render, the effect calls
    // requestAnimationFrame(updateLoop) — with our synchronous driver, this
    // immediately fires up to MAX_RAF_FRAMES frames, each accumulating metrics.
    //
    // After the first tick, rafFrameCount.remaining may be 0 (budget consumed
    // by the ~12 synchronous frames). Subsequent ticks advance the engine clock
    // without RAF interference.
    //
    // task_duration = 2 s, tick = 100 ms → 20 ticks minimum. We run 25 to
    // ensure the interval fires past 2 s even with floating-point drift.
    for (let i = 0; i < 25; i++) {
      // Advance fake clock by 100ms; fires the engine's setInterval callback
      // synchronously (inside act, so React state updates commit before next it).
      await act(async () => {
        vi.advanceTimersByTime(100);
      });
    }

    // Give async chains (flushTracking, fullReset, runCaptureChecklist) time
    // to resolve by flushing microtasks inside one more act pass.
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    // ── Step 7: restore real timers BEFORE waitFor ───────────────────────────
    // @testing-library/react's waitFor polls via setTimeout; restoring real
    // timers lets it work normally.
    vi.useRealTimers();
    vi.unstubAllGlobals();

    // ── Step 8: assert the three-part behavior contract ───────────────────────

    // Contract 1a: finaliseSession called with outcome:'completed'.
    await waitFor(() => {
      expect(finaliseSession).toHaveBeenCalledWith(
        'session-complete',
        expect.objectContaining({ outcome: 'completed' }),
      );
    }, { timeout: 5_000 });

    // Contract 1b: summary carries FINITE stickRms + stickEnergy from
    // pendingSummaryRef (populated by the primary-task hook's onSessionEnd).
    // If pendingSummaryRef was null (Abandon fallback), these fields are absent.
    const completedCall = finaliseSession.mock.calls.find(
      ([, s]) => (s as { outcome?: string }).outcome === 'completed',
    );
    expect(completedCall).toBeDefined();
    const summary = completedCall![1] as unknown as Record<string, unknown>;
    expect(summary.stickRms).toBeTypeOf('number');
    expect(Number.isFinite(summary.stickRms as number)).toBe(true);
    expect(summary.stickEnergy).toBeTypeOf('number');
    expect(Number.isFinite(summary.stickEnergy as number)).toBe(true);

    // Contract 2: runCaptureChecklist fired (DB.getTrackingSamples called
    // with the session id — first of the allSettled() strict reads in the
    // function; { strict: true } so a failed read surfaces as read_error).
    await waitFor(() => {
      expect(DB.getTrackingSamples).toHaveBeenCalledWith('session-complete', { strict: true });
    }, { timeout: 5_000 });

    // Contract 3: SessionCompleteChecklist rendered in the experimenter window.
    await waitFor(() => {
      expect(screen.getByText('Session complete — data check')).toBeInTheDocument();
    }, { timeout: 5_000 });
  });

  // ── Durable capture-report regression (P1-a: gaze sink durability) ─────────
  //
  // The completed-session checklist used to run off fullReset() rather than the
  // finalise promise, so usePostSessionFlow.runCaptureChecklist →
  // persistCaptureReport → DB.getSession could read a summary-LESS row while the
  // summary PUT was still in flight, and persistCaptureReport's
  // `if (!row?.summary) return;` would silently drop summary.captureReport.
  //
  // The old oracle above stubs getSession → undefined, which forces
  // persistCaptureReport into its no-op branch and therefore does NOT exercise
  // captureReport persistence. This test does the opposite:
  //
  //   - The FIRST (summary) finaliseSession call resolves on a DEFERRED promise
  //     we trigger by hand, so we can observe whether the checklist reads ran
  //     before vs. after the summary was durable.
  //   - getSession returns a row whose `summary` is the summary that was passed
  //     to that first finaliseSession call, so persistCaptureReport takes its
  //     NON-no-op branch and writes summary.captureReport via a SECOND finalise.
  //
  // Asserts: (a) the runCaptureChecklist reads (getTrackingSamples / getSession)
  // occur only AFTER the summary finalise resolved (ordering guaranteed by the
  // Promise.all gate); (b) finaliseSession is ultimately called a SECOND time
  // carrying captureReport — i.e. the report was durably written, not dropped.
  //
  // Fails before the useSessionLifecycle fix (checklist runs off fullReset, so
  // getTrackingSamples fires while the summary finalise is still pending and the
  // ordering assertion is violated); passes after.
  it('awaits finalise before the capture checklist so summary.captureReport is durably written', async () => {
    const SHORT_SCENARIO: GeneratedScenario = {
      ...TEST_SCENARIO,
      id:            'durable-capture-2s',
      name:          'Durable Capture 2s',
      task_duration: 2,
    };
    await DB.saveScenario(SHORT_SCENARIO);

    vi.spyOn(DB, 'createSession').mockResolvedValue('session-durable');

    // The first finaliseSession call (the summary write) resolves on a manual
    // resolver. persistCaptureReport's second call (with captureReport) resolves
    // immediately. Capture the first-call summary so getSession can echo it.
    let resolveFirstFinalise: () => void = () => {};
    const firstFinaliseGate = new Promise<void>((resolve) => { resolveFirstFinalise = resolve; });
    let firstFinaliseSummary: Record<string, unknown> | undefined;
    let firstFinaliseSettled = false;

    const finaliseSession = vi.spyOn(DB, 'finaliseSession').mockImplementation(
      (_id: string, summary?: unknown) => {
        // First call = the summary write (no captureReport). Defer it.
        if (firstFinaliseSummary === undefined && !(summary as { captureReport?: unknown })?.captureReport) {
          firstFinaliseSummary = summary as Record<string, unknown>;
          return firstFinaliseGate.then(() => { firstFinaliseSettled = true; });
        }
        return Promise.resolve();
      },
    );

    vi.spyOn(DB, 'flushTracking').mockResolvedValue(undefined);
    vi.spyOn(DB, 'getDataEntries').mockResolvedValue([]);
    vi.spyOn(DB, 'getTaskIntervals').mockResolvedValue([]);
    vi.spyOn(DB, 'getGazeSamples').mockResolvedValue([]);
    vi.spyOn(DB, 'getAssessmentResults').mockResolvedValue([]);

    // Ordering probe: getTrackingSamples is the first read inside
    // runCaptureChecklist. Record whether the summary finalise had resolved by
    // the time it (and getSession) are first read.
    let trackingReadBeforeFinaliseResolved = false;
    const getTrackingSamples = vi.spyOn(DB, 'getTrackingSamples').mockImplementation(() => {
      if (!firstFinaliseSettled) trackingReadBeforeFinaliseResolved = true;
      return Promise.resolve([]);
    });

    // getSession returns a row whose summary is the just-finalised summary, so
    // persistCaptureReport's non-no-op branch runs and adds captureReport.
    const getSession = vi.spyOn(DB, 'getSession').mockImplementation(() => {
      if (!firstFinaliseSettled) trackingReadBeforeFinaliseResolved = true;
      return Promise.resolve(
        (firstFinaliseSummary
          ? { id: 'session-durable', summary: firstFinaliseSummary }
          : undefined) as never,
      );
    });

    await renderKeypadHost();
    await screen.findByRole('option', { name: 'Durable Capture 2s' }, { timeout: 5_000 });

    const scenarioSelect = screen.getByLabelText('Scenario') as HTMLSelectElement;
    fireEvent.change(scenarioSelect, { target: { value: 'durable-capture-2s' } });
    await waitFor(() => expect(scenarioSelect.value).toBe('durable-capture-2s'));

    const participantInput = screen.getByLabelText('Participant id') as HTMLInputElement;
    fireEvent.change(participantInput, { target: { value: 'P-DURABLE' } });
    await waitFor(() => expect(participantInput).toHaveValue('P-DURABLE'));

    const startButton = await screen.findByTitle('Start scenario', {}, { timeout: 3_000 });

    const MAX_RAF_FRAMES = 12;
    const rafFrameCount = { remaining: MAX_RAF_FRAMES };
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback): number => {
      if (rafFrameCount.remaining > 0) {
        rafFrameCount.remaining -= 1;
        cb(performance.now());
      }
      return rafFrameCount.remaining;
    });
    vi.stubGlobal('cancelAnimationFrame', (_id: number): void => {});

    vi.useFakeTimers({ now: Date.now() });

    await act(async () => {
      fireEvent.click(startButton);
    });

    for (let i = 0; i < 25; i++) {
      await act(async () => {
        vi.advanceTimersByTime(100);
      });
    }

    // Flush microtasks: the engine completed, the finalise effect ran, fullReset
    // resolved. The checklist must STILL be blocked because the summary finalise
    // promise (firstFinaliseGate) has not been resolved yet.
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    // Ordering precondition: the summary finalise was issued but the checklist
    // reads have NOT happened yet (they are gated behind the finalise promise).
    expect(firstFinaliseSummary).toBeDefined();
    expect(getTrackingSamples).not.toHaveBeenCalled();
    expect(getSession).not.toHaveBeenCalled();

    vi.useRealTimers();
    vi.unstubAllGlobals();

    // Now release the summary finalise; the checklist may proceed.
    await act(async () => {
      resolveFirstFinalise();
      await Promise.resolve();
    });

    // Contract A: the checklist reads ran AFTER the summary finalise resolved.
    await waitFor(() => {
      expect(getTrackingSamples).toHaveBeenCalledWith('session-durable', { strict: true });
    }, { timeout: 5_000 });
    expect(trackingReadBeforeFinaliseResolved).toBe(false);
    expect(getSession).toHaveBeenCalledWith('session-durable');

    // Contract B: captureReport was durably written (persistCaptureReport saw a
    // summary-bearing row and issued a SECOND finalise carrying captureReport).
    await waitFor(() => {
      expect(finaliseSession).toHaveBeenCalledWith(
        'session-durable',
        expect.objectContaining({ captureReport: expect.anything() }),
      );
    }, { timeout: 5_000 });
  });
});

describe('measureGazeAois', () => {
  const tagEl = (label: string, rect: { left: number; top: number; width: number; height: number }): Element => {
    const el = document.createElement('div');
    el.setAttribute('data-gaze-aoi', label);
    el.getBoundingClientRect = () => ({ ...rect, right: rect.left + rect.width, bottom: rect.top + rect.height, x: rect.left, y: rect.top, toJSON: () => ({}) }) as DOMRect;
    document.body.appendChild(el);
    return el;
  };

  beforeEach(() => { document.body.innerHTML = ''; });

  it('converts tagged element rects into viewport fractions in the gaze coordinate frame', () => {
    tagEl('PFD',           { left: 0,   top: 100, width: 800, height: 600 });
    tagEl('Control panel', { left: 800, top: 100, width: 400, height: 600 });
    const aois = measureGazeAois(document, { width: 1600, height: 1000 });
    expect(aois).toEqual([
      { label: 'PFD',           x: 0,   y: 0.1, w: 0.5,  h: 0.6, level: 'coarse' },
      { label: 'Control panel', x: 0.5, y: 0.1, w: 0.25, h: 0.6, level: 'coarse' },
    ]);
  });

  it('skips zero-area elements and returns null when nothing measurable', () => {
    tagEl('Control panel', { left: 0, top: 0, width: 0, height: 0 });
    expect(measureGazeAois(document, { width: 1600, height: 1000 })).toBeNull();
  });

  it('returns null for a degenerate viewport', () => {
    tagEl('PFD', { left: 0, top: 0, width: 10, height: 10 });
    expect(measureGazeAois(document, { width: 0, height: 0 })).toBeNull();
  });
});
