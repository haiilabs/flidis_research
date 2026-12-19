/**
 * Pure analysis functions over `pattern_log_entries` rows. The results
 * view (`/results`) reads rows via DB.queryLogEntries and feeds
 * the result through these helpers; tests drive them with hand-built rows
 * to pin the algorithm independent of storage.
 *
 * See [docs/persistence.md](../../../docs/platform/reference/persistence.md) §2.6.2 for the
 * "derive per-execution header on read" approach and §5 for the worked
 * queries Sprint 003 ships.
 */

import type { LogEntry } from '../spec/interpreter/log';
import type { PatternLogEntryRow, TrackingSample } from './db';
import { getPattern } from '../spec/patterns';
import type { TrackingPhase } from '../sim/primaryControl';

// ── Pattern kind (continuous vs transactional) ─────────────────────────────

export type PatternKind = 'continuous' | 'transactional';

/**
 * Look up a pattern's kind via the catalog (Sprint 001's source of truth).
 * Returns 'transactional' for unknown ids — historical data from a
 * pattern that's since been removed shouldn't crash the analysis layer.
 */
export function patternKindFor(patternId: string): PatternKind {
  return getPattern(patternId)?.kind ?? 'transactional';
}

// ── Per-execution header (derived from start + terminal log entries) ────────

export type ExecutionTerminalKind =
  | 'execution_commit'
  | 'execution_dismiss'
  | 'execution_abort'
  | 'execution_incomplete';

/**
 * Log kinds that are pure scaffolding — emitted by execution_start / reset()
 * with no participant interaction behind them. `reset()` emits `execution_start`
 * eagerly, so the end-of-scenario reset mints a fresh, never-used execution
 * whose group is ONLY these kinds. Such a phantom would otherwise inflate the
 * execution count and render as a spurious "open" rectangle in the timeline. A
 * genuinely in-progress execution always carries an interaction entry
 * (atom_received, accumulator_write, modality_event, …), so it survives.
 */
const SCAFFOLDING_LOG_KINDS = new Set<LogEntry['kind']>([
  'execution_start', 'cursor_advance', 'timer_start', 'timer_cancel',
]);

export interface ExecutionHeader {
  executionId:   string;
  patternId:     string;
  sessionId:     string;
  startedAt:     number;
  endedAt:       number | null;
  durationMs:    number | null;
  terminalKind:  ExecutionTerminalKind | null;
  /** Present iff terminalKind === 'execution_commit'. */
  payload:       Record<string, unknown> | null;
  /** Present iff terminalKind === 'execution_abort'. */
  abortReason:   string | null;
}

/**
 * Roll one execution's worth of log rows into a per-execution header.
 * Returns null if there's no `execution_start` entry — partial logs
 * (e.g. the page reloaded mid-execution) are excluded from the metric.
 */
export function deriveExecutionHeader(rows: PatternLogEntryRow[]): ExecutionHeader | null {
  if (rows.length === 0) return null;
  const start = rows.find(r => r.kind === 'execution_start');
  if (!start) return null;

  // Drop phantom executions: a reset-minted execution_start (reset() emits it
  // eagerly) that never saw input and never terminated — e.g. the end-of-
  // scenario reset. Its group is pure scaffolding; treat it as non-existent so
  // it neither inflates counts nor draws an "open" rectangle on the timeline.
  if (rows.every(r => SCAFFOLDING_LOG_KINDS.has(r.kind))) return null;

  // Find the LAST terminal entry — clearLog within an execution would
  // leave a trailing committed/dismissed/aborted entry; we want the
  // most recent one as the truth.
  let terminal: PatternLogEntryRow | null = null;
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i];
    if (r.kind === 'execution_commit' || r.kind === 'execution_dismiss' || r.kind === 'execution_abort' || r.kind === 'execution_incomplete') {
      terminal = r;
      break;
    }
  }

  const commit = terminal?.kind === 'execution_commit'
    ? (terminal.entry as Extract<LogEntry, { kind: 'execution_commit' }>)
    : null;
  const abort = terminal?.kind === 'execution_abort'
    ? (terminal.entry as Extract<LogEntry, { kind: 'execution_abort' }>)
    : null;
  const durationMs = (commit?.durationMs)
    ?? (abort?.durationMs)
    ?? ((terminal?.kind === 'execution_dismiss' || terminal?.kind === 'execution_incomplete')
        ? (terminal.entry as Extract<LogEntry, { kind: 'execution_dismiss' | 'execution_incomplete' }>).durationMs
        : null);

  return {
    executionId:  start.executionId,
    patternId:    start.patternId,
    sessionId:    start.sessionId,
    startedAt:    start.t,
    endedAt:      terminal?.t ?? null,
    durationMs:   durationMs ?? null,
    terminalKind: (terminal?.kind ?? null) as ExecutionTerminalKind | null,
    payload:      commit ? commit.payload : null,
    abortReason:  abort  ? abort.reason   : null,
  };
}

