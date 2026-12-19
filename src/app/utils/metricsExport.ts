/**
 * Pure serialisers for the /results CSV / JSON download buttons
 * (ADR 0010 Decision 3). No DOM, no Blob, no fetch — these emit
 * strings; the view layer wraps the result in a Blob and triggers
 * the download.
 *
 * One CSV row (or one annotatedLink entry in the JSON) per
 * attribution link. The JSON also carries the per-pattern summaries
 * (for shape parity with the in-app metrics layer) and a small
 * envelope identifying the filter + matrix version.
 *
 * `toCohortCsv` (Sprint 011 S011-007) emits one row per session for
 * R/Python analysis — session metadata + summary metrics + assessment
 * scores. Designed to be loaded with `read.csv(..., stringsAsFactors=FALSE)`
 * with no manual type coercion needed.
 */

import type { AssessmentResult, FlidisUsabilityResponse, MrqResponse, NasaTlxResponse } from '../assessments/types';
import type { ExecutionHeader, PatternSummary } from './metrics';
import { attachObservedRatios } from './metrics';
import type { SessionRow } from './db';
import { sessionModality } from './sessionModality';
import type { AnnotatedAttributionLink } from './flidisPredictor';
import { nasaTlxOverall } from '../pages/participantSummary/nasaTlxOverall';

// ── Public types ───────────────────────────────────────────────────────────

export type ExportFormat = 'csv' | 'json';

export interface MetricsExportInput {
  /** 'all' when no session filter is active; otherwise the sessionId. */
  filter:             string;
  /** Headers used to look up secondary durations + compute per-pattern medians. */
  headers:            ExecutionHeader[];
  /** Attribution links with Wickens predicted-interference scores already attached. */
  annotatedLinks:     AnnotatedAttributionLink[];
  /** Per-pattern summaries (PatternTable rows). */
  summaries:          PatternSummary[];
  /** ISO 8601 timestamp; injected so tests can pin it. Defaults to now. */
  exportedAt?:        string;
  /** Identifier for the matrix used in the predictor — embedded in the JSON envelope. */
  matrixVersion?:     string;
}

// ── CSV ────────────────────────────────────────────────────────────────────

const CSV_COLUMNS = [
  'sessionId',
  'primaryExecutionId',
  'primaryPatternId',
  'secondaryExecutionId',
  'secondaryPatternId',
  'overlapStartedAt',
  'overlapEndedAt',
  'overlapMs',
  'predictedInterference',
  'secondaryDurationMs',
  'secondaryDurationRatio',
] as const;

const TIMELINE_CSV_COLUMNS = [
  'sessionId',
  'patternId',
  'executionId',
  'startedAt',
  'endedAt',
  'durationMs',
  'terminalKind',
  'outcome',
] as const;

export function toCsv(input: MetricsExportInput): string {
  const observed = attachObservedRatios(input.annotatedLinks, input.headers);
  // attachObservedRatios preserves input order, so we can zip back to the original annotated links.
  const lines: string[] = [CSV_COLUMNS.join(',')];
  for (let i = 0; i < input.annotatedLinks.length; i++) {
    const link = input.annotatedLinks[i];
    const obs  = observed[i];
    lines.push([
      csvCell(sessionIdFor(link, input.headers)),
      csvCell(link.primaryExecutionId),
      csvCell(link.primaryPatternId),
      csvCell(link.secondaryExecutionId),
      csvCell(link.secondaryPatternId),
      formatNumber(link.overlapStartedAt),
      formatNumber(link.overlapEndedAt),
      formatNumber(link.overlapMs),
      formatNumber(link.predictedInterference),
      obs.durationMs    === null ? '' : formatNumber(obs.durationMs),
      obs.durationRatio === null ? '' : formatNumber(obs.durationRatio),
    ].join(','));
  }
  return lines.join('\n') + '\n';
}

export function toTimelineCsv(headers: ExecutionHeader[]): string {
  const lines: string[] = [TIMELINE_CSV_COLUMNS.join(',')];
  for (const h of headers) {
    lines.push([
      csvCell(h.sessionId),
      csvCell(h.patternId),
      csvCell(h.executionId),
      formatNumber(h.startedAt),
      h.endedAt === null ? '' : formatNumber(h.endedAt),
      h.durationMs === null ? '' : formatNumber(h.durationMs),
      h.terminalKind ?? '',
      outcomeFor(h),
    ].join(','));
  }
  return lines.join('\n') + '\n';
}

