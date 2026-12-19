/**
 * ExperimentRunner state-machine tests — TDD.
 *
 * Driving 8 full real PFDHost trials end-to-end is too heavy; these tests
 * exercise the ORCHESTRATION state machine. PFDHost is mocked with a stub that
 * surfaces the driver's `trialIndex` and a button that invokes
 * `driver.onTrialComplete()`, so we can step the runner trial-by-trial without
 * a real flight simulation.
 *
 * Seams:
 *  - useScenarios reads from DB → we seed a complete synthetic catalog so
 *    ConfigDialog can build a valid 8-slot sequence.
 *  - PFDHost is vi.mock'd to a lightweight stub.
 *  - The IDB adapter is active under MODE=test (see utils/db.ts).
 */

import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as DbModule from '../utils/db';
const { DB } = DbModule;
import { modalityOrderFor } from '../experiment/latinSquare';
import type { GeneratedScenario } from '../scenarios/types';
import type { ExperimentRun, TrialSlot } from '../experiment/experimentRun';

// ── PFDHost stub ─────────────────────────────────────────────────────────────
// Renders the driven trial index and a "complete trial" button wired to the
// driver. Replaces the real flight simulation so the runner's phase machine is
// the unit under test.
vi.mock('../components/pfd/PFDHost', () => ({
  PFDHost: ({ driver }: { driver?: { trialIndex: number; onTrialComplete: () => void } }) => (
    <div data-testid="pfd-stub">
      <span data-testid="pfd-trial-index">{driver ? driver.trialIndex : 'none'}</span>
      <button type="button" onClick={() => driver?.onTrialComplete()}>
        Complete trial (stub)
      </button>
    </div>
  ),
}));

// ── GazeCalibrator stub ──────────────────────────────────────────────────────
// The real calibrator pulls in WebGazer/Tobii adapters; stub it to expose the
// Ready / Cancel hooks the runner wires to advance past gaze.
vi.mock('../components/gaze/GazeCalibrator', () => ({
  GazeCalibrator: ({ onReady, onCancel }: { onReady?: (q: unknown) => void; onCancel?: () => void }) => (
    <div data-testid="gaze-stub">
      <button type="button" onClick={() => onReady?.({ pass: true })}>Gaze ready (stub)</button>
      <button type="button" onClick={() => onCancel?.()}>Skip gaze (stub)</button>
    </div>
  ),
}));

import { ExperimentRunner, findModalityHighLoadSessionId, verifyExperimentRunCompleteness } from './ExperimentRunner';

// ── Synthetic complete scenario catalog (mirrors ConfigDialog.test) ──────────

const TOUCH    = 'touch.keypad';
const VOICE    = 'voice.handsfree';
const JOYSTICK = 'physical.joystick.keypad';

function makeScenario(
  overrides: Partial<GeneratedScenario> & Pick<GeneratedScenario, 'id' | 'name' | 'scenarioType'>,
): GeneratedScenario {
  return {
    task_duration: 180,
    requireParticipantId: true,
    sensitivity: 3,
    autoSolverEnabled: false,
    autoSolverWindows: [],
    callOuts: [],
    events: [],
    disturbance: overrides.disturbance ?? { preset: 'low' },
    ...overrides,
  } as GeneratedScenario;
}