/**
 * Group rows by `executionId` and derive a header per group. Filters out
 * any group without an `execution_start` (orphan / pre-history rows).
 */
export function groupByExecution(rows: PatternLogEntryRow[]): ExecutionHeader[] {
  const groups = new Map<string, PatternLogEntryRow[]>();
  for (const r of rows) {
    const g = groups.get(r.executionId);
    if (g) g.push(r);
    else groups.set(r.executionId, [r]);
  }
  const headers: ExecutionHeader[] = [];
  for (const group of groups.values()) {
    const h = deriveExecutionHeader(group);
    if (h) headers.push(h);
  }
  // Stable sort by startedAt so the metrics view shows oldest-first
  // (or the consumer reverses for newest-first).
  headers.sort((a, b) => a.startedAt - b.startedAt);
  return headers;
}

// ── Per-pattern summary ────────────────────────────────────────────────────

export interface PatternSummary {
  patternId:   string;
  /** Catalog-derived discriminator. Drives column/detail-view choices in /results. */
  kind:        PatternKind;
  starts:      number;
  commits:     number;
  dismisses:   number;
  aborts:      number;
  incompletes: number;
  /** Fraction of starts that ended in commit. NaN if starts === 0. */
  completionRate: number;
  /**
   * Commit durationMs values; the histogram + p50/p90/p99 read from here.
   * Same series for transactional (commit latency) and continuous (window
   * duration) patterns — semantic shifts with `kind`, numeric series doesn't.
   */
  commitDurationsMs: number[];
  /** Abort reasons → count. Reasons are normalised (prefix-stripped). */
  abortReasons: Map<string, number>;
  /**
   * Payload-derived aggregates for continuous patterns. `null` when
   * `kind === 'transactional'` — keeps the field on the type so callers
   * can branch on a single discriminator.
   */
  continuous: ContinuousAggregates | null;
}

/**
 * Aggregates derived from `execution_commit.payload` rows on continuous-
 * pattern windows. Each metric is the running mean across committed
 * windows; `rmseValues` / `ecsValues` / `controlEffortValues` keep the
 * raw arrays so the detail view can render min/median/max without
 * recomputing the mean's source data.
 */
export interface ContinuousAggregates {
  /** Number of windows that contributed metric data (i.e. `execution_commit` rows with a payload). */
  windowCount:           number;
  rmseValues:            number[];
  ecsValues:             number[];
  controlEffortValues:   number[];
  rmseMean:              number;
  ecsMean:               number;
  controlEffortMean:     number;
  /** Final-phase distribution. Useful for precision-acquisition; empty for the other kinds. */
  finalPhases:           Map<TrackingPhase, number>;
}

/**
 * Roll a flat list of execution headers into per-pattern summaries.
 * One row per pattern_id encountered.
 */