// ── JSON ───────────────────────────────────────────────────────────────────

export interface MetricsExportJson {
  filter:           string;
  exportedAt:       string;
  matrixVersion:    string;
  patternSummaries: SerialisedPatternSummary[];
  annotatedLinks:   SerialisedAnnotatedLink[];
}

interface SerialisedPatternSummary {
  patternId:         string;
  kind:              PatternSummary['kind'];
  starts:            number;
  commits:           number;
  dismisses:         number;
  aborts:            number;
  incompletes:       number;
  completionRate:    number;
  commitDurationsMs: number[];
  abortReasons:      Record<string, number>;
  continuous: {
    windowCount:         number;
    rmseValues:          number[];
    ecsValues:           number[];
    controlEffortValues: number[];
    rmseMean:            number;
    ecsMean:             number;
    controlEffortMean:   number;
    finalPhases:         Record<string, number>;
  } | null;
}

interface SerialisedAnnotatedLink {
  primaryExecutionId:     string;
  primaryPatternId:       string;
  secondaryExecutionId:   string;
  secondaryPatternId:     string;
  overlapStartedAt:       number;
  overlapEndedAt:         number;
  overlapMs:              number;
  predictedInterference:  number;
  modalityPairKey:        string;
  secondaryDurationMs:    number | null;
  secondaryDurationRatio: number | null;
}

export function toJson(input: MetricsExportInput): string {
  const payload = buildJsonPayload(input);
  return JSON.stringify(payload, null, 2);
}

/** Same shape `toJson` serialises — exposed so tests can introspect without re-parsing. */
export function buildJsonPayload(input: MetricsExportInput): MetricsExportJson {
  const observed = attachObservedRatios(input.annotatedLinks, input.headers);
  return {
    filter:           input.filter,
    exportedAt:       input.exportedAt    ?? new Date().toISOString(),
    matrixVersion:    input.matrixVersion ?? 'flidis-owned',
    patternSummaries: input.summaries.map(serialiseSummary),
    annotatedLinks:   input.annotatedLinks.map((link, i) => ({
      primaryExecutionId:     link.primaryExecutionId,
      primaryPatternId:       link.primaryPatternId,
      secondaryExecutionId:   link.secondaryExecutionId,
      secondaryPatternId:     link.secondaryPatternId,
      overlapStartedAt:       link.overlapStartedAt,
      overlapEndedAt:         link.overlapEndedAt,
      overlapMs:              link.overlapMs,
      predictedInterference:  link.predictedInterference,
      modalityPairKey:        link.modalityPairKey,
      secondaryDurationMs:    observed[i].durationMs,
      secondaryDurationRatio: observed[i].durationRatio,
    })),
  };
}

function serialiseSummary(s: PatternSummary): SerialisedPatternSummary {
  return {
    patternId:         s.patternId,
    kind:              s.kind,
    starts:            s.starts,
    commits:           s.commits,
    dismisses:         s.dismisses,
    aborts:            s.aborts,
    incompletes:       s.incompletes,
    completionRate:    s.completionRate,
    commitDurationsMs: s.commitDurationsMs.slice(),
    abortReasons:      Object.fromEntries(s.abortReasons),
    continuous:        s.continuous && {
      windowCount:         s.continuous.windowCount,
      rmseValues:          s.continuous.rmseValues.slice(),
      ecsValues:           s.continuous.ecsValues.slice(),
      controlEffortValues: s.continuous.controlEffortValues.slice(),
      rmseMean:            s.continuous.rmseMean,
      ecsMean:             s.continuous.ecsMean,
      controlEffortMean:   s.continuous.controlEffortMean,
      finalPhases:         Object.fromEntries(s.continuous.finalPhases),
    },
  };
}

// ── Cohort CSV (S011-007) ──────────────────────────────────────────────────

