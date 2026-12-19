import type { SessionRow } from '../../utils/db';
import type { AssessmentResult } from '../../assessments/types';

export type Load = 'low' | 'high';

export type MetricKey =
  | 'rmseMean'
  | 'stickRms'
  | 'stickEnergy'
  | 'nrmseFinal'
  | 'tlxOverall'
  | 'flidisEase'
  | 'commitRate'
  | 'p50CommitLatencyMs'
  | 'cancelledRate'
  | 'incompleteRate';

export interface SessionExecutionCounts {
  commits:     number;
  cancelled:   number;   // execution_dismiss + execution_abort
  incomplete:  number;
  total:       number;
  commitDurationsMs: number[];
}

export interface CellData {
  /** Most recent session for this (modality, load); null if no session matches. */
  session: SessionRow | null;
  /** Additional sessions for this cell beyond `session`, ordered most-recent-first. */
  extras: SessionRow[];
  /** Execution counts derived from this session's log rows; zeros when no session. */
  counts: SessionExecutionCounts;
  /** Mean of the 6 NASA-TLX subscales; null when no nasa-tlx assessment recorded. */
  tlxOverall: number | null;
  /** FLIDIS overall ease Likert; null when no flidis-usability assessment recorded. */
  flidisEase: number | null;
}

export interface ModalityRow {
  /** Interaction-style key as recorded on `session.params.interactionStyle`. */
  interactionStyle: string;
  /** Display label from MODALITY_REGISTRY (falls back to the interactionStyle when unmapped). */
  label: string;
  /** Two cells: index 0 = low, index 1 = high. */
  cells: [CellData, CellData];
}

export interface ComparisonPoint {
  interactionStyle: string;
  modalityLabel: string;
  load: Load;
  sessionId: string | null;
  /** Null when no session exists for this (modality, load) or the metric is missing. */
  value: number | null;
}

export interface AssessmentRow {
  sessionId: string;
  createdAt: Date;
  interactionStyle: string;
  load: Load | null;
  tlxMental:        number | null;
  tlxPhysical:      number | null;
  tlxTemporal:      number | null;
  tlxPerformance:   number | null;
  tlxEffort:        number | null;
  tlxFrustration:   number | null;
  tlxOverall:       number | null;
  flidisEase:           number | null;
  flidisConfidence:     number | null;
  flidisUseWhileFlying: number | null;
  flidisErrorRecovery:  number | null;
  flidisPerceivedSpeed: number | null;
}

export interface ParticipantSummaryData {
  participantKey: string;
  label: string;
  sessions: SessionRow[];
  matrix: ModalityRow[];
  assessmentRows: AssessmentRow[];
  totalSessions: number;
  completedSessions: number;
  abandonedSessions: number;
  orphanedSessions: number;
  dateRange: { first: Date; last: Date } | null;
}

export interface PerSessionInputs {
  session: SessionRow;
  counts: SessionExecutionCounts;
  assessments: AssessmentResult[];
}