export function summariseByPattern(headers: ExecutionHeader[]): PatternSummary[] {
  const byPattern = new Map<string, PatternSummary>();
  for (const h of headers) {
    let s = byPattern.get(h.patternId);
    if (!s) {
      const kind = patternKindFor(h.patternId);
      s = {
        patternId:         h.patternId,
        kind,
        starts:            0,
        commits:           0,
        dismisses:         0,
        aborts:            0,
        incompletes:       0,
        completionRate:    0,
        commitDurationsMs: [],
        abortReasons:      new Map(),
        continuous:        kind === 'continuous' ? createContinuousAggregates() : null,
      };
      byPattern.set(h.patternId, s);
    }
    s.starts += 1;
    if (h.terminalKind === 'execution_commit') {
      s.commits += 1;
      if (h.durationMs !== null) s.commitDurationsMs.push(h.durationMs);
      if (s.continuous && h.payload) accumulateContinuousPayload(s.continuous, h.payload);
    } else if (h.terminalKind === 'execution_dismiss') {
      s.dismisses += 1;
    } else if (h.terminalKind === 'execution_abort') {
      s.aborts += 1;
      const reason = normaliseAbortReason(h.abortReason ?? 'unknown');
      s.abortReasons.set(reason, (s.abortReasons.get(reason) ?? 0) + 1);
    } else if (h.terminalKind === 'execution_incomplete') {
      s.incompletes += 1;
    }
  }
  for (const s of byPattern.values()) {
    s.completionRate = s.starts > 0 ? s.commits / s.starts : NaN;
    if (s.continuous) finaliseContinuousAggregates(s.continuous);
  }
  return [...byPattern.values()].sort((a, b) => a.patternId.localeCompare(b.patternId));
}

// ── Continuous-payload aggregation helpers ─────────────────────────────────

function createContinuousAggregates(): ContinuousAggregates {
  return {
    windowCount:         0,
    rmseValues:          [],
    ecsValues:           [],
    controlEffortValues: [],
    rmseMean:            NaN,
    ecsMean:             NaN,
    controlEffortMean:   NaN,
    finalPhases:         new Map(),
  };
}

/**
 * Read the metric summary out of a continuous-window
 * `execution_commit.payload` (shape defined in ADR 0008) and feed it
 * into the running aggregate. Defensive about missing fields — payloads
 * from older builds may not carry every key.
 */
function accumulateContinuousPayload(
  agg:     ContinuousAggregates,
  payload: Record<string, unknown>,
): void {
  agg.windowCount += 1;
  pushIfFinite(agg.rmseValues,          payload.rmseMean);
  pushIfFinite(agg.ecsValues,           payload.ecsFinal);
  pushIfFinite(agg.controlEffortValues, payload.controlEffortTotal);
  const finalPhase = payload.finalPhase;
  if (typeof finalPhase === 'string') {
    const phase = finalPhase as TrackingPhase;
    agg.finalPhases.set(phase, (agg.finalPhases.get(phase) ?? 0) + 1);
  }
}

function pushIfFinite(arr: number[], value: unknown): void {
  if (typeof value === 'number' && Number.isFinite(value)) arr.push(value);
}

function finaliseContinuousAggregates(agg: ContinuousAggregates): void {
  agg.rmseMean          = mean(agg.rmseValues);
  agg.ecsMean           = mean(agg.ecsValues);
  agg.controlEffortMean = mean(agg.controlEffortValues);
}

function mean(values: readonly number[]): number {
  if (values.length === 0) return NaN;
  let sum = 0;
  for (const v of values) sum += v;
  return sum / values.length;
}

/**
 * Collapse abort reasons like `"timeout: composition/children[1]/child"`
 * to the prefix `"timeout"`. The reason strings carry node-path detail
 * that's useful for debugging a single execution but noise when
 * aggregating across many.
 */
export function normaliseAbortReason(reason: string): string {
  const idx = reason.indexOf(':');
  return idx >= 0 ? reason.slice(0, idx).trim() : reason.trim();
}