// Set-labelled catalog: 2 baselines + 3 sets × 2 loads = 8 scenarios.
// Names use "Set A/B/C" + "low/high" — NO modality id in name (set-based assignment).
// Fixed bijection: sorted labels (A,B,C) → STUDY_MODALITIES (touch, voice, joystick).
const CATALOG: GeneratedScenario[] = [
  makeScenario({ id: 'bl-low',  name: 'Baseline Low',  scenarioType: 'baseline', disturbance: { preset: 'low'  } }),
  makeScenario({ id: 'bl-high', name: 'Baseline High', scenarioType: 'baseline', disturbance: { preset: 'high' } }),
  makeScenario({ id: 'tk-low',  name: 'Scenario Set A Low',  scenarioType: 'experiment', disturbance: { preset: 'low'  } }),
  makeScenario({ id: 'tk-high', name: 'Scenario Set A High', scenarioType: 'experiment', disturbance: { preset: 'high' } }),
  makeScenario({ id: 'vh-low',  name: 'Scenario Set B Low',  scenarioType: 'experiment', disturbance: { preset: 'low'  } }),
  makeScenario({ id: 'vh-high', name: 'Scenario Set B High', scenarioType: 'experiment', disturbance: { preset: 'high' } }),
  makeScenario({ id: 'jk-low',  name: 'Scenario Set C Low',  scenarioType: 'experiment', disturbance: { preset: 'low'  } }),
  makeScenario({ id: 'jk-high', name: 'Scenario Set C High', scenarioType: 'experiment', disturbance: { preset: 'high' } }),
];

let dbSeq = 0;

function renderRunner() {
  return render(
    <MemoryRouter initialEntries={['/experiment']}>
      <ExperimentRunner />
    </MemoryRouter>,
  );
}

/** Drive ConfigDialog → Begin (participant 1). */
async function beginRun() {
  const input = await screen.findByLabelText(/participant/i);
  fireEvent.change(input, { target: { value: '1' } });
  const beginBtn = await screen.findByRole('button', { name: /^begin$/i });
  await waitFor(() => expect(beginBtn).not.toBeDisabled(), { timeout: 5_000 });
  fireEvent.click(beginBtn);
}

/** Seed an in_progress run whose 8 trials are all completed (with TLX + MRQ),
 *  so the runner resumes straight to end-block usability. */
async function seedFullyTrialledRun(runId: string) {
  const modalityOrder = modalityOrderFor(1); // [TOUCH, VOICE, JOY]
  const trialSequence: TrialSlot[] = [
    { trialIndex: 0, modalityId: null, scenarioId: 'bl-low',  scenarioType: 'baseline', load: 'low'  },
    { trialIndex: 1, modalityId: null, scenarioId: 'bl-high', scenarioType: 'baseline', load: 'high' },
    { trialIndex: 2, modalityId: modalityOrder[0], scenarioId: 'tk-low',  scenarioType: 'experiment', load: 'low'  },
    { trialIndex: 3, modalityId: modalityOrder[0], scenarioId: 'tk-high', scenarioType: 'experiment', load: 'high' },
    { trialIndex: 4, modalityId: modalityOrder[1], scenarioId: 'vh-low',  scenarioType: 'experiment', load: 'low'  },
    { trialIndex: 5, modalityId: modalityOrder[1], scenarioId: 'vh-high', scenarioType: 'experiment', load: 'high' },
    { trialIndex: 6, modalityId: modalityOrder[2], scenarioId: 'jk-low',  scenarioType: 'experiment', load: 'low'  },
    { trialIndex: 7, modalityId: modalityOrder[2], scenarioId: 'jk-high', scenarioType: 'experiment', load: 'high' },
  ];
  await DB.createExperimentRun({
    id: runId,
    participantId: '1',
    modalityOrder,
    trialSequence,
    createdAt: new Date().toISOString(),
  });

  // Finalise a completed session for EVERY trial (so resume → endUsability).
  // Capture the high-load session ids per modality so we can read them back.
  const highLoadSessionId: Record<string, string> = {};
  for (const slot of trialSequence) {
    const sid = await DB.createSession({
      sessionType: slot.scenarioType === 'baseline' ? 'baseline' : 'experiment',
      interactionStyle: 'keypad',
      scenarioId: slot.scenarioId,
      runId,
      trialIndex: slot.trialIndex,
    });
    await DB.finaliseSession(sid, { endedAt: new Date(), durationS: 180, outcome: 'completed' });
    await DB.submitAssessmentResult(sid, { assessmentType: 'nasa-tlx', response: {} as any, completedAt: new Date().toISOString(), durationMs: 1 });
    await DB.submitAssessmentResult(sid, { assessmentType: 'mrq', response: {} as any, completedAt: new Date().toISOString(), durationMs: 1 });
    if (slot.load === 'high' && slot.modalityId) highLoadSessionId[slot.modalityId] = sid;
  }
  return { modalityOrder, trialSequence, highLoadSessionId };
}