/**
 * One CSV row per session — session metadata + summary metrics + NASA-TLX
 * + FLIDIS usability scores. The shape an R `read.csv` or pandas
 * `read_csv` step can load directly without further reshaping.
 *
 * Columns are emitted in a fixed order so analysis scripts can reference
 * by name and not by position. Empty string for any field that is missing
 * on the source row — never `NA`, `null`, or `undefined` strings, since
 * those parse inconsistently across analysis tooling.
 */
/** McRuer spectral metrics per session (ADR 0023), computed derive-on-read by the caller. */
export interface CohortSpectralMetrics {
  ccf:           number | null;
  ccfCorrective: number | null;
  drr:           number | null;
}

export interface CohortExportInput {
  sessions:              SessionRow[];
  /** Map of sessionId → assessment rows. Looked up per row; missing sessions are exported with empty assessment columns. */
  assessmentsBySession:  Map<string, AssessmentResult[]>;
  /** Map of sessionId → executions in that session. Used for per-session callout / data-entry counts. */
  executionsBySession?:  Map<string, ExecutionHeader[]>;
  /** Map of sessionId → McRuer spectral metrics (CCF / DRR). Missing sessions export empty cells. */
  spectralBySession?:    Map<string, CohortSpectralMetrics>;
  /** Optional clock-stub for tests. Defaults to now. */
  exportedAt?:           string;
}

export const COHORT_COLUMNS = [
  // ── Session identity ───────────────────────────────────────────────
  'sessionId',
  'participantId',
  'sessionLabel',
  'sessionType',
  'interactionStyle',
  'controlPanelSide',
  'primaryTaskId',
  'scenarioId',
  'scenarioName',
  // ── Session lifecycle ──────────────────────────────────────────────
  'createdAt',
  'endedAt',
  'durationS',
  'outcome',
  'abandonReason',
  'droppedFrames',
  'droppedFraction',
  // ── Primary-task summary — McRuer (ADR 0023) ───────────────────────
  'disturbancePreset',
  'disturbanceOnsetT',
  'rmseMean',
  'nrmseFinal',
  'stickRms',
  'stickEnergy',
  'ccf',
  'ccfCorrective',
  'drr',
  // ── Legacy metrics (deprecated; kept one cohort for comparability) ──
  'controlEffortTotal_legacy',
  'ecsFinal_legacy',
  'ecsDcSum_legacy',
  'ecsCeSum_legacy',
  // ── Execution counts (when executions provided) ───────────────────
  'executionCount',
  'commitCount',
  'abortCount',
  'incompleteCount',
  // ── NASA-TLX ───────────────────────────────────────────────────────
  'nasaTlxMentalDemand',
  'nasaTlxPhysicalDemand',
  'nasaTlxTemporalDemand',
  'nasaTlxPerformance',
  'nasaTlxEffort',
  'nasaTlxFrustration',
  'nasaTlxOverall',
  'nasaTlxCompletedAt',
  'nasaTlxDurationMs',
  // ── Usability (FLIDIS scale, after Lanoix et al.) ──────────────────
  'usabilityOverallEase',
  'usabilityConfidence',
  'usabilityUseWhileFlying',
  'usabilityErrorRecovery',
  'usabilityPerceivedSpeed',
  'usabilityLikedFeatures',
  'usabilityDislikedFeatures',
  'usabilityCompletedAt',
  'usabilityDurationMs',
  // ── MRQ (Multiple Resources Questionnaire) ─────────────────────────
  'mrqVisualLexical',
  'mrqSpatialPositional',
  'mrqSpatialAttentive',
  'mrqShortTermMemory',
  'mrqManual',
  'mrqVocal',
  'mrqAuditoryLinguistic',
  'mrqCompletedAt',
  'mrqDurationMs',
] as const;

export function toCohortCsv(input: CohortExportInput): string {
  const lines: string[] = [COHORT_COLUMNS.join(',')];
  // Stable order: oldest session first, so re-exports diff cleanly.
  const ordered = [...input.sessions].sort((a, b) => +a.createdAt - +b.createdAt);
  for (const session of ordered) {
    lines.push(cohortRow(
      session,
      input.assessmentsBySession.get(session.id) ?? [],
      input.executionsBySession?.get(session.id),
      input.spectralBySession?.get(session.id),
    ));
  }
  return lines.join('\n') + '\n';
}

