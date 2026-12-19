/** Persisted experiment-run model + the trial-sequence value types. */

export type ExperimentRunStatus = 'in_progress' | 'complete' | 'abandoned';
export type TrialLoad = 'low' | 'high';

/** One trial in the 8-slot block. `modalityId` is null for baseline trials. */
export interface TrialSlot {
  trialIndex:   number;            // 0..7, position in the run
  modalityId:   string | null;     // null = baseline (primary-task only)
  scenarioId:   string;
  scenarioType: 'experiment' | 'baseline';
  load:         TrialLoad;
}

/** Cross-modality preference ranking (modalityId -> rank; 1 = most preferred; ties allowed). */
export interface ModalityRanking {
  ranks: Record<string, number>;
}

export interface ExperimentRun {
  id:            string;
  participantId: string;
  status:        ExperimentRunStatus;
  modalityOrder: string[];
  trialSequence: TrialSlot[];
  ranking:       ModalityRanking | null;
  createdAt:     string;        // ISO 8601
  completedAt:   string | null; // ISO 8601 when status -> complete
}

/** Which authored scenarios fill the baselines and each modality's low/high block. */
export interface ScenarioAssignment {
  baselineLow:  string;  // scenario id
  baselineHigh: string;  // scenario id
  perModality:  Record<string, { low: string; high: string }>; // modalityId -> scenario ids
}