describe('ExperimentRunner', () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    await DB._resetForTests({ name: `flidis-experiment-runner-test-${++dbSeq}-${Date.now()}` });
    for (const s of CATALOG) await DB.saveScenario(s);
  });

  it('ConfigDialog Begin creates the run row and shows the gaze step', async () => {
    renderRunner();
    await beginRun();

    // Run row persisted with status in_progress.
    let run: ExperimentRun | null = null;
    await waitFor(async () => {
      const runs = await DB.listInProgressExperimentRuns();
      expect(runs).toHaveLength(1);
      run = runs[0];
    }, { timeout: 5_000 });

    expect(run!.participantId).toBe('FLIDIS001');
    expect(run!.trialSequence).toHaveLength(8);
    expect(run!.status).toBe('in_progress');

    // Gaze step shown.
    expect(await screen.findByTestId('gaze-stub')).toBeInTheDocument();
  });

  it('skipping gaze advances to the first intermission (trial 1 of 8)', async () => {
    renderRunner();
    await beginRun();

    fireEvent.click(await screen.findByRole('button', { name: /skip gaze \(stub\)/i }));

    await screen.findByText(/trial 1 of 8/i);
  });

  it('keeps intermission Begin disabled while persistence is still probing', async () => {
    vi.spyOn(DbModule, 'checkPersistenceStatus').mockReturnValue(new Promise(() => undefined));
    vi.spyOn(DbModule, 'subscribePersistenceStatus').mockReturnValue(() => undefined);

    renderRunner();
    await beginRun();
    fireEvent.click(await screen.findByRole('button', { name: /skip gaze \(stub\)/i }));

    await screen.findByText(/trial 1 of 8/i);
    const begins = screen.getAllByRole('button', { name: /^begin$/i });
    expect(begins[begins.length - 1]).toBeDisabled();
  });

  it('keeps intermission Begin disabled when persistence is offline', async () => {
    vi.spyOn(DbModule, 'checkPersistenceStatus').mockResolvedValue({ available: false, disabled: true, reason: 'server_unavailable', driver: 'local-sqlite-api' });
    vi.spyOn(DbModule, 'subscribePersistenceStatus').mockReturnValue(() => undefined);

    renderRunner();
    await beginRun();
    fireEvent.click(await screen.findByRole('button', { name: /skip gaze \(stub\)/i }));

    await screen.findByText(/trial 1 of 8/i);
    const begins = screen.getAllByRole('button', { name: /^begin$/i });
    await waitFor(() => expect(begins[begins.length - 1]).toBeDisabled());
  });

  it('enables intermission Begin once persistence is online', async () => {
    vi.spyOn(DbModule, 'checkPersistenceStatus').mockResolvedValue({ available: true, disabled: false, driver: 'local-sqlite-api' });
    vi.spyOn(DbModule, 'subscribePersistenceStatus').mockReturnValue(() => undefined);

    renderRunner();
    await beginRun();
    fireEvent.click(await screen.findByRole('button', { name: /skip gaze \(stub\)/i }));

    await screen.findByText(/trial 1 of 8/i);
    const begins = screen.getAllByRole('button', { name: /^begin$/i });
    await waitFor(() => expect(begins[begins.length - 1]).not.toBeDisabled());
  });

  it('completing all 8 trials advances to end-block usability', async () => {
    renderRunner();
    await beginRun();
    fireEvent.click(await screen.findByRole('button', { name: /gaze ready \(stub\)/i })); // gaze ready

    for (let i = 0; i < 8; i++) {
      // Intermission → Begin → trial stub → complete trial
      await screen.findByText(new RegExp(`trial ${i + 1} of 8`, 'i'));
      const begins = screen.getAllByRole('button', { name: /^begin$/i });
      fireEvent.click(begins[begins.length - 1]);

      const stub = await screen.findByTestId('pfd-stub');
      expect(within(stub).getByTestId('pfd-trial-index').textContent).toBe(String(i));
      fireEvent.click(within(stub).getByRole('button', { name: /complete trial/i }));
    }

    // End-block usability appears (rating modality 1 of 3).
    await screen.findByText(/rating modality 1 of 3/i);
  });

  it('does not complete when usability cannot be anchored to high-load sessions', async () => {
    renderRunner();
    await beginRun();
    fireEvent.click(await screen.findByRole('button', { name: /skip gaze \(stub\)/i }));

    for (let i = 0; i < 8; i++) {
      await screen.findByText(new RegExp(`trial ${i + 1} of 8`, 'i'));
      const begins = screen.getAllByRole('button', { name: /^begin$/i });
      fireEvent.click(begins[begins.length - 1]);
      const stub = await screen.findByTestId('pfd-stub');
      fireEvent.click(within(stub).getByRole('button', { name: /complete trial/i }));
    }

    // Complete each modality's usability form, then the ranking.
    await screen.findByText(/rating modality 1 of 3/i);
    for (let i = 0; i < 3; i++) {
      await screen.findByText(new RegExp(`rating modality ${i + 1} of 3`, 'i'));
      await completeUsabilityForm();
    }

    // Ranking screen → submit.
    await submitRanking();

    await screen.findByRole('alert');
    expect(screen.getByText(/usability rating not saved/i)).toBeInTheDocument();
    expect(screen.getByText(/could not locate the completed high-load session for touch keypad/i)).toBeInTheDocument();
    expect(screen.queryByText(/experiment complete/i)).not.toBeInTheDocument();
    const runs = await DB.listInProgressExperimentRuns();
    expect(runs).toHaveLength(1);
  });

  it('resumes a pre-seeded in_progress run at the first incomplete intermission', async () => {
    // Seed a run with the first 3 trials completed.
    const modalityOrder = modalityOrderFor(1);
    const trialSequence: TrialSlot[] = [
      { trialIndex: 0, modalityId: null, scenarioId: 'bl-low',  scenarioType: 'baseline', load: 'low'  },
      { trialIndex: 1, modalityId: null, scenarioId: 'bl-high', scenarioType: 'baseline', load: 'high' },
      { trialIndex: 2, modalityId: modalityOrder[0], scenarioId: 'tk-low',  scenarioType: 'experiment', load: 'low'  },
      { trialIndex: 3, modalityId: modalityOrder[0], scenarioId: 'tk-high', scenarioType: 'experiment', load: 'high' },
      { trialIndex: 4, modalityId: modalityOrder[1], scenarioId: 'vh-low',  scenarioType: 'experiment', load: 'low'  },
      { trialIndex: 5, modalityId: modalityOrder[1], scenarioId: 'vh-high', scenarioType: 'experiment', load: 'high' },
      { trialIndex: 6, modalityId: modalityOrder[2], scenarioId: 'jk-low',  scenarioType: 'experiment', load: 'low'  },
      { trialIndex: 7, modalityId: modalityOrder[2], scenarioId: 'jk-high', scenarioType: 'experiment', load: 'high' },
    ];
    await DB.createExperimentRun({
      id: 'resume-run',
      participantId: '1',
      modalityOrder,
      trialSequence,
      createdAt: new Date().toISOString(),
    });
    // Complete trials 0, 1, 2.
    for (const idx of [0, 1, 2]) {
      const sid = await DB.createSession({
        sessionType: idx < 2 ? 'baseline' : 'experiment',
        interactionStyle: 'keypad',
        scenarioId: trialSequence[idx].scenarioId,
        runId: 'resume-run',
        trialIndex: idx,
      });
      await DB.finaliseSession(sid, { endedAt: new Date(), durationS: 180, outcome: 'completed' });
    }

    renderRunner();

    // Resumes at trial 4 (index 3) — NOT config, NOT gaze.
    await screen.findByText(/trial 4 of 8/i);
    expect(screen.queryByLabelText(/participant/i)).not.toBeInTheDocument();
    expect(screen.queryByTestId('gaze-stub')).not.toBeInTheDocument();
  });

  it('abandoning from an intermission marks the run abandoned and returns to config', async () => {
    // Seed an in_progress run with NO completed trials → resumes to the first
    // intermission (trial 1 of 8).
    const modalityOrder = modalityOrderFor(1);
    const trialSequence: TrialSlot[] = [
      { trialIndex: 0, modalityId: null, scenarioId: 'bl-low',  scenarioType: 'baseline', load: 'low'  },
      { trialIndex: 1, modalityId: null, scenarioId: 'bl-high', scenarioType: 'baseline', load: 'high' },
      { trialIndex: 2, modalityId: modalityOrder[0], scenarioId: 'tk-low',  scenarioType: 'experiment', load: 'low'  },
      { trialIndex: 3, modalityId: modalityOrder[0], scenarioId: 'tk-high', scenarioType: 'experiment', load: 'high' },
      { trialIndex: 4, modalityId: modalityOrder[1], scenarioId: 'vh-low',  scenarioType: 'experiment', load: 'low'  },
      { trialIndex: 5, modalityId: modalityOrder[1], scenarioId: 'vh-high', scenarioType: 'experiment', load: 'high' },
      { trialIndex: 6, modalityId: modalityOrder[2], scenarioId: 'jk-low',  scenarioType: 'experiment', load: 'low'  },
      { trialIndex: 7, modalityId: modalityOrder[2], scenarioId: 'jk-high', scenarioType: 'experiment', load: 'high' },
    ];
    await DB.createExperimentRun({
      id: 'abandon-run',
      participantId: '1',
      modalityOrder,
      trialSequence,
      createdAt: new Date().toISOString(),
    });

    renderRunner();
    await screen.findByText(/trial 1 of 8/i);

    // Abandon → two-step confirm.
    fireEvent.click(screen.getByRole('button', { name: /^abandon experiment$/i }));
    fireEvent.click(screen.getByRole('button', { name: /confirm abandon/i }));

    // The run is marked abandoned…
    await waitFor(async () => {
      const r = await DB.getExperimentRun('abandon-run');
      expect(r?.status).toBe('abandoned');
    });
    // …and the runner returns to config (participant input visible again).
    expect(await screen.findByLabelText(/participant/i)).toBeInTheDocument();
  });

  it('persists each modality usability rating onto its high-load completed session (round-trip, spec §6.4)', async () => {
    // Seed a fully-completed in_progress run so the runner resumes straight to
    // end-block usability, then complete all 3 usability forms and assert each
    // flidis-usability row landed on the CORRECT high-load session id. This is
    // the real wiring (DB.createSession → finaliseSession → submitAssessmentResult
    // → getAssessmentResults), not the pure lookup unit test below.
    const { modalityOrder, trialSequence, highLoadSessionId } = await seedFullyTrialledRun('rt-run');
    expect(Object.keys(highLoadSessionId)).toHaveLength(3);

    renderRunner();

    // Resumes straight to end-block usability (all 8 trials complete).
    await screen.findByText(/rating modality 1 of 3/i);

    // Complete all three modality usability forms.
    for (let i = 0; i < 3; i++) {
      await screen.findByText(new RegExp(`rating modality ${i + 1} of 3`, 'i'));
      await completeUsabilityForm();
    }

    // Usability persistence is DEFERRED to ranking submit (append-only store; one
    // write per modality with final values). Submit the ranking to flush.
    await screen.findByText(/rank the control methods/i);
    fireEvent.click(await findEnabledButton(/^submit$/i));

    // Each modality's flidis-usability row must be on its OWN high-load session.
    for (const modalityId of modalityOrder) {
      const sid = highLoadSessionId[modalityId];
      await waitFor(async () => {
        const results = await DB.getAssessmentResults(sid);
        const usability = results.filter(r => r.assessmentType === 'flidis-usability');
        expect(usability).toHaveLength(1);
      }, { timeout: 5_000 });
    }

    // Cross-check: no flidis-usability rating leaked onto a low-load session.
    const lowLoadSlot = trialSequence.find(s => s.load === 'low' && s.modalityId)!;
    const lowSessions = (await DB.listSessions()).filter(
      s => s.params.runId === 'rt-run' && s.params.trialIndex === lowLoadSlot.trialIndex,
    );
    expect(lowSessions).toHaveLength(1);
    const lowResults = await DB.getAssessmentResults(lowSessions[0].id);
    expect(lowResults.filter(r => r.assessmentType === 'flidis-usability')).toHaveLength(0);
  });

  it('keeps exactly one usability row per modality when one was already written, and still completes (B2)', async () => {
    // Regression: a retried end-block submit re-wrote every modality's rating.
    // The store is append-only and completeness needs exactly one row, so the
    // run could never complete. A row left by an earlier attempt must be kept.
    const { modalityOrder, highLoadSessionId } = await seedFullyTrialledRun('retry-run');
    await DB.submitAssessmentResult(highLoadSessionId[modalityOrder[0]], {
      assessmentType: 'flidis-usability', response: {} as any,
      completedAt: new Date().toISOString(), durationMs: 1,
    });

    renderRunner();
    for (let i = 0; i < 3; i++) {
      await screen.findByText(new RegExp(`rating modality ${i + 1} of 3`, 'i'));
      await completeUsabilityForm();
    }
    await screen.findByText(/rank the control methods/i);
    fireEvent.click(await findEnabledButton(/^submit$/i));

    await screen.findByText(/experiment complete/i, undefined, { timeout: 5_000 });
    for (const modalityId of modalityOrder) {
      const results = await DB.getAssessmentResults(highLoadSessionId[modalityId]);
      expect(results.filter(r => r.assessmentType === 'flidis-usability')).toHaveLength(1);
    }
  });

  it('verifyExperimentRunCompleteness reports missing assessments and usability before completion', async () => {
    const run: ExperimentRun = {
      id: 'r-check',
      participantId: '1',
      status: 'in_progress',
      modalityOrder: [TOUCH],
      trialSequence: [
        { trialIndex: 0, modalityId: null, scenarioId: 'bl-low', scenarioType: 'baseline', load: 'low' },
        { trialIndex: 1, modalityId: null, scenarioId: 'bl-high', scenarioType: 'baseline', load: 'high' },
        { trialIndex: 2, modalityId: TOUCH, scenarioId: 'tk-low', scenarioType: 'experiment', load: 'low' },
        { trialIndex: 3, modalityId: TOUCH, scenarioId: 'tk-high', scenarioType: 'experiment', load: 'high' },
        { trialIndex: 4, modalityId: VOICE, scenarioId: 'vh-low', scenarioType: 'experiment', load: 'low' },
        { trialIndex: 5, modalityId: VOICE, scenarioId: 'vh-high', scenarioType: 'experiment', load: 'high' },
        { trialIndex: 6, modalityId: JOYSTICK, scenarioId: 'jk-low', scenarioType: 'experiment', load: 'low' },
        { trialIndex: 7, modalityId: JOYSTICK, scenarioId: 'jk-high', scenarioType: 'experiment', load: 'high' },
      ],
      ranking: null,
      createdAt: '2026-07-07T00:00:00.000Z',
      completedAt: null,
    };
    const sessions = Array.from({ length: 8 }, (_, i) => ({
      id: `s-${i}`,
      createdAt: new Date(),
      params: { runId: 'r-check', trialIndex: i, sessionType: i < 2 ? 'baseline' as const : 'experiment' as const, interactionStyle: 'keypad' as const },
      summary: { endedAt: new Date(), durationS: 1, outcome: 'completed' as const },
    }));
    const check = await verifyExperimentRunCompleteness(
      run,
      sessions,
      async id => id === 's-0' ? [{ assessmentType: 'nasa-tlx', response: {} as any, completedAt: '', durationMs: 1 }] : [],
      null,
    );
    expect(check.ok).toBe(false);
    expect(check.errors.join(' ')).toMatch(/Missing MRQ/);
    expect(check.errors.join(' ')).toMatch(/Missing FLIDIS-Usability/);
    expect(check.errors.join(' ')).toMatch(/Missing cross-modality ranking/);
  });

  it('findModalityHighLoadSessionId locates the modality high-load completed session', () => {
    const run: ExperimentRun = {
      id: 'r1',
      participantId: '1',
      status: 'in_progress',
      modalityOrder: [TOUCH, VOICE, JOYSTICK],
      trialSequence: [
        { trialIndex: 0, modalityId: null,  scenarioId: 'bl-low',  scenarioType: 'baseline', load: 'low'  },
        { trialIndex: 1, modalityId: null,  scenarioId: 'bl-high', scenarioType: 'baseline', load: 'high' },
        { trialIndex: 2, modalityId: TOUCH, scenarioId: 'tk-low',  scenarioType: 'experiment', load: 'low'  },
        { trialIndex: 3, modalityId: TOUCH, scenarioId: 'tk-high', scenarioType: 'experiment', load: 'high' },
      ],
      ranking: null,
      createdAt: '2026-06-30T00:00:00.000Z',
      completedAt: null,
    };
    const sessions = [
      { id: 's-low',  createdAt: new Date(), params: { runId: 'r1', trialIndex: 2, sessionType: 'experiment' as const, interactionStyle: 'keypad' as const }, summary: { endedAt: new Date(), durationS: 1, outcome: 'completed' as const } },
      { id: 's-high', createdAt: new Date(), params: { runId: 'r1', trialIndex: 3, sessionType: 'experiment' as const, interactionStyle: 'keypad' as const }, summary: { endedAt: new Date(), durationS: 1, outcome: 'completed' as const } },
    ];
    expect(findModalityHighLoadSessionId(run, TOUCH, sessions)).toBe('s-high');
    // No high-load session for VOICE in this set.
    expect(findModalityHighLoadSessionId(run, VOICE, sessions)).toBeNull();
  });
});

// ── Form helpers ─────────────────────────────────────────────────────────────

/** Complete a FlidisUsabilityAssessment: touch every Likert range, then submit. */
async function completeUsabilityForm(): Promise<void> {
  // Each range starts at 3 and must register an onChange to count as "touched";
  // set to 4 so the value genuinely changes and fires onChange in jsdom.
  const ranges = Array.from(document.querySelectorAll('input[type="range"]')) as HTMLInputElement[];
  for (const r of ranges) fireEvent.change(r, { target: { value: '4' } });
  const submit = await findEnabledButton(/^submit$/i);
  fireEvent.click(submit);
}

async function findEnabledButton(re: RegExp): Promise<HTMLButtonElement> {
  const btns = Array.from(document.querySelectorAll('button')) as HTMLButtonElement[];
  const match = btns.find(b => re.test((b.textContent ?? '').trim()) && !b.disabled);
  if (!match) throw new Error(`no enabled button matching ${re}`);
  return match;
}

async function submitRanking(): Promise<void> {
  // Default ranks (all 1) are valid; just submit.
  const submit = await findEnabledButton(/^submit$/i);
  fireEvent.click(submit);
}
