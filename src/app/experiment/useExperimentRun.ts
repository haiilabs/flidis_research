/**
 * useExperimentRun — persistence + resume reconciliation hook.
 *
 * Thin wrapper over DB experiment-run methods, plus the session-by-runId
 * reconciliation logic that finds the next incomplete trial index.
 *
 * Plan 2 Runner — Task 4 (ADR TBD).
 */

import { DB } from '../utils/db';
import type { ExperimentRun, ModalityRanking, TrialSlot } from './experimentRun';

export interface ExperimentRunHook {
  /** Persist a new run with status 'in_progress'. */
  createRun(run: {
    id: string;
    participantId: string;
    modalityOrder: string[];
    trialSequence: TrialSlot[];
    createdAt: string;
  }): Promise<void>;

  /**
   * Return the most-recent in_progress run, or null if none exists.
   * Uses `listInProgressExperimentRuns` (IDB adapter: sorted createdAt-desc).
   */
  loadInProgressRun(): Promise<ExperimentRun | null>;

  /**
   * Find the first trialIndex in [0, run.trialSequence.length) that has no
   * finalised completed session tagged with this runId.
   * Returns run.trialSequence.length if all trials are complete.
   */
  nextIncompleteIndex(run: ExperimentRun): Promise<number>;

  /** Merge a modality ranking into the run record. */
  setRanking(runId: string, ranking: ModalityRanking): Promise<void>;

  /** Transition the run to 'complete' and stamp completedAt. */
  completeRun(runId: string, completedAt: string): Promise<void>;

  /** Transition the run to 'abandoned'. */
  abandonRun(runId: string): Promise<void>;
}

export function useExperimentRun(): ExperimentRunHook {
  return {
    async createRun(run) {
      await DB.createExperimentRun(run);
    },

    async loadInProgressRun() {
      const runs = await DB.listInProgressExperimentRuns();
      return runs[0] ?? null;
    },

    async nextIncompleteIndex(run: ExperimentRun): Promise<number> {
      // List all sessions and filter to those tagged with this run's id that
      // have been finalised with outcome 'completed'.
      const sessions = await DB.listSessions();

      // Build the set of completed trialIndexes for this run.
      const completedIndexes = new Set<number>();
      for (const session of sessions) {
        if (
          session.params.runId === run.id &&
          session.summary?.outcome === 'completed' &&
          session.params.trialIndex !== undefined
        ) {
          completedIndexes.add(session.params.trialIndex);
        }
      }

      // Return the first index in [0, trialSequence.length) not in the set.
      for (let i = 0; i < run.trialSequence.length; i++) {
        if (!completedIndexes.has(i)) return i;
      }
      return run.trialSequence.length;
    },

    async setRanking(runId, ranking) {
      await DB.updateExperimentRun(runId, { ranking });
    },

    async completeRun(runId, completedAt) {
      await DB.updateExperimentRun(runId, { status: 'complete', completedAt });
    },

    async abandonRun(runId) {
      await DB.updateExperimentRun(runId, { status: 'abandoned' });
    },
  };
}