// ── Statistical helpers ────────────────────────────────────────────────────

/**
 * Linear-interpolated percentile (R-7 / Excel default). Returns NaN for
 * an empty array. `p` is a fraction in [0, 1].
 */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return NaN;
  if (values.length === 1) return values[0];
  const sorted = [...values].sort((a, b) => a - b);
  const idx = (sorted.length - 1) * p;
  const lo  = Math.floor(idx);
  const hi  = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  const frac = idx - lo;
  return sorted[lo] * (1 - frac) + sorted[hi] * frac;
}

/**
 * Equal-width histogram with `binCount` bins spanning [min, max] of the
 * input. Returns an array of `{ from, to, count }` rows; the last bin is
 * inclusive on the right to capture the max. Empty input → no bins.
 */
export interface HistogramBin {
  from:  number;
  to:    number;
  count: number;
}

export function histogram(values: readonly number[], binCount = 10): HistogramBin[] {
  if (values.length === 0 || binCount <= 0) return [];
  const min = Math.min(...values);
  const max = Math.max(...values);
  if (min === max) {
    // Single-value collapse — one bin holds them all.
    return [{ from: min, to: max, count: values.length }];
  }
  const width = (max - min) / binCount;
  const bins: HistogramBin[] = Array.from({ length: binCount }, (_, i) => ({
    from:  min + i * width,
    to:    min + (i + 1) * width,
    count: 0,
  }));
  for (const v of values) {
    let idx = Math.floor((v - min) / width);
    if (idx >= binCount) idx = binCount - 1;     // max value lands in last bin
    if (idx < 0)         idx = 0;
    bins[idx].count += 1;
  }
  return bins;
}

// ── Session list (for the picker) ──────────────────────────────────────────

/** Distinct sessionIds present in the supplied rows, ordered by first appearance. */
export function distinctSessionIds(rows: PatternLogEntryRow[]): string[] {
  const seen = new Set<string>();
  const out:  string[] = [];
  for (const r of rows) {
    if (!seen.has(r.sessionId)) {
      seen.add(r.sessionId);
      out.push(r.sessionId);
    }
  }
  return out;
}

// ── Dual-task attribution + observed-interference annotation (ADR 0009 / 0010) ─

/**
 * One overlap between a continuous primary-task window and a transactional
 * secondary execution within the same session. The metrics view uses
 * these to populate the "concurrent secondaries during this primary"
 * panel (and vice-versa). See [ADR 0009](../../../docs/adr/0009-wickens-mrt-attribution.md).
 */
export interface AttributionLink {
  primaryExecutionId:   string;
  primaryPatternId:     string;
  secondaryExecutionId: string;
  secondaryPatternId:   string;
  /** Overlap interval start in the session-relative clock. */
  overlapStartedAt:     number;
  /** Overlap interval end (inclusive) in the session-relative clock. */
  overlapEndedAt:       number;
  /** Overlap duration in milliseconds — useful for sort + display. */
  overlapMs:            number;
}

/**
 * Join continuous primary windows × transactional secondary executions
 * by `sessionId` + time-window overlap. One link per (primary, secondary)
 * pair that overlaps within the same session. Open-ended headers
 * (`endedAt === null` — e.g. unterminated `execution_start` from a page
 * unload) are excluded; their true end is unknown so attribution would
 * be a guess.
 *
 * Cost: O(P × S) — each primary scans the same-session secondaries.
 * Realistic study sessions stay well under a millisecond.
 */