function cohortRow(
  session:     SessionRow,
  assessments: readonly AssessmentResult[],
  executions:  readonly ExecutionHeader[] | undefined,
  spectral:    CohortSpectralMetrics | undefined,
): string {
  const tlx    = findAssessment(assessments, 'nasa-tlx')?.response as NasaTlxResponse        | undefined;
  const usability = findAssessment(assessments, 'flidis-usability')?.response as FlidisUsabilityResponse | undefined;
  const tlxRow    = findAssessment(assessments, 'nasa-tlx');
  const usabilityRow = findAssessment(assessments, 'flidis-usability');
  const mrq    = findAssessment(assessments, 'mrq')?.response as MrqResponse | undefined;
  const mrqRow = findAssessment(assessments, 'mrq');

  const commitCount     = executions ? executions.filter(e => e.terminalKind === 'execution_commit').length     : '';
  const abortCount      = executions ? executions.filter(e => e.terminalKind === 'execution_abort').length      : '';
  const incompleteCount = executions ? executions.filter(e => e.terminalKind === 'execution_incomplete').length : '';
  const execCount       = executions ? executions.length : '';

  // Databook §8 / ADR 0029: any tracking loss invalidates the spectral
  // metrics (CCF / CCF_corrective / DRR need contiguous windows). Blank the
  // cells even when a caller supplied values — the loss flag and numeric
  // spectral cells must never coexist in an exported row.
  const spectralValid = (session.summary?.trackingLoss?.droppedFrames ?? 0) === 0;

  return [
    // identity
    csvCell(session.id),
    csvCell(session.params.participantId    ?? ''),
    csvCell(session.params.sessionLabel     ?? ''),
    csvCell(session.params.sessionType),
    csvCell(sessionModality(session.params) ?? ''),
    // Handedness covariate (absent on pre-2026-06-30 sessions ⇒ '' = legacy 'right').
    csvCell(session.params.controlPanelSide ?? ''),
    csvCell(session.params.primaryTaskId    ?? ''),
    csvCell(session.params.scenarioId       ?? ''),
    csvCell(session.params.scenarioName     ?? ''),
    // lifecycle
    formatIsoDate(session.createdAt),
    formatIsoDate(session.summary?.endedAt),
    formatOptionalNumber(session.summary?.durationS),
    csvCell(session.summary?.outcome        ?? ''),
    csvCell(session.summary?.abandonReason  ?? ''),
    session.summary?.trackingLoss ? String(session.summary.trackingLoss.droppedFrames) : '',
    session.summary?.trackingLoss ? formatNumber(session.summary.trackingLoss.fraction) : '',
    // primary-task summary — McRuer (ADR 0023)
    csvCell(session.params.disturbancePreset ?? ''),
    formatOptionalNumber(session.summary?.disturbanceOnsetT),
    formatOptionalNumber(session.summary?.rmseMean),
    formatOptionalNumber(session.summary?.nrmseFinal ?? undefined),
    formatOptionalNumber(session.summary?.stickRms),
    formatOptionalNumber(session.summary?.stickEnergy),
    formatOptionalNumber(spectralValid ? spectral?.ccf ?? undefined : undefined),
    formatOptionalNumber(spectralValid ? spectral?.ccfCorrective ?? undefined : undefined),
    formatOptionalNumber(spectralValid ? spectral?.drr ?? undefined : undefined),
    // legacy (deprecated)
    formatOptionalNumber(session.summary?.controlEffortTotal),
    formatOptionalNumber(session.summary?.ecsFinal),
    formatOptionalNumber(session.summary?.ecsDcSum),
    formatOptionalNumber(session.summary?.ecsCeSum),
    // execution counts
    String(execCount),
    String(commitCount),
    String(abortCount),
    String(incompleteCount),
    // NASA-TLX
    formatOptionalNumber(tlx?.mentalDemand),
    formatOptionalNumber(tlx?.physicalDemand),
    formatOptionalNumber(tlx?.temporalDemand),
    formatOptionalNumber(tlx?.performance),
    formatOptionalNumber(tlx?.effort),
    formatOptionalNumber(tlx?.frustration),
    formatOptionalNumber(tlx ? nasaTlxOverall(tlx) : undefined),
    csvCell(tlxRow?.completedAt ?? ''),
    formatOptionalNumber(tlxRow?.durationMs),
    // Usability (FLIDIS scale)
    formatOptionalNumber(usability?.overallEase),
    formatOptionalNumber(usability?.confidence),
    formatOptionalNumber(usability?.useWhileFlying),
    formatOptionalNumber(usability?.errorRecovery),
    formatOptionalNumber(usability?.perceivedSpeed),
    csvCell(usability?.likedFeatures    ?? ''),
    csvCell(usability?.dislikedFeatures ?? ''),
    csvCell(usabilityRow?.completedAt ?? ''),
    formatOptionalNumber(usabilityRow?.durationMs),
    // MRQ
    formatOptionalNumber(mrq?.visualLexical),
    formatOptionalNumber(mrq?.spatialPositional),
    formatOptionalNumber(mrq?.spatialAttentive),
    formatOptionalNumber(mrq?.shortTermMemory),
    formatOptionalNumber(mrq?.manual),
    formatOptionalNumber(mrq?.vocal),
    formatOptionalNumber(mrq?.auditoryLinguistic),
    csvCell(mrqRow?.completedAt ?? ''),
    formatOptionalNumber(mrqRow?.durationMs),
  ].join(',');
}

