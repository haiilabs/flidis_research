/**
 * Tests for useExperimentRun hook — IDB-backed (MODE=test via fake-indexeddb).
 *
 * TDD: RED written first, GREEN after implementation.
 *
 * Covers:
 *  - createRun persists + loadInProgressRun returns it
 *  - nextIncompleteIndex: finds first trialIndex lacking a completed session
 *  - completeRun transitions status + loadInProgressRun returns null
 *  - abandonRun transitions status
 *  - setRanking merges ranking into the run
 *  - listInProgressExperimentRuns (IDB) returns newest-first by createdAt (carry-forward)
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { DB } from '../utils/db';
import { useExperimentRun } from './useExperimentRun';
import type { TrialSlot } from './experimentRun';

/** Unique DB name per test → no cross-test contamination. */
function freshDbName(label: string): string {
  return `flidis-test-uer-${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/** 8-slot trial sequence fixture used across tests. */
const TRIAL_SEQUENCE: TrialSlot[] = [
  { trialIndex: 0, modalityId: null,     scenarioId: 'bl-low',  scenarioType: 'baseline',   load: 'low'  },
  { trialIndex: 1, modalityId: null,     scenarioId: 'bl-high', scenarioType: 'baseline',   load: 'high' },
  { trialIndex: 2, modalityId: 'touch',  scenarioId: 't-low',   scenarioType: 'experiment', load: 'low'  },
  { trialIndex: 3, modalityId: 'touch',  scenarioId: 't-high',  scenarioType: 'experiment', load: 'high' },
  { trialIndex: 4, modalityId: 'voice',  scenarioId: 'v-low',   scenarioType: 'experiment', load: 'low'  },
  { trialIndex: 5, modalityId: 'voice',  scenarioId: 'v-high',  scenarioType: 'experiment', load: 'high' },
  { trialIndex: 6, modalityId: 'keypad', scenarioId: 'k-low',   scenarioType: 'experiment', load: 'low'  },
  { trialIndex: 7, modalityId: 'keypad', scenarioId: 'k-high',  scenarioType: 'experiment', load: 'high' },
];

/** Helper: create a finalised completed session tagged with runId + trialIndex. */
async function makeCompletedSession(runId: string, trialIndex: number): Promise<string> {
  const sessionId = await DB.createSession({
    sessionType: 'experiment',
    interactionStyle: 'keypad',
    scenarioId: TRIAL_SEQUENCE[trialIndex].scenarioId,
    runId,
    trialIndex,
  });
  await DB.finaliseSession(sessionId, {
    endedAt: new Date(),
    durationS: 180,
    outcome: 'completed',
  });
  return sessionId;
}

describe('useExperimentRun', () => {
  let hook: ReturnType<typeof useExperimentRun>;

  beforeEach(async () => {
    await DB._resetForTests({ name: freshDbName('hook') });
    hook = useExperimentRun();
  });

  // ── createRun + loadInProgressRun ────────────────────────────────────

  it('createRun persists the run and loadInProgressRun returns it', async () => {
    await hook.createRun({
      id: 'run-A',
      participantId: 'P1',
      modalityOrder: ['touch', 'voice', 'keypad'],
      trialSequence: TRIAL_SEQUENCE,
      createdAt: '2026-06-30T10:00:00.000Z',
    });

    const run = await hook.loadInProgressRun();
    expect(run).not.toBeNull();
    expect(run!.id).toBe('run-A');
    expect(run!.status).toBe('in_progress');
    expect(run!.participantId).toBe('P1');
    expect(run!.trialSequence).toHaveLength(8);
  });

  it('loadInProgressRun returns null when there are no in-progress runs', async () => {
    const run = await hook.loadInProgressRun();
    expect(run).toBeNull();
  });

  // ── completeRun ───────────────────────────────────────────────────────

  it('completeRun transitions status + loadInProgressRun returns null afterwards', async () => {
    await hook.createRun({
      id: 'run-B',
      participantId: 'P2',
      modalityOrder: ['touch'],
      trialSequence: TRIAL_SEQUENCE,
      createdAt: '2026-06-30T10:01:00.000Z',
    });

    expect(await hook.loadInProgressRun()).not.toBeNull();

    await hook.completeRun('run-B', '2026-06-30T11:00:00.000Z');
    expect(await hook.loadInProgressRun()).toBeNull();

    // Verify the record is updated correctly in the store
    const stored = await DB.getExperimentRun('run-B');
    expect(stored!.status).toBe('complete');
    expect(stored!.completedAt).toBe('2026-06-30T11:00:00.000Z');
  });

  // ── abandonRun ────────────────────────────────────────────────────────

  it('abandonRun transitions status to abandoned', async () => {
    await hook.createRun({
      id: 'run-C',
      participantId: 'P3',
      modalityOrder: ['voice'],
      trialSequence: TRIAL_SEQUENCE,
      createdAt: '2026-06-30T10:02:00.000Z',
    });

    await hook.abandonRun('run-C');

    const stored = await DB.getExperimentRun('run-C');
    expect(stored!.status).toBe('abandoned');

    // Abandoned run should not appear in loadInProgressRun
    expect(await hook.loadInProgressRun()).toBeNull();
  });

  // ── setRanking ────────────────────────────────────────────────────────

  it('setRanking merges the ranking into the run record', async () => {
    await hook.createRun({
      id: 'run-D',
      participantId: 'P4',
      modalityOrder: ['touch', 'voice'],
      trialSequence: TRIAL_SEQUENCE,
      createdAt: '2026-06-30T10:03:00.000Z',
    });

    await hook.setRanking('run-D', { ranks: { touch: 1, voice: 2 } });

    const stored = await DB.getExperimentRun('run-D');
    expect(stored!.ranking).toEqual({ ranks: { touch: 1, voice: 2 } });
    // Status should remain in_progress
    expect(stored!.status).toBe('in_progress');
  });

  // ── nextIncompleteIndex ───────────────────────────────────────────────

  it('nextIncompleteIndex returns 0 when no sessions are completed yet', async () => {
    await hook.createRun({
      id: 'run-E',
      participantId: 'P5',
      modalityOrder: ['touch', 'voice', 'keypad'],
      trialSequence: TRIAL_SEQUENCE,
      createdAt: '2026-06-30T10:04:00.000Z',
    });

    const run = await DB.getExperimentRun('run-E');
    const idx = await hook.nextIncompleteIndex(run!);
    expect(idx).toBe(0);
  });

  it('nextIncompleteIndex returns the first index without a completed session', async () => {
    await hook.createRun({
      id: 'run-F',
      participantId: 'P6',
      modalityOrder: ['touch', 'voice', 'keypad'],
      trialSequence: TRIAL_SEQUENCE,
      createdAt: '2026-06-30T10:05:00.000Z',
    });

    // Mark trial 0 and trial 1 as completed
    await makeCompletedSession('run-F', 0);
    await makeCompletedSession('run-F', 1);

    const run = await DB.getExperimentRun('run-F');
    const idx = await hook.nextIncompleteIndex(run!);
    expect(idx).toBe(2);
  });

  it('nextIncompleteIndex skips over the gap if only trial 0 and 2 are done', async () => {
    await hook.createRun({
      id: 'run-G',
      participantId: 'P7',
      modalityOrder: ['touch', 'voice', 'keypad'],
      trialSequence: TRIAL_SEQUENCE,
      createdAt: '2026-06-30T10:06:00.000Z',
    });

    // Complete trial 0 (trialIndex=0) and trial 2 (trialIndex=2), skip 1
    await makeCompletedSession('run-G', 0);
    await makeCompletedSession('run-G', 2);

    const run = await DB.getExperimentRun('run-G');
    const idx = await hook.nextIncompleteIndex(run!);
    // trialIndex 1 is still incomplete — should be returned
    expect(idx).toBe(1);
  });

  it('nextIncompleteIndex ignores abandoned/orphaned sessions (not completed)', async () => {
    await hook.createRun({
      id: 'run-H',
      participantId: 'P8',
      modalityOrder: ['touch', 'voice', 'keypad'],
      trialSequence: TRIAL_SEQUENCE,
      createdAt: '2026-06-30T10:07:00.000Z',
    });

    // Create an abandoned session for trial 0
    const abandonedId = await DB.createSession({
      sessionType: 'experiment', interactionStyle: 'keypad',
      scenarioId: TRIAL_SEQUENCE[0].scenarioId,
      runId: 'run-H', trialIndex: 0,
    });
    await DB.finaliseSession(abandonedId, {
      endedAt: new Date(), durationS: 30, outcome: 'abandoned',
    });

    const run = await DB.getExperimentRun('run-H');
    const idx = await hook.nextIncompleteIndex(run!);
    // Trial 0 was abandoned (not completed) — should still be 0
    expect(idx).toBe(0);
  });

  it('nextIncompleteIndex ignores sessions tagged with a different runId', async () => {
    await hook.createRun({
      id: 'run-I',
      participantId: 'P9',
      modalityOrder: ['touch', 'voice', 'keypad'],
      trialSequence: TRIAL_SEQUENCE,
      createdAt: '2026-06-30T10:08:00.000Z',
    });

    // Create a completed session tagged to a DIFFERENT run
    await makeCompletedSession('run-OTHER', 0);

    const run = await DB.getExperimentRun('run-I');
    const idx = await hook.nextIncompleteIndex(run!);
    // The other run's session should not count
    expect(idx).toBe(0);
  });

  it('nextIncompleteIndex returns trialSequence.length when all trials are complete', async () => {
    await hook.createRun({
      id: 'run-J',
      participantId: 'P10',
      modalityOrder: ['touch', 'voice', 'keypad'],
      trialSequence: TRIAL_SEQUENCE,
      createdAt: '2026-06-30T10:09:00.000Z',
    });

    // Complete all 8 trials
    for (let i = 0; i < TRIAL_SEQUENCE.length; i++) {
      await makeCompletedSession('run-J', i);
    }

    const run = await DB.getExperimentRun('run-J');
    const idx = await hook.nextIncompleteIndex(run!);
    expect(idx).toBe(TRIAL_SEQUENCE.length); // 8
  });

  // ── listInProgressExperimentRuns ordering (carry-forward fix) ────────

  it('loadInProgressRun returns the most-recent run (createdAt-desc ordering)', async () => {
    // Create two runs with distinct createdAt timestamps
    await hook.createRun({
      id: 'run-old',
      participantId: 'P11',
      modalityOrder: ['touch'],
      trialSequence: TRIAL_SEQUENCE,
      createdAt: '2026-06-30T09:00:00.000Z', // earlier
    });

    await hook.createRun({
      id: 'run-new',
      participantId: 'P12',
      modalityOrder: ['voice'],
      trialSequence: TRIAL_SEQUENCE,
      createdAt: '2026-06-30T10:00:00.000Z', // later
    });

    const run = await hook.loadInProgressRun();
    // Should return the most-recently-created run
    expect(run!.id).toBe('run-new');
  });

  it('listInProgressExperimentRuns returns newest-first (IDB ordering fix)', async () => {
    await DB.createExperimentRun({
      id: 'idb-run-alpha',
      participantId: 'PA',
      modalityOrder: ['touch'],
      trialSequence: TRIAL_SEQUENCE,
      createdAt: '2026-06-30T08:00:00.000Z',
    });
    await DB.createExperimentRun({
      id: 'idb-run-beta',
      participantId: 'PB',
      modalityOrder: ['voice'],
      trialSequence: TRIAL_SEQUENCE,
      createdAt: '2026-06-30T09:00:00.000Z',
    });
    await DB.createExperimentRun({
      id: 'idb-run-gamma',
      participantId: 'PC',
      modalityOrder: ['keypad'],
      trialSequence: TRIAL_SEQUENCE,
      createdAt: '2026-06-30T10:00:00.000Z',
    });

    const runs = await DB.listInProgressExperimentRuns();
    expect(runs.map(r => r.id)).toEqual(['idb-run-gamma', 'idb-run-beta', 'idb-run-alpha']);
  });
});