export function joinPrimaryWithSecondaries(
  headers: ExecutionHeader[],
): AttributionLink[] {
  const primaries:   ExecutionHeader[] = [];
  const secondaries: ExecutionHeader[] = [];
  for (const h of headers) {
    if (h.endedAt === null) continue;
    if (patternKindFor(h.patternId) === 'continuous') primaries.push(h);
    else                                              secondaries.push(h);
  }

  // Bucket secondaries by sessionId so each primary only scans its own session.
  const secondariesBySession = new Map<string, ExecutionHeader[]>();
  for (const s of secondaries) {
    let bucket = secondariesBySession.get(s.sessionId);
    if (!bucket) { bucket = []; secondariesBySession.set(s.sessionId, bucket); }
    bucket.push(s);
  }

  const links: AttributionLink[] = [];
  for (const p of primaries) {
    const bucket = secondariesBySession.get(p.sessionId);
    if (!bucket) continue;
    const pStart = p.startedAt;
    const pEnd   = p.endedAt as number;          // narrowed above by the `endedAt === null` guard
    for (const s of bucket) {
      const sStart = s.startedAt;
      const sEnd   = s.endedAt as number;
      const overlapStart = Math.max(pStart, sStart);
      const overlapEnd   = Math.min(pEnd,   sEnd);
      if (overlapEnd <= overlapStart) continue;  // strictly positive overlap only
      links.push({
        primaryExecutionId:   p.executionId,
        primaryPatternId:     p.patternId,
        secondaryExecutionId: s.executionId,
        secondaryPatternId:   s.patternId,
        overlapStartedAt:     overlapStart,
        overlapEndedAt:       overlapEnd,
        overlapMs:            (overlapEnd - overlapStart) * 1000,
      });
    }
  }
  return links;
}

/**
 * The observed half of the predicted-vs-observed comparison ADR 0010
 * spec'd. For each attribution link, attaches:
 *  - the secondary execution's actual `durationMs`
 *  - its ratio against the median `durationMs` for that secondary
 *    patternId across all (overlap + non-overlap) executions in
 *    `headers`
 *
 * Ratio > 1 means the secondary ran slower than usual during overlap;
 * ratio < 1 means faster. `null` ratio when no median can be computed
 * (single-execution edge, or no terminated secondaries for that pattern).
 *
 * The chart (Sprint 006 Ticket 03) and the CSV / JSON export (Sprint 006
 * Ticket 02) both consume this shape.
 */
export interface LinkWithObserved {
  link:                AttributionLink;
  /** durationMs from the secondary execution's header; null if header lookup failed or no terminal kind. */
  durationMs:          number | null;
  /** durationMs / median(secondary-pattern-durationsMs); null when median unavailable or zero. */
  durationRatio:       number | null;
  /** The median used for the ratio denominator. Null in the same cases. */
  medianForPattern:    number | null;
}

/**
 * One row of the predicted-vs-observed scatter (ADR 0010 Decision 2).
 * Each row aggregates every attribution link that shares a
 * `(primaryPatternId, secondaryPatternId)` pair — the predicted score
 * is identical across links in a pair (the predictor reads pattern
 * id, not execution data) so we take it from the first; the observed
 * value is the mean ratio across links with a non-null ratio.
 */
export interface PredictedVsObservedPoint {
  modalityPairKey:        string;
  primaryPatternId:       string;
  secondaryPatternId:     string;
  predicted:              number;
  observedMeanRatio:      number | null;
  linkCount:              number;
  /** Count of links with a non-null observed ratio (the divisor for the mean). */
  linkCountWithObserved:  number;
}

/**
 * Reduce annotated attribution links to one point per modality pair —
 * the shape the scatter chart plots. `predicted` is taken from the
 * first link in each pair (the predictor is patternId-deterministic);
 * `observedMeanRatio` averages the per-link ratios from
 * `attachObservedRatios`, dropping nulls. Returns rows sorted by
 * `modalityPairKey` for stable rendering.
 */