function findAssessment(rows: readonly AssessmentResult[], type: string): AssessmentResult | undefined {
  return rows.find(r => r.assessmentType === type);
}


function formatOptionalNumber(value: number | undefined | null): string {
  if (value === undefined || value === null) return '';
  if (!Number.isFinite(value)) return '';
  return String(value);
}

function formatIsoDate(value: Date | string | undefined | null): string {
  if (value === undefined || value === null) return '';
  if (value instanceof Date) return value.toISOString();
  return value;
}

export function cohortExportFilename(filter: string, exportedAt = new Date()): string {
  const date = exportedAt.toISOString().slice(0, 10);
  const safeFilter = filter === 'all' ? 'all' : sanitiseFilter(filter);
  return `flidis-cohort-${safeFilter}-${date}.csv`;
}

// ── Filename helper ────────────────────────────────────────────────────────

export function exportFilename(filter: string, format: ExportFormat, exportedAt = new Date()): string {
  const date = exportedAt.toISOString().slice(0, 10);
  const safeFilter = filter === 'all' ? 'all' : sanitiseFilter(filter);
  return `flidis-metrics-${safeFilter}-${date}.${format}`;
}

export function timelineExportFilename(filter: string, exportedAt = new Date()): string {
  const date = exportedAt.toISOString().slice(0, 10);
  const safeFilter = filter === 'all' ? 'all' : sanitiseFilter(filter);
  return `flidis-timeline-${safeFilter}-${date}.csv`;
}

function sanitiseFilter(filter: string): string {
  return filter.replace(/[^A-Za-z0-9._-]/g, '_');
}

// ── Internals ──────────────────────────────────────────────────────────────

function sessionIdFor(link: AnnotatedAttributionLink, headers: ExecutionHeader[]): string {
  // Both sides of the link share a sessionId by construction (see joinPrimaryWithSecondaries).
  // Look it up from the primary's header; fall back to '' if for some reason the header is missing.
  const header = headers.find(h => h.executionId === link.primaryExecutionId);
  return header?.sessionId ?? '';
}

function csvCell(value: string): string {
  // Quote only when necessary — commas, double-quotes, newlines.
  if (/[,"\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return '';
  // Use bare numeric encoding; preserve enough precision for analysis.
  return String(value);
}

function outcomeFor(h: ExecutionHeader): string {
  if (h.terminalKind === 'execution_commit') return 'commit';
  if (h.terminalKind === 'execution_dismiss') return 'dismiss';
  if (h.terminalKind === 'execution_abort') return h.abortReason ? `abort:${h.abortReason}` : 'abort';
  if (h.terminalKind === 'execution_incomplete') return 'incomplete';
  return 'open';
}
