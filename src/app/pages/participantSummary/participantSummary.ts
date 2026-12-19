import { MODALITY_REGISTRY } from '../../components/pfd/modalities';
import { groupByExecution, percentile } from '../../utils/metrics';
import { nasaTlxOverall } from './nasaTlxOverall';
import type {
  AssessmentRow,
  CellData,
  ComparisonPoint,
  MetricKey,
  ModalityRow,
  ParticipantSummaryData,
  PerSessionInputs,
  SessionExecutionCounts,
  Load,
} from './types';
import type { AssessmentResult, FlidisUsabilityResponse, NasaTlxResponse } from '../../assessments/types';
import type { PatternLogEntryRow } from '../../utils/db';
import { sessionModality } from '../../utils/sessionModality';

function emptyCounts(): SessionExecutionCounts {
  return { commits: 0, cancelled: 0, incomplete: 0, total: 0, commitDurationsMs: [] };
}

function emptyCell(): CellData {
  return { session: null, extras: [], counts: emptyCounts(), tlxOverall: null, flidisEase: null };
}

function loadOf(session: { params: { disturbancePreset?: string } }): Load | null {
  const preset = session.params.disturbancePreset;
  return preset === 'low' || preset === 'high' ? preset : null;
}

function buildCell(group: PerSessionInputs[]): CellData {
  if (group.length === 0) return emptyCell();
  const sorted = group.slice().sort(
    (a, b) => +new Date(b.session.createdAt) - +new Date(a.session.createdAt),
  );
  const head = sorted[0];
  const tlx = head.assessments.find(a => a.assessmentType === 'nasa-tlx')?.response as NasaTlxResponse | undefined;
  const usability = head.assessments.find(a => a.assessmentType === 'flidis-usability')?.response as FlidisUsabilityResponse | undefined;
  return {
    session:   head.session,
    extras:    sorted.slice(1).map(g => g.session),
    counts:    head.counts,
    tlxOverall: tlx ? nasaTlxOverall(tlx) : null,
    flidisEase: usability?.overallEase ?? null,
  };
}

/**
 * Buckets per-session inputs into rows = modality × columns = (low, high).
 * Modality rows come from `MODALITY_REGISTRY` in declaration order, filtered
 * to interactionStyles that appear at least once in `inputs`. Sessions whose
 * `disturbancePreset` is neither 'low' nor 'high' are dropped (logged
 * elsewhere); they cannot be placed on a 2-column matrix.
 */
export function bucketByModalityLoad(inputs: PerSessionInputs[]): ModalityRow[] {
  // Route through sessionModality so baseline sessions (modality-agnostic; the
  // runner renders a default modality for layout) are excluded from per-modality
  // grouping rather than folded into that default modality's cells.
  const present = new Set(
    inputs.map(i => sessionModality(i.session.params)).filter((s): s is NonNullable<typeof s> => s != null),
  );
  const orderedStyles = MODALITY_REGISTRY
    .map(m => m.interactionStyle)
    .filter(style => present.has(style));
  const knownStyles = new Set(orderedStyles);
  const orphans = [...present].filter(s => !knownStyles.has(s));
  if (orphans.length > 0) {
    console.info(`[participant-summary] dropping sessions with unmapped interactionStyle: ${orphans.join(', ')}`);
  }
  return orderedStyles.map(style => {
    const styleLabel = MODALITY_REGISTRY.find(m => m.interactionStyle === style)?.label ?? style;
    const matchingSessions = inputs.filter(i => sessionModality(i.session.params) === style);
    const lowGroup  = matchingSessions.filter(i => loadOf(i.session) === 'low');
    const highGroup = matchingSessions.filter(i => loadOf(i.session) === 'high');
    return {
      interactionStyle: style,
      label: styleLabel,
      cells: [buildCell(lowGroup), buildCell(highGroup)],
    };
  });
}

export function countSessionExecutions(rows: readonly PatternLogEntryRow[]): SessionExecutionCounts {
  const headers = groupByExecution(rows as PatternLogEntryRow[]);
  let commits = 0, cancelled = 0, incomplete = 0;
  const commitDurationsMs: number[] = [];
  for (const h of headers) {
    if (h.terminalKind === 'execution_commit') {
      commits += 1;
      if (h.durationMs !== null) commitDurationsMs.push(h.durationMs);
    } else if (h.terminalKind === 'execution_dismiss' || h.terminalKind === 'execution_abort') {
      cancelled += 1;
    } else if (h.terminalKind === 'execution_incomplete') {
      incomplete += 1;
    }
  }
  return { commits, cancelled, incomplete, total: headers.length, commitDurationsMs };
}

/**
 * Pull the value of `metric` out of one session-cell. Returns `null`
 * when the metric is missing for any reason (no session, missing
 * summary field, no assessment, zero executions for a rate, etc.).
 */