export function aggregateByModalityPair<L extends AttributionLink & {
  predictedInterference: number;
  modalityPairKey:       string;
}>(
  annotatedLinks: L[],
  headers:        ExecutionHeader[],
): PredictedVsObservedPoint[] {
  if (annotatedLinks.length === 0) return [];
  const observed = attachObservedRatios(annotatedLinks, headers);

  const byPair = new Map<string, {
    key: string;
    primary: string;
    secondary: string;
    predicted: number;
    ratioSum: number;
    ratioCount: number;
    linkCount: number;
  }>();
  for (let i = 0; i < annotatedLinks.length; i++) {
    const link = annotatedLinks[i];
    const ratio = observed[i].durationRatio;
    let bucket = byPair.get(link.modalityPairKey);
    if (!bucket) {
      bucket = {
        key:        link.modalityPairKey,
        primary:    link.primaryPatternId,
        secondary:  link.secondaryPatternId,
        predicted:  link.predictedInterference,
        ratioSum:   0,
        ratioCount: 0,
        linkCount:  0,
      };
      byPair.set(link.modalityPairKey, bucket);
    }
    bucket.linkCount += 1;
    if (ratio !== null && Number.isFinite(ratio)) {
      bucket.ratioSum   += ratio;
      bucket.ratioCount += 1;
    }
  }

  const out: PredictedVsObservedPoint[] = [];
  for (const b of byPair.values()) {
    out.push({
      modalityPairKey:       b.key,
      primaryPatternId:      b.primary,
      secondaryPatternId:    b.secondary,
      predicted:             b.predicted,
      observedMeanRatio:     b.ratioCount > 0 ? b.ratioSum / b.ratioCount : null,
      linkCount:             b.linkCount,
      linkCountWithObserved: b.ratioCount,
    });
  }
  out.sort((a, b) => a.modalityPairKey.localeCompare(b.modalityPairKey));
  return out;
}

export function attachObservedRatios(
  links:   AttributionLink[],
  headers: ExecutionHeader[],
): LinkWithObserved[] {
  // Build durations-by-secondary-patternId across every terminated secondary in `headers`.
  const durationsByPattern = new Map<string, number[]>();
  for (const h of headers) {
    if (h.durationMs === null) continue;
    if (patternKindFor(h.patternId) === 'continuous') continue;
    let arr = durationsByPattern.get(h.patternId);
    if (!arr) { arr = []; durationsByPattern.set(h.patternId, arr); }
    arr.push(h.durationMs);
  }
  // Compute medians once.
  const medianByPattern = new Map<string, number>();
  for (const [pid, vals] of durationsByPattern) {
    medianByPattern.set(pid, percentile(vals, 0.5));
  }
  // Index secondary headers for O(1) lookup.
  const headerByExecutionId = new Map<string, ExecutionHeader>();
  for (const h of headers) headerByExecutionId.set(h.executionId, h);

  const out: LinkWithObserved[] = [];
  for (const link of links) {
    const secondary = headerByExecutionId.get(link.secondaryExecutionId);
    const durationMs = secondary?.durationMs ?? null;
    const median     = medianByPattern.get(link.secondaryPatternId);
    const ratio      = durationMs !== null && median !== undefined && median > 0
      ? durationMs / median
      : null;
    out.push({
      link,
      durationMs,
      durationRatio:    ratio,
      medianForPattern: median ?? null,
    });
  }
  return out;
}

// Time-weighted RMSE over [t0, t1]: √(Σ‖e‖²·dt / Σdt), matching the headline
// definition (control-metrics.md §4) so it is robust to frame-rate jitter.
// Falls back to frame-count weighting only for legacy samples without dt.
export function rmseOverWindow(
  samples: readonly TrackingSample[],
  t0:      number,
  t1:      number,
): number | null {
  let sumSq = 0;
  let sumDt = 0;
  for (const s of samples) {
    if (s.t < t0 || s.t > t1) continue;
    const e2 = s.pitchError * s.pitchError + s.rollError * s.rollError;
    const dt = Number.isFinite(s.dt) && s.dt > 0 ? s.dt : 1;
    if (Number.isFinite(e2)) { sumSq += e2 * dt; sumDt += dt; }
  }
  return sumDt > 0 ? Math.sqrt(sumSq / sumDt) : null;
}