function valueFor(metric: MetricKey, cell: CellData): number | null {
  if (!cell.session) return null;
  const summary = cell.session.summary;
  switch (metric) {
    case 'rmseMean':       return summary?.rmseMean    ?? null;
    case 'stickRms':       return summary?.stickRms    ?? null;
    case 'stickEnergy':    return summary?.stickEnergy ?? null;
    case 'nrmseFinal':     return summary?.nrmseFinal  ?? null;
    case 'tlxOverall':     return cell.tlxOverall;
    case 'flidisEase':     return cell.flidisEase;
    case 'commitRate':
      return cell.counts.total > 0 ? cell.counts.commits / cell.counts.total : null;
    case 'cancelledRate':
      return cell.counts.total > 0 ? cell.counts.cancelled / cell.counts.total : null;
    case 'incompleteRate':
      return cell.counts.total > 0 ? cell.counts.incomplete / cell.counts.total : null;
    case 'p50CommitLatencyMs':
      return cell.counts.commitDurationsMs.length > 0
        ? percentile(cell.counts.commitDurationsMs, 0.5)
        : null;
  }
}

export function comparisonSeriesFor(matrix: ModalityRow[], metric: MetricKey): ComparisonPoint[] {
  const points: ComparisonPoint[] = [];
  for (const row of matrix) {
    (['low', 'high'] as const).forEach((load, i) => {
      const cell = row.cells[i];
      points.push({
        interactionStyle: row.interactionStyle,
        modalityLabel:    row.label,
        load,
        sessionId:        cell.session?.id ?? null,
        value:            valueFor(metric, cell),
      });
    });
  }
  return points;
}

function tlxFrom(assessments: AssessmentResult[]): NasaTlxResponse | null {
  const r = assessments.find(a => a.assessmentType === 'nasa-tlx')?.response;
  return (r as NasaTlxResponse | undefined) ?? null;
}

function flidisFrom(assessments: AssessmentResult[]): FlidisUsabilityResponse | null {
  const r = assessments.find(a => a.assessmentType === 'flidis-usability')?.response;
  return (r as FlidisUsabilityResponse | undefined) ?? null;
}

export function buildAssessmentRows(inputs: PerSessionInputs[]): AssessmentRow[] {
  return inputs
    .slice()
    .sort((a, b) => +new Date(a.session.createdAt) - +new Date(b.session.createdAt))
    .map(({ session, assessments }) => {
      const tlx = tlxFrom(assessments);
      const flidis = flidisFrom(assessments);
      const presetLoad = loadOf(session);
      return {
        sessionId: session.id,
        createdAt: session.createdAt instanceof Date ? session.createdAt : new Date(session.createdAt),
        interactionStyle: sessionModality(session.params) ?? 'baseline',
        load: presetLoad,
        tlxMental:      tlx?.mentalDemand    ?? null,
        tlxPhysical:    tlx?.physicalDemand  ?? null,
        tlxTemporal:    tlx?.temporalDemand  ?? null,
        tlxPerformance: tlx?.performance     ?? null,
        tlxEffort:      tlx?.effort          ?? null,
        tlxFrustration: tlx?.frustration     ?? null,
        tlxOverall:     tlx ? nasaTlxOverall(tlx) : null,
        flidisEase:           flidis?.overallEase    ?? null,
        flidisConfidence:     flidis?.confidence     ?? null,
        flidisUseWhileFlying: flidis?.useWhileFlying ?? null,
        flidisErrorRecovery:  flidis?.errorRecovery  ?? null,
        flidisPerceivedSpeed: flidis?.perceivedSpeed ?? null,
      };
    });
}

export interface DeriveParticipantSummaryInput {
  participantKey: string;
  label: string;
  inputs: PerSessionInputs[];
}

export function deriveParticipantSummary({
  participantKey,
  label,
  inputs,
}: DeriveParticipantSummaryInput): ParticipantSummaryData {
  const sessions = inputs.map(i => i.session);
  let completed = 0, abandoned = 0, orphaned = 0;
  let firstT = Number.POSITIVE_INFINITY;
  let lastT  = Number.NEGATIVE_INFINITY;
  for (const s of sessions) {
    const outcome = s.summary?.outcome;
    if (outcome === 'completed') completed += 1;
    else if (outcome === 'abandoned') abandoned += 1;
    else if (outcome === 'orphaned') orphaned += 1;
    const t = +new Date(s.createdAt);
    if (Number.isFinite(t)) {
      if (t < firstT) firstT = t;
      if (t > lastT)  lastT  = t;
    }
  }
  const dateRange = Number.isFinite(firstT) && Number.isFinite(lastT)
    ? { first: new Date(firstT), last: new Date(lastT) }
    : null;
  return {
    participantKey,
    label,
    sessions,
    matrix: bucketByModalityLoad(inputs),
    assessmentRows: buildAssessmentRows(inputs),
    totalSessions: sessions.length,
    completedSessions: completed,
    abandonedSessions: abandoned,
    orphanedSessions: orphaned,
    dateRange,
  };
}
