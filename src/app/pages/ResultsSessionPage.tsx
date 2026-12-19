/**
 * /results/:sessionId — per-session drilldown over persisted execution rows.
 *
 * Sprint 009's first drilldown surface: session metadata, persisted artifact
 * counts, and an execution timeline built from `pattern_log_entries`.
 */

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { ArrowLeft, ClipboardList } from 'lucide-react';
import * as S from '../styles';
import { DB, type SessionRow, type PatternLogEntryRow, type TaskIntervalEvent, type TrackingSample } from '../utils/db';
import {
  groupByExecution,
  patternKindFor,
  rmseOverWindow,
  type ExecutionHeader,
} from '../utils/metrics';
import { formatPercent, formatDuration as formatSeconds } from '../utils/formatters';
import { computeRegulatorSpectralMetrics, steadyStateWarmupS, type RegulatorSpectralMetrics } from '../sim/regulatorSpectralMetrics';
import {
  frameFromSamples,
  gazeHeatmap,
  onScreenFraction,
  meanGazePosition,
  scaleAoiToFrame,
  aoiDwellForWindow,
  gazeCoverage,
  type LabelledRect,
} from '../utils/gaze/gazeAnalysis';
import type { GazeSample, GazeAoi, SessionSummary } from '../utils/db';
import { sessionModality } from '../utils/sessionModality';

type DataEntries = Awaited<ReturnType<typeof DB.getDataEntries>>;
type TaskIntervals = Awaited<ReturnType<typeof DB.getTaskIntervals>>;
type AssessmentResults = Awaited<ReturnType<typeof DB.getAssessmentResults>>;
type TrackingSamples = Awaited<ReturnType<typeof DB.getTrackingSamples>>;
type GazeSamples = Awaited<ReturnType<typeof DB.getGazeSamples>>;

const MIN_CHART_POINTS = 500;
const CHART_SAMPLE_FRACTION = 0.6;
const TIMELINE_PAD_PCT = 2.5;

interface SessionDrilldownState {
  session:       SessionRow | undefined;
  rows:          PatternLogEntryRow[];
  dataEntries:   DataEntries;
  taskIntervals: TaskIntervals;
  assessments:   AssessmentResults;
  trackingSamples: TrackingSamples;
  gazeSamples:   GazeSamples;
}

export const ResultsSessionPage: React.FC = () => {
  const { sessionId } = useParams();
  const [data, setData] = useState<SessionDrilldownState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedExecutionId, setSelectedExecutionId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setSelectedExecutionId(null);
    if (!sessionId) {
      setError('Missing session id');
      setLoading(false);
      return () => { cancelled = true; };
    }

    Promise.all([
      DB.getSession(sessionId),
      DB.queryLogEntries({ sessionId }),
      DB.getDataEntries(sessionId),
      DB.getTaskIntervals(sessionId),
      DB.getAssessmentResults(sessionId),
      DB.getTrackingSamples(sessionId),
      DB.getGazeSamples(sessionId),
    ])
      .then(([session, rows, dataEntries, taskIntervals, assessments, trackingSamples, gazeSamples]) => {
        if (cancelled) return;
        setData({ session, rows, dataEntries, taskIntervals, assessments, trackingSamples, gazeSamples });
        setLoading(false);
      })
      .catch(err => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
        setLoading(false);
      });

    return () => { cancelled = true; };
  }, [sessionId]);

  const headers = useMemo(
    () => data ? groupByExecution(data.rows) : [],
    [data],
  );
  // Callout windows for the gaze AOI-dwell table — built with the same helper
  // the metrics timeline uses, so the windows are identical.
  const gazeCalloutWindows = useMemo(
    () => data ? calloutWindowsFor(data.session, data.trackingSamples, headers, data.taskIntervals) : [],
    [data, headers],
  );
  const missing = !loading && !error && data && !data.session && headers.length === 0;

  return (
    <div className={S.pageShell}>
      <header className="px-6 py-4 border-b border-fds-border bg-fds-surface-card flex flex-wrap items-center gap-3">
        <Link
          to="/results"
          className="inline-flex items-center gap-2 px-3 py-1.5 rounded-md border border-fds-border-subtle text-xs font-bold uppercase tracking-wider text-fds-text-secondary hover:bg-fds-surface-raised hover:text-fds-text transition-colors"
        >
          <ArrowLeft className="w-3 h-3" />
          Results
        </Link>
        <div className="flex items-center gap-3">
          <ClipboardList className="w-5 h-5 text-fds-accent" />
          <div>
            <h1 className="text-lg font-bold tracking-tight">Session Drilldown</h1>
            <div className="text-xs text-fds-text-muted font-mono">{sessionId}</div>
          </div>
          <SessionIdentityPills session={data?.session} />
        </div>
      </header>

      <div className="flex-1 overflow-y-auto px-6 py-6 space-y-6">
        {loading && (
          <div className="text-center py-12 text-fds-text-muted text-sm">Loading…</div>
        )}
        {error && (
          <div className="border border-fds-error-tint-border bg-fds-error-tint rounded-xl p-4 text-fds-error text-sm font-mono">
            {error}
          </div>
        )}
        {missing && <EmptySession sessionId={sessionId ?? ''} />}
        {!loading && !error && data && !missing && (
          <>
            <SessionOverview
              session={data.session}
              executionCount={headers.length}
              dataEntryCount={data.dataEntries.length}
              taskIntervalCount={data.taskIntervals.length}
              assessmentCount={data.assessments.length}
              trackingSampleCount={data.trackingSamples.length}
            />
            <MetricsTimelineWorkbench
              session={data.session}
              headers={headers}
              taskIntervals={data.taskIntervals}
              trackingSamples={data.trackingSamples}
              selectedExecutionId={selectedExecutionId}
              onSelectExecution={setSelectedExecutionId}
            />
            <GazePreview
              gaze={data.gazeSamples}
              aois={data.session?.summary?.gazeAois}
              summary={data.session?.summary}
              calloutWindows={gazeCalloutWindows}
            />
            <AssessmentCharts assessments={data.assessments} />
          </>
        )}
      </div>
    </div>
  );
};

const SessionOverview: React.FC<{
  session: SessionRow | undefined;
  executionCount: number;
  dataEntryCount: number;
  taskIntervalCount: number;
  assessmentCount: number;
  trackingSampleCount: number;
}> = ({ session, executionCount, dataEntryCount, taskIntervalCount, assessmentCount, trackingSampleCount }) => (
  <div className="grid grid-cols-2 xl:grid-cols-7 gap-3">
    <DrilldownStat label="Outcome" value={session?.summary?.outcome ?? 'unknown'} />
    <DrilldownStat label="Duration" value={formatSeconds(session?.summary?.durationS)} />
    <DrilldownStat label="Executions" value={String(executionCount)} />
    <DrilldownStat label="Data entries" value={String(dataEntryCount)} />
    <DrilldownStat label="Task intervals" value={String(taskIntervalCount)} />
    <DrilldownStat label="Assessments" value={String(assessmentCount)} />
    <DrilldownStat label="Tracking samples" value={String(trackingSampleCount)} />
  </div>
);

const DrilldownStat: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="border border-fds-border rounded-lg bg-fds-surface-card px-4 py-3 min-h-[76px]">
    <div className="text-[10px] text-fds-text-muted uppercase tracking-wider font-bold mb-1">{label}</div>
    <div className="text-lg font-mono text-fds-text leading-tight break-words">{value}</div>
  </div>
);

type PreviewMetric = 'rmse' | 'pitchError' | 'rollError';
type PreviewMode = PreviewMetric | 'stickVsDisturbance';

/**
 * One trace on the preview chart. `normGroup` ties series that must be
 * normalised together (to ±1 by the group's peak magnitude) so signals on
 * different units — stick deflection (±1) vs disturbance rate (deg/s) — can
 * be overlaid and compared by phase rather than swamped by scale.
 */
interface ChartSeries {
  key:        string;
  label:      string;
  colorClass: string;
  dash?:      boolean;
  valueOf:    (sample: TrackingSample) => number;
  normGroup?: string;
}

interface PreviewDef {
  label:    string;
  series:   ChartSeries[];
  /** Optional reading guide shown under the chart header (e.g. the overlay phase legend). */
  caption?: string;
}

const PREVIEW_METRICS: Record<PreviewMetric, PreviewDef> = {
  rmse: {
    label: 'RMSE',
    series: [{ key: 'rmse', label: 'RMSE', colorClass: 'stroke-fds-accent', valueOf: s => s.rmse }],
  },
  pitchError: {
    label: 'Pitch error',
    series: [{ key: 'pitchError', label: 'Pitch error', colorClass: 'stroke-fds-accent', valueOf: s => s.pitchError }],
  },
  rollError: {
    label: 'Roll error',
    series: [{ key: 'rollError', label: 'Roll error', colorClass: 'stroke-fds-accent', valueOf: s => s.rollError }],
  },
};

// The McRuer loop the regulator task closes is u(t) (stick) fighting d(t)
// (disturbance). The "Stick vs disturbance" tab overlays the four ends of that
// loop — each independently toggleable, so any combination can be compared
// (e.g. Stick X vs Pitch disturbance). Each source is normalised per group
// (stick ±1, disturbance by its own peak) so anti-phase (correcting) vs in-phase
// (driving) is visible per frame — the eyeball version of CCF_corrective.
const STICK_DISTURBANCE_SERIES: ChartSeries[] = [
  { key: 'sx', label: 'Stick X (roll)',    colorClass: 'stroke-cyan-400',              valueOf: s => s.stickX,                    normGroup: 'stick' },
  { key: 'sy', label: 'Stick Y (pitch)',   colorClass: 'stroke-amber-400',             valueOf: s => s.stickY,                    normGroup: 'stick' },
  { key: 'dr', label: 'Roll disturbance',  colorClass: 'stroke-cyan-400',  dash: true, valueOf: s => s.disturbanceRollRate  ?? 0, normGroup: 'dist' },
  { key: 'dp', label: 'Pitch disturbance', colorClass: 'stroke-amber-400', dash: true, valueOf: s => s.disturbancePitchRate ?? 0, normGroup: 'dist' },
];

const PREVIEW_OPTIONS: Array<{ key: PreviewMode; label: string }> = [
  ...Object.entries(PREVIEW_METRICS).map(([key, metric]) => ({
    key: key as PreviewMetric,
    label: metric.label,
  })),
  { key: 'stickVsDisturbance', label: 'Stick vs disturbance' },
];

interface CalloutWindow {
  id: string;
  issuedAt: number;
  start: number;
  end: number;
  label: string;
  patternId: string | null;
  executionId: string | null;
  selected?: boolean;
  status: 'responded' | 'expired' | 'open' | 'incomplete' | 'cancelled';
  value?: string;
}

// Default chart dimensions used for initial render before the ResizeObserver
// fires and for any environment that doesn't have ResizeObserver (e.g. jsdom
// without our test stub). Real layouts use the observed container size.
const CHART_FALLBACK_W = 560;
const CHART_FALLBACK_H = 220;
const CHART_MIN_W = 240;
const CHART_MIN_H = 140;
const CHART_PAD_LEFT = 50;
const CHART_PAD_RIGHT = 16;
const CHART_PAD_TOP = 18;
const CHART_PAD_BOTTOM = 40;

const MetricLineChart: React.FC<{
  label: string;
  series: ChartSeries[];
  samples: TrackingSample[];
  caption?: string;
  toolbar?: React.ReactNode;
  highlightWindow?: { start: number; end: number };
  calloutWindows?: CalloutWindow[];
  height?: number;
}> = ({ label, series, samples, caption, toolbar, highlightWindow, calloutWindows = [], height = CHART_FALLBACK_H }) => {
  const [hovered, setHovered] = useState<{ t: number; value: number; label: string } | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState<{ w: number; h: number }>({ w: CHART_FALLBACK_W, h: height });

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    // Initial read in case ResizeObserver hasn't fired yet (e.g. test stub).
    const rect = container.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      setSize({ w: Math.max(CHART_MIN_W, rect.width), h: Math.max(CHART_MIN_H, rect.height) });
    }
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(entries => {
      for (const entry of entries) {
        const { width, height: observedHeight } = entry.contentRect;
        if (width > 0 && observedHeight > 0) {
          setSize({ w: Math.max(CHART_MIN_W, width), h: Math.max(CHART_MIN_H, observedHeight) });
        }
      }
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  const maxPoints = Math.max(MIN_CHART_POINTS, Math.ceil(samples.length * CHART_SAMPLE_FRACTION));

  // Peak |value| per normGroup: series sharing a group are scaled to ±1 by the
  // group's peak so signals on different units (stick ±1 vs disturbance deg/s)
  // overlay comparably by phase rather than one swamping the other.
  const normPeaks = useMemo(() => {
    const peaks: Record<string, number> = {};
    for (const s of series) {
      if (!s.normGroup) continue;
      let peak = peaks[s.normGroup] ?? 0;
      for (const sample of samples) {
        const v = Math.abs(s.valueOf(sample));
        if (Number.isFinite(v) && v > peak) peak = v;
      }
      peaks[s.normGroup] = peak;
    }
    return peaks;
  }, [series, samples]);

  const plottedSeries = useMemo(
    () => series.map(s => {
      const peak = s.normGroup ? (normPeaks[s.normGroup] ?? 0) : 0;
      const points = downsampleSeries(
        samples
          .map(sample => {
            const raw = s.valueOf(sample);
            return { t: sample.t, value: peak > 0 ? raw / peak : raw };
          })
          .filter(point => Number.isFinite(point.t) && Number.isFinite(point.value)),
        maxPoints,
      );
      return { key: s.key, label: s.label, colorClass: s.colorClass, dash: s.dash ?? false, points };
    }),
    [series, samples, maxPoints, normPeaks],
  );

  // The first series drives hover + the "samples shown" count.
  const plotted = plottedSeries[0]?.points ?? [];
  const allPoints = plottedSeries.flatMap(s => s.points);

  if (allPoints.length === 0) {
    return (
      <div className="border border-fds-border-subtle rounded-lg bg-fds-surface p-4 text-sm text-fds-text-muted">
        No finite {label} samples.
      </div>
    );
  }

  const W = size.w;
  const H = size.h;
  const padLeft = CHART_PAD_LEFT;
  const padRight = CHART_PAD_RIGHT;
  const padTop = CHART_PAD_TOP;
  const padBottom = CHART_PAD_BOTTOM;
  const innerW = Math.max(1, W - padLeft - padRight);
  const innerH = Math.max(1, H - padTop - padBottom);
  let tMin = Infinity, tMax = -Infinity, rawMin = Infinity, rawMax = -Infinity;
  for (const point of allPoints) {
    if (point.t < tMin) tMin = point.t;
    if (point.t > tMax) tMax = point.t;
    if (point.value < rawMin) rawMin = point.value;
    if (point.value > rawMax) rawMax = point.value;
  }
  const yPad = rawMin === rawMax ? Math.max(1, Math.abs(rawMin) * 0.1) : (rawMax - rawMin) * 0.08;
  const yMin = rawMin - yPad;
  const yMax = rawMax + yPad;

  const xToPx = (t: number): number => padLeft + ((t - tMin) / Math.max(tMax - tMin, 1)) * innerW;
  const yToPx = (value: number): number => padTop + innerH - ((value - yMin) / Math.max(yMax - yMin, 1)) * innerH;
  const seriesPaths = plottedSeries.map(s => ({
    key:        s.key,
    label:      s.label,
    colorClass: s.colorClass,
    dash:       s.dash,
    points:     s.points.map(point => `${xToPx(point.t).toFixed(1)},${yToPx(point.value).toFixed(1)}`).join(' '),
  }));
  const showLegend = plottedSeries.length > 1;
  // Multi-tick axes: ~5 round-numbered ticks per axis, with gridlines.
  const xTicks = niceTicks(tMin, tMax, 5);
  const yTicks = niceTicks(yMin, yMax, 5);
  const highlight = highlightWindow
    ? {
        x: xToPx(Math.max(tMin, highlightWindow.start)),
        w: Math.max(1, xToPx(Math.min(tMax, highlightWindow.end)) - xToPx(Math.max(tMin, highlightWindow.start))),
      }
    : null;
  const annotatedWindows = calloutWindows
    .filter(window => window.end > tMin && window.start < tMax)
    .map(window => {
      const start = Math.max(tMin, window.start);
      const end = Math.min(tMax, window.end);
      return {
        ...window,
        x: xToPx(start),
        w: Math.max(1, xToPx(end) - xToPx(start)),
        tickX: xToPx(Math.max(tMin, Math.min(tMax, window.issuedAt))),
      };
    });
  const hoveredPoint = hovered
    ? { x: xToPx(hovered.t), y: yToPx(hovered.value) }
    : null;
  // Multi-series tooltips also carry the series label, so they need more room.
  const tooltipW = showLegend ? 184 : 114;

  const handlePointerMove = (event: React.PointerEvent<SVGSVGElement>): void => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || allPoints.length === 0) return;
    const relativeX = Math.max(padLeft, Math.min(W - padRight, ((event.clientX - rect.left) / rect.width) * W));
    const relativeY = ((event.clientY - rect.top) / Math.max(rect.height, 1)) * H;
    const t = tMin + ((relativeX - padLeft) / Math.max(innerW, 1)) * Math.max(tMax - tMin, 1);
    // Pick the series whose trace lies under the cursor: nearest point by time
    // within each series, then the series closest to the cursor vertically.
    // (All series share the same downsampled time grid.)
    let best: { t: number; value: number; label: string } | null = null;
    let bestYDistance = Infinity;
    for (const s of plottedSeries) {
      if (s.points.length === 0) continue;
      let np = s.points[0];
      let nd = Math.abs(np.t - t);
      for (let i = 1; i < s.points.length; i += 1) {
        const d = Math.abs(s.points[i].t - t);
        if (d < nd) { np = s.points[i]; nd = d; }
      }
      const yDistance = Math.abs(yToPx(np.value) - relativeY);
      if (yDistance < bestYDistance) {
        bestYDistance = yDistance;
        best = { t: np.t, value: np.value, label: s.label };
      }
    }
    if (best) setHovered(best);
  };

  return (
    <div className="border border-fds-border-subtle rounded-lg bg-fds-surface p-4 h-full min-h-0 flex flex-col overflow-hidden">
      <div className="flex items-start justify-between gap-3 mb-2 shrink-0">
        <div className="min-w-0">
          <h3 className="text-xs font-bold text-fds-text-muted uppercase tracking-wider">
            {label} over time
          </h3>
          {caption && (
            <p className="text-[10px] text-fds-text-muted mt-0.5 leading-snug">{caption}</p>
          )}
          {showLegend && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1">
              {seriesPaths.map(s => (
                <span key={s.key} className="inline-flex items-center gap-1 text-[10px] font-mono text-fds-text-muted">
                  <svg width="16" height="6" className="shrink-0" aria-hidden="true">
                    <line
                      x1="0" y1="3" x2="16" y2="3"
                      className={s.colorClass}
                      strokeWidth={2}
                      strokeDasharray={s.dash ? '3 2' : undefined}
                    />
                  </svg>
                  {s.label}
                </span>
              ))}
            </div>
          )}
        </div>
        <div className="flex flex-col items-end gap-1 shrink-0">
          {toolbar}
          <div className="text-[11px] font-mono text-fds-text-muted">
            {plotted.length} of {samples.length} samples shown
          </div>
        </div>
      </div>
      <div ref={containerRef} className="min-h-0 flex-1 overflow-hidden">
        <svg
          width={W}
          height={H}
          viewBox={`0 0 ${W} ${H}`}
          className="block"
          role="img"
          data-interactive-chart="true"
          aria-label={`${label} over time`}
          onPointerMove={handlePointerMove}
          onPointerLeave={() => setHovered(null)}
        >
          {/* Gridlines — horizontal (one per Y tick), vertical (one per X tick). */}
          {yTicks.map(value => {
            const y = yToPx(value);
            return (
              <line
                key={`y-grid-${value}`}
                x1={padLeft}
                y1={y}
                x2={W - padRight}
                y2={y}
                className="stroke-fds-border-subtle/40"
                strokeWidth={1}
              />
            );
          })}
          {xTicks.map(value => {
            const x = xToPx(value);
            return (
              <line
                key={`x-grid-${value}`}
                x1={x}
                y1={padTop}
                x2={x}
                y2={H - padBottom}
                className="stroke-fds-border-subtle/30"
                strokeWidth={1}
              />
            );
          })}
          {/* Axes. */}
          <line x1={padLeft} y1={H - padBottom} x2={W - padRight} y2={H - padBottom} className="stroke-fds-border" strokeWidth={1} />
          <line x1={padLeft} y1={padTop} x2={padLeft} y2={H - padBottom} className="stroke-fds-border" strokeWidth={1} />
          {annotatedWindows.map((window, index) => (
            <g key={window.id}>
              <rect
                x={window.x}
                y={padTop}
                width={window.w}
                height={innerH}
                className={window.selected ? 'fill-blue-500/18 stroke-blue-300/70' : 'fill-blue-500/8 stroke-blue-400/25'}
              />
              <line
                x1={window.tickX}
                y1={padTop}
                x2={window.tickX}
                y2={H - padBottom}
                className="stroke-amber-300/60"
                strokeWidth={1}
                strokeDasharray="3 3"
              />
              <text
                x={window.tickX + 3}
                y={padTop + 12 + (index % 2) * 12}
                className="fill-fds-text-muted"
                fontSize="9"
                fontFamily="monospace"
              >
                {window.label}
              </text>
            </g>
          ))}
          {highlight && (
            <rect
              x={highlight.x}
              y={padTop}
              width={highlight.w}
              height={innerH}
              className="fill-blue-500/15 stroke-blue-400/35"
            />
          )}
          {seriesPaths.map(s => (
            <polyline
              key={s.key}
              points={s.points}
              fill="none"
              className={s.colorClass}
              strokeWidth={2}
              strokeDasharray={s.dash ? '4 3' : undefined}
            >
              <title>{s.label}</title>
            </polyline>
          ))}
          {hovered && hoveredPoint && (
            <g pointerEvents="none">
              <line
                x1={hoveredPoint.x}
                y1={padTop}
                x2={hoveredPoint.x}
                y2={H - padBottom}
                className="stroke-fds-accent/50"
                strokeWidth={1}
              />
              <circle cx={hoveredPoint.x} cy={hoveredPoint.y} r={4} className="fill-fds-accent stroke-black" strokeWidth={1.5} />
              <rect
                x={Math.min(W - padRight - (tooltipW + 4), Math.max(padLeft + 4, hoveredPoint.x + 8))}
                y={Math.max(padTop + 4, hoveredPoint.y - 30)}
                width={tooltipW}
                height={26}
                rx={4}
                className="fill-black/85 stroke-fds-border-subtle"
              />
              <text
                x={Math.min(W - padRight - (tooltipW - 4), Math.max(padLeft + 12, hoveredPoint.x + 16))}
                y={Math.max(padTop + 20, hoveredPoint.y - 14)}
                className="fill-fds-text"
                fontSize="10"
                fontFamily="monospace"
              >
                {formatClock(hovered.t)} · {showLegend ? `${hovered.label} ` : ''}{formatCompactNumber(hovered.value)}
              </text>
            </g>
          )}
          {/* X tick labels. */}
          {xTicks.map(value => (
            <g key={`x-label-${value}`}>
              <line
                x1={xToPx(value)}
                y1={H - padBottom}
                x2={xToPx(value)}
                y2={H - padBottom + 4}
                className="stroke-fds-border"
                strokeWidth={1}
              />
              <text
                x={xToPx(value)}
                y={H - padBottom + 16}
                textAnchor="middle"
                className="fill-fds-text-muted"
                fontSize="10"
                fontFamily="monospace"
              >
                {formatClock(value)}
              </text>
            </g>
          ))}
          {/* Y tick labels. */}
          {yTicks.map(value => (
            <g key={`y-label-${value}`}>
              <line
                x1={padLeft - 4}
                y1={yToPx(value)}
                x2={padLeft}
                y2={yToPx(value)}
                className="stroke-fds-border"
                strokeWidth={1}
              />
              <text
                x={padLeft - 6}
                y={yToPx(value) + 3}
                textAnchor="end"
                className="fill-fds-text-muted"
                fontSize="10"
                fontFamily="monospace"
              >
                {formatCompactNumber(value)}
              </text>
            </g>
          ))}
        </svg>
      </div>
    </div>
  );
};

/**
 * The "Stick vs disturbance" preview tab. Renders the four loop ends (stick X/Y,
 * roll/pitch disturbance) with an independent on/off toggle per signal, so any
 * combination can be overlaid — e.g. Stick X (roll) against Pitch disturbance.
 */
const StickDisturbanceChart: React.FC<{
  samples: TrackingSample[];
  highlightWindow?: { start: number; end: number };
  calloutWindows?: CalloutWindow[];
  height?: number;
}> = ({ samples, highlightWindow, calloutWindows, height }) => {
  const [enabled, setEnabled] = useState<Record<string, boolean>>(
    () => Object.fromEntries(STICK_DISTURBANCE_SERIES.map(s => [s.key, true])),
  );
  const series = STICK_DISTURBANCE_SERIES.filter(s => enabled[s.key]);
  const toggle = (
    <div className="flex flex-wrap justify-end gap-1" role="group" aria-label="Signals">
      {STICK_DISTURBANCE_SERIES.map(s => (
        <button
          key={s.key}
          type="button"
          onClick={() => setEnabled(e => ({ ...e, [s.key]: !e[s.key] }))}
          aria-pressed={!!enabled[s.key]}
          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono transition-colors border ${
            enabled[s.key]
              ? 'border-fds-border-subtle bg-fds-accent/15 text-fds-text'
              : 'border-transparent text-fds-text-muted hover:text-fds-text opacity-60'
          }`}
        >
          <svg width="14" height="6" className="shrink-0" aria-hidden="true">
            <line x1="0" y1="3" x2="14" y2="3" className={s.colorClass} strokeWidth={2} strokeDasharray={s.dash ? '3 2' : undefined} />
          </svg>
          {s.label}
        </button>
      ))}
    </div>
  );
  return (
    <MetricLineChart
      label="Stick vs disturbance"
      series={series}
      caption="Normalised per source · solid = stick, dashed = disturbance · mirror (anti-phase) = correcting, together = driving · toggle any signal."
      toolbar={toggle}
      samples={samples}
      highlightWindow={highlightWindow}
      calloutWindows={calloutWindows}
      height={height}
    />
  );
};

/**
 * Generate ~`targetCount` round-numbered tick values covering `[min, max]`.
 * Uses the standard 1/2/5 × 10^k step selection. Returns ticks that lie
 * within (or on) the data range; callers can render gridlines + labels.
 */
function niceTicks(min: number, max: number, targetCount: number): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) {
    return [min];
  }
  const range = max - min;
  const rough = range / Math.max(1, targetCount);
  const magnitude = Math.pow(10, Math.floor(Math.log10(rough)));
  const norm = rough / magnitude;
  let step: number;
  if (norm >= 5) step = 10 * magnitude;
  else if (norm >= 2) step = 5 * magnitude;
  else if (norm >= 1) step = 2 * magnitude;
  else step = magnitude;
  const first = Math.ceil(min / step) * step;
  const ticks: number[] = [];
  for (let value = first; value <= max + step * 0.001; value += step) {
    // Round to step's precision so 60.00000001 → 60.
    const rounded = Math.round(value / step) * step;
    ticks.push(Number(rounded.toFixed(10)));
  }
  return ticks;
}

const AssessmentCharts: React.FC<{ assessments: AssessmentResults }> = ({ assessments }) => {
  if (assessments.length === 0) {
    return (
      <div className="border border-fds-border rounded-xl bg-fds-surface-card p-6 text-sm text-fds-text-muted">
        No assessment results found for this session.
      </div>
    );
  }

  return (
    <div className="border border-fds-border rounded-xl bg-fds-surface-card p-6 space-y-4">
      <div>
        <h2 className="text-xs font-bold text-fds-text-muted uppercase tracking-wider">
          Assessment results
        </h2>
        <p className="text-xs text-fds-text-muted mt-1">
          Subjective workload/usability scores collected after the run.
        </p>
      </div>
      <div className="grid lg:grid-cols-2 gap-4">
        {assessments.map((assessment, index) => (
          <AssessmentBarChart key={`${assessment.assessmentType}-${index}`} assessment={assessment} />
        ))}
      </div>
    </div>
  );
};

const AssessmentBarChart: React.FC<{ assessment: AssessmentResults[number] }> = ({ assessment }) => {
  const values = Object.entries(assessment.response)
    .filter(([, value]) => typeof value === 'number' && Number.isFinite(value))
    .map(([key, value]) => ({ key, value: value as number }));
  const max = assessment.assessmentType === 'nasa-tlx'
    ? 100
    : Math.max(5, ...values.map(item => item.value));

  return (
    <div className="border border-fds-border-subtle rounded-lg bg-fds-surface p-4">
      <div className="flex items-start justify-between gap-3 mb-3">
        <h3 className="text-xs font-bold text-fds-text-muted uppercase tracking-wider">
          {assessment.assessmentType}
        </h3>
        <div className="text-[11px] text-fds-text-muted font-mono">
          {Math.round(assessment.durationMs / 1000)} s
        </div>
      </div>
      <div className="space-y-2">
        {values.map(item => (
          <div key={item.key} className="grid grid-cols-[minmax(92px,0.7fr)_1fr_42px] items-center gap-2 text-xs">
            <span className="text-fds-text-secondary truncate">{humanizeAssessmentKey(item.key)}</span>
            <div className="h-2 rounded bg-fds-surface-raised overflow-hidden">
              <div
                className="h-full bg-fds-accent"
                style={{ width: `${Math.max(2, Math.min(100, (item.value / max) * 100))}%` }}
              />
            </div>
            <span className="font-mono text-fds-text-muted text-right">{formatCompactNumber(item.value)}</span>
          </div>
        ))}
      </div>
    </div>
  );
};

const MetricsTimelineWorkbench: React.FC<{
  session: SessionRow | undefined;
  headers: ExecutionHeader[];
  taskIntervals: TaskIntervals;
  trackingSamples: TrackingSample[];
  selectedExecutionId: string | null;
  onSelectExecution: (executionId: string) => void;
}> = ({ session, headers, taskIntervals, trackingSamples, selectedExecutionId, onSelectExecution }) => {
  const sorted = sortHeaders(headers);
  const primaries = sorted.filter(header => patternKindFor(header.patternId) === 'continuous');
  const secondaries = sorted.filter(header => patternKindFor(header.patternId) !== 'continuous');
  const timelineStart = 0;
  const timelineEnd = timelineEndFor(session, trackingSamples, headers);
  const sortedSamples = useMemo(
    () => trackingSamples
      .filter(sample => Number.isFinite(sample.t) && sample.t >= timelineStart && sample.t <= timelineEnd)
      .slice()
      .sort((a, b) => a.t - b.t),
    [trackingSamples, timelineEnd],
  );

  if (headers.length === 0 && sortedSamples.length === 0) {
    return (
      <div className="border border-fds-border rounded-xl bg-fds-surface-card p-6 text-sm text-fds-text-muted">
        No execution or tracking rows found for this session.
      </div>
    );
  }

  const range = Math.max(1, timelineEnd - timelineStart);
  const primaryLanes = primaries.length > 0 ? primaries : [syntheticPrimaryHeader(timelineStart, timelineEnd)];
  const calloutWindows = buildCalloutWindows(taskIntervals, secondaries, timelineEnd);
  const selectedCallout = selectedExecutionId
    ? calloutWindows.find(window => window.id === selectedExecutionId)
    : null;
  const selectedPrimary = (
    selectedExecutionId
      ? primaryLanes.find(header => header.executionId === selectedExecutionId)
      : null
  );
  const selected = selectedCallout
    ? { kind: 'callout' as const, callout: selectedCallout }
    : { kind: 'primary' as const, header: selectedPrimary ?? primaryLanes[0] };
  const annotatedCallouts = calloutWindows.map(window => ({
    ...window,
    selected: selected.kind === 'callout' && selected.callout.id === window.id,
  }));
  const ticks = buildTimelineTicks(timelineStart, timelineEnd);
  const leftPct = (t: number): number => {
    const raw = ((clamp(t, timelineStart, timelineEnd) - timelineStart) / range) * 100;
    return TIMELINE_PAD_PCT + (raw * (100 - TIMELINE_PAD_PCT * 2)) / 100;
  };
  const widthPct = (start: number, end: number): number => {
    const raw = ((clamp(end, timelineStart, timelineEnd) - clamp(start, timelineStart, timelineEnd)) / range) * 100;
    return Math.max(1.5, (raw * (100 - TIMELINE_PAD_PCT * 2)) / 100);
  };

  return (
    <div className="border border-fds-border rounded-xl bg-fds-surface-card p-5 space-y-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-xs font-bold text-fds-text-muted uppercase tracking-wider">
            Metrics timeline
          </h2>
          <p className="text-xs text-fds-text-muted mt-1">
            Preview the primary control trace by default, then select a callout on the timeline to inspect its metric window.
          </p>
        </div>
        <div className="font-mono text-xs text-fds-text-muted">
          {formatClock(timelineStart)} - {formatClock(timelineEnd)}
        </div>
      </div>

      <div className="rounded-lg border border-fds-border-subtle bg-fds-surface p-4 min-h-[560px] overflow-hidden">
        {selected.kind === 'primary' ? (
          <PrimaryMetricsPreview
            header={selected.header}
            samples={sortedSamples}
            calloutWindows={annotatedCallouts}
            warmupS={steadyStateWarmupS(session?.summary?.disturbanceOnsetT)}
          />
        ) : (
          <CalloutMetricsPreview
            callout={selected.callout}
            samples={sortedSamples}
            calloutWindows={annotatedCallouts}
          />
        )}
      </div>

      <div className="space-y-3">
        <div className="grid grid-cols-[108px_1fr] gap-4 items-end">
          <div />
          <div className="relative h-6 font-mono text-[10px] text-fds-text-muted">
            {ticks.map(tick => (
              <span
                key={tick}
                className="absolute -translate-x-1/2"
                style={{ left: `${leftPct(tick)}%` }}
              >
                {formatTick(tick)}
              </span>
            ))}
          </div>
        </div>

        <TimelineRow label="Primary">
          <div
            className="relative rounded-md border border-fds-border-subtle bg-fds-surface overflow-hidden"
            style={{ height: `${Math.max(40, primaryLanes.length * 30 + 10)}px` }}
          >
            {primaryLanes.map((lane, index) => {
              const laneEnd = executionEnd(lane, timelineEnd);
              return (
                <button
                  key={lane.executionId}
                  type="button"
                  onClick={() => onSelectExecution(lane.executionId)}
                  aria-pressed={selected.kind === 'primary' && selected.header.executionId === lane.executionId}
                  aria-label={`Preview primary control task ${lane.patternId}`}
                  className={`absolute h-7 rounded border px-3 text-left text-[10px] font-mono transition-colors ${
                    selected.kind === 'primary' && selected.header.executionId === lane.executionId
                      ? 'border-cyan-300 bg-cyan-500/25 text-cyan-50'
                      : 'border-cyan-500/45 bg-cyan-500/12 text-cyan-100 hover:bg-cyan-500/20'
                  }`}
                  style={{
                    left: `${leftPct(lane.startedAt)}%`,
                    top: `${6 + index * 30}px`,
                    width: `${widthPct(lane.startedAt, laneEnd)}%`,
                  }}
                  title={`${lane.patternId} ${formatClock(lane.startedAt)} - ${formatClock(laneEnd)}`}
                >
                  <span className="font-bold">{lane.patternId}</span>
                  <span className="ml-2 text-fds-text-muted italic">(continuous)</span>
                </button>
              );
            })}
          </div>
        </TimelineRow>

        <TimelineRow label="Secondary">
          <div className="relative h-20 rounded-md border border-fds-border-subtle bg-fds-surface overflow-hidden">
            {calloutWindows.length === 0 && (
              <div className="absolute inset-0 flex items-center px-3 text-xs text-fds-text-muted">
                No secondary callouts recorded.
              </div>
            )}
            {calloutWindows.map((callout, index) => {
              const isSelected = selected.kind === 'callout' && selected.callout.id === callout.id;
              const issuedPct = leftPct(callout.issuedAt);
              const startPct = leftPct(callout.start);
              const widthPercent = widthPct(callout.start, callout.end);
              // Reaction-time gap: from the issue tick to the entry-start (rectangle's left edge).
              // Negative width means the response started before the issued tick (unusual); clamp to 0.
              const reactionPct = Math.max(0, startPct - issuedPct);
              const reactionVisible = reactionPct > 0.1;
              return (
                <React.Fragment key={callout.id}>
                  {/* Tick: when the callout was issued. */}
                  <button
                    type="button"
                    onClick={() => onSelectExecution(callout.id)}
                    aria-label={`Select callout ${index + 1} issued at ${formatClock(callout.issuedAt)}`}
                    title={`Callout ${index + 1} issued at ${formatClock(callout.issuedAt)}: ${callout.label}`}
                    className={`absolute top-1 h-[72px] w-[2px] cursor-pointer rounded transition-colors ${
                      isSelected ? 'bg-amber-300' : 'bg-amber-300/70 hover:bg-amber-300'
                    }`}
                    style={{ left: `${issuedPct}%` }}
                  >
                    <span
                      className="absolute -top-4 left-1/2 -translate-x-1/2 text-[9px] text-fds-text-muted font-normal whitespace-nowrap"
                      aria-hidden="true"
                    >
                      callout {index + 1}
                    </span>
                  </button>
                  {/* Reaction-time gap: dashed connector from tick to rectangle's left edge.
                      Width represents the time from `callout_issued` to the start of the
                      participant's response (the secondary execution's `startedAt`). */}
                  {reactionVisible && (
                    <div
                      className="absolute top-12 h-px border-t border-dashed border-amber-300/40 pointer-events-none"
                      style={{ left: `${issuedPct}%`, width: `${reactionPct}%` }}
                      aria-hidden="true"
                    />
                  )}
                  {/* Response rectangle: from entry-start to commit. Width = response duration.
                      Colour encodes status: blue=responded/open, red=cancelled (user dismiss or
                      validation abort), amber=incomplete (started but task boundary closed),
                      slate=expired (callout window elapsed with no engagement). */}
                  <button
                    type="button"
                    onClick={() => onSelectExecution(callout.id)}
                    aria-pressed={isSelected}
                    aria-label={`Preview response for callout ${index + 1}: ${callout.label}`}
                    className={`absolute top-8 h-8 rounded border px-2 text-[10px] font-bold font-mono whitespace-nowrap transition-colors ${
                      calloutLaneRectClass(callout.status, isSelected)
                    }`}
                    style={{
                      left: `${startPct}%`,
                      width: `${widthPercent}%`,
                    }}
                    title={`${callout.label} [${callout.status}] ${formatClock(callout.start)} - ${formatClock(callout.end)} (issued at ${formatClock(callout.issuedAt)})`}
                  >
                    <span className="block overflow-hidden text-ellipsis">{callout.label}</span>
                  </button>
                </React.Fragment>
              );
            })}
          </div>
        </TimelineRow>
      </div>
    </div>
  );
};

const TimelineRow: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="grid grid-cols-[108px_1fr] gap-4 items-center">
    <div className="text-right text-[11px] text-fds-text-secondary font-bold">
      {label}:
    </div>
    {children}
  </div>
);

const PrimaryMetricsPreview: React.FC<{
  header: ExecutionHeader;
  samples: TrackingSample[];
  calloutWindows: CalloutWindow[];
  warmupS: number;
}> = ({ header, samples, calloutWindows, warmupS }) => {
  const [metric, setMetric] = useState<PreviewMode>('rmse');
  const summary = primaryMetricSummary(samples);
  // McRuer spectral metrics (ADR 0023), derived on read from the window's
  // tracking samples. TrackingSample is structurally a RegulatorFrameSample.
  // Exclude the onset+settle transient so the Goertzel estimate is stationary.
  const spectral = useMemo(
    () => computeRegulatorSpectralMetrics(samples, { warmupS }),
    [samples, warmupS],
  );
  return (
    <section aria-label="Primary control preview" className="grid gap-4 xl:grid-cols-[1fr_260px]">
      <div className="min-w-0">
        <MetricPreviewHeader
          eyebrow="Primary control task"
          title={header.patternId}
          subtitle="Continuous regulator trace across the recorded trial window."
          metric={metric}
          onMetricChange={setMetric}
        />
        <div className="mt-4 h-[460px]">
          {metric === 'stickVsDisturbance' ? (
            <StickDisturbanceChart
              samples={samples}
              calloutWindows={calloutWindows}
              height={420}
            />
          ) : (
            <MetricLineChart
              label={PREVIEW_METRICS[metric].label}
              series={PREVIEW_METRICS[metric].series}
              caption={PREVIEW_METRICS[metric].caption}
              samples={samples}
              calloutWindows={calloutWindows}
              height={420}
            />
          )}
        </div>
      </div>
      <PreviewStats
        stats={[
          ['Samples', String(samples.length)],
          ['Mean RMSE', summary.meanRmse],
          ['Max RMSE', summary.maxRmse],
          ['CCF', formatSpectral(spectral.ccf)],
          ['CCF corrective', formatSpectral(spectral.ccfCorrective)],
          ['DRR', formatSpectral(spectral.drr)],
          ['Spectral window', formatSpectralStatus(spectral)],
          ['Window', `${formatClock(samples[0]?.t ?? 0)} - ${formatClock(samples[samples.length - 1]?.t ?? 0)}`],
        ]}
      />
    </section>
  );
};

const CalloutMetricsPreview: React.FC<{
  callout: CalloutWindow;
  samples: TrackingSample[];
  calloutWindows: CalloutWindow[];
}> = ({ callout, samples, calloutWindows }) => {
  const [metric, setMetric] = useState<PreviewMode>('rmse');
  const start = callout.start;
  const end = callout.end;
  const previewSamples = samples.filter(sample => sample.t >= Math.max(0, callout.issuedAt - 15) && sample.t <= end + 15);
  const chartSamples = previewSamples.length > 0 ? previewSamples : samples;
  const summary = metricWindowSummary(samples, start, end);
  return (
    <section aria-label="Callout metrics preview" className="grid gap-4 xl:grid-cols-[1fr_260px]">
      <div className="min-w-0">
        <MetricPreviewHeader
          eyebrow="Secondary callout"
          title={callout.patternId ?? callout.label}
          subtitle={`Fired ${formatClock(callout.issuedAt)}; window ${formatClock(start)} - ${formatClock(end)}, shown in local context.`}
          metric={metric}
          onMetricChange={setMetric}
        />
        <div className="mt-4 h-[460px]">
          {metric === 'stickVsDisturbance' ? (
            <StickDisturbanceChart
              samples={chartSamples}
              highlightWindow={{ start, end }}
              calloutWindows={calloutWindows}
              height={420}
            />
          ) : (
            <MetricLineChart
              label={PREVIEW_METRICS[metric].label}
              series={PREVIEW_METRICS[metric].series}
              caption={PREVIEW_METRICS[metric].caption}
              samples={chartSamples}
              highlightWindow={{ start, end }}
              calloutWindows={calloutWindows}
              height={420}
            />
          )}
        </div>
      </div>
      <PreviewStats
        stats={[
          ['Pattern', callout.patternId ?? callout.label],
          ['Fired', formatClock(callout.issuedAt)],
          ['Status', callout.status],
          ['Duration', formatMs((end - start) * 1000)],
          ['Pre RMSE', summary.baseline],
          ['Window RMSE', summary.concurrent],
          ['Delta', summary.delta],
          ['Samples', String(previewSamples.length)],
        ]}
      />
    </section>
  );
};

const MetricPreviewHeader: React.FC<{
  eyebrow: string;
  title: string;
  subtitle: string;
  metric: PreviewMode;
  onMetricChange: (metric: PreviewMode) => void;
}> = ({ eyebrow, title, subtitle, metric, onMetricChange }) => (
  <div className="flex flex-wrap items-start justify-between gap-3">
    <div className="min-w-0">
      <div className="text-[10px] font-bold uppercase tracking-wider text-fds-text-muted">{eyebrow}</div>
      <h3 className="mt-1 text-sm font-bold text-fds-text font-mono break-words">{title}</h3>
      <p className="mt-1 text-xs text-fds-text-muted">{subtitle}</p>
    </div>
    <div className="inline-flex rounded-md border border-fds-border-subtle bg-fds-surface-card p-1">
      {PREVIEW_OPTIONS.map(option => (
        <button
          key={option.key}
          type="button"
          onClick={() => onMetricChange(option.key)}
          aria-pressed={metric === option.key}
          className={`px-2.5 py-1 rounded text-[10px] font-bold uppercase tracking-wider transition-colors ${
            metric === option.key
              ? 'bg-fds-accent text-black'
              : 'text-fds-text-muted hover:bg-fds-surface-raised hover:text-fds-text'
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  </div>
);

const PreviewStats: React.FC<{ stats: Array<[string, string]> }> = ({ stats }) => (
  <div className="grid grid-cols-2 xl:grid-cols-1 gap-2 content-start">
    {stats.map(([label, value]) => (
      <div key={label} className="rounded-md border border-fds-border-subtle bg-fds-surface-card px-3 py-2 min-w-0">
        <div className="text-[9px] font-bold uppercase tracking-wider text-fds-text-muted">{label}</div>
        <div className="mt-1 text-sm font-mono text-fds-text break-words">{value}</div>
      </div>
    ))}
  </div>
);

const GAZE_COLS = 24;
const GAZE_ROWS = 14;

// AOI box stroke colours, cycled by index over the captured AOIs (PFD, panel).
const AOI_COLORS = ['#34d399', '#f59e0b', '#a78bfa'];

interface AoiDwellRow {
  key:      string;
  label:    string;
  sub:      string;
  dwell:    number[];
  onScreen: number;
  n:        number;
}

/**
 * Order the captured AOIs for display, gated on gaze source (2026-06-19).
 *
 * Coarse AOIs (PFD, Control panel, Callout banner) are always shown. Fine
 * sub-region AOIs (Attitude/IAS/ALT/HDG under PFD; Target/Value preview/Keypad
 * under Control panel) are only trustworthy on the Tobii path (~0.74°); the
 * webcam path (~4–5°) cannot resolve them, so fine AOIs are dropped for webcam
 * sessions. Partitioning is generic by `level`/`parent` — AOI labels are never
 * hardcoded, since the fine set varies by session/modality.
 *
 * For Tobii, each coarse parent is immediately followed by its own fine
 * children so the hierarchy reads top-down; any orphan fine AOI (no parent, or
 * a parent not present in the coarse set) is appended at the end. Fine children
 * overlap their coarse parent by design — dwell is reported for both, no
 * subtraction.
 */
export function orderAoisForDisplay(
  aois: GazeAoi[] | undefined,
  isTobii: boolean,
): GazeAoi[] {
  const all = aois ?? [];
  const coarse = all.filter(a => (a.level ?? 'coarse') === 'coarse');
  const fine = all.filter(a => a.level === 'fine');
  if (!isTobii) return coarse;
  const grouped = coarse.flatMap(c => [c, ...fine.filter(f => f.parent === c.label)]);
  const orphans = fine.filter(f => !f.parent || !coarse.some(c => c.label === f.parent));
  return grouped.concat(orphans);
}

/**
 * Gaze section — a spatial heatmap of where the participant looked over the
 * session (webcam gaze), in its own section because gaze is 2-D spatial, not a
 * time-series that fits the metrics-timeline cluster. When the session carries
 * captured AOI rectangles (PFD viewport, control panel — measured live from the
 * layout, see PFDHost.measureGazeAois), it also overlays those AOIs on the
 * heatmap and breaks gaze dwell down per callout window: the gaze-flexibility
 * probe (methods §3.3) — how much attention left the PFD to drive the modality.
 */
const GazePreview: React.FC<{
  gaze: GazeSample[];
  aois: GazeAoi[] | undefined;
  summary: SessionSummary | undefined;
  calloutWindows: CalloutWindow[];
}> = ({ gaze, aois, summary, calloutWindows }) => {
  // Session-level gaze coverage (read-time, flag-only): the fraction of the
  // session during which gaze was actually being delivered. Computed against the
  // session's recorded duration, falling back to the last sample time when the
  // summary has no duration. Null when no gaze was recorded.
  const coverage = useMemo(() => {
    if (gaze.length === 0) return null;
    const maxT = gaze.reduce((m, s) => Math.max(m, s.t), 0);
    const durationS = summary?.durationS && summary.durationS > 0 ? summary.durationS : maxT;
    return gazeCoverage(gaze, { start: 0, end: durationS });
  }, [gaze, summary?.durationS]);
  const lowCoverage =
    summary?.gazeLostDuringSession === true || (coverage !== null && coverage < 0.8);

  // Fine sub-region AOIs are only trustworthy on the Tobii path (~0.74°); the
  // webcam path (~4–5°) cannot resolve them (methods §3.3). Show fine only for
  // Tobii; webcam shows coarse with a note. Partition is generic by level.
  const isTobii = summary?.gazeSource === 'tobii';
  const fine = (aois ?? []).filter(a => a.level === 'fine');
  const ordered = useMemo(() => orderAoisForDisplay(aois, isTobii), [aois, isTobii]);

  const view = useMemo(() => {
    if (gaze.length === 0) return null;
    const frame  = frameFromSamples(gaze);
    const maxT   = gaze.reduce((m, s) => Math.max(m, s.t), 0);
    const window = { start: 0, end: maxT };
    const aoiRects: LabelledRect[] = ordered.map(a => scaleAoiToFrame(a, frame));
    const dwellWindow = (w: { start: number; end: number }): { dwell: number[]; onScreen: number; n: number } =>
      aoiDwellForWindow(gaze, w, aoiRects, frame);
    const rows: AoiDwellRow[] = aoiRects.length === 0 ? [] : [
      { key: 'session', label: 'Whole session', sub: `${formatClock(0)} – ${formatClock(maxT)}`, ...dwellWindow(window) },
      ...calloutWindows.map((c, i) => ({
        key:   c.id,
        label: c.label || `Callout ${i + 1}`,
        sub:   `${formatClock(c.start)} – ${formatClock(c.end)} · ${c.status}`,
        ...dwellWindow({ start: c.start, end: c.end }),
      })),
    ];
    return {
      frame,
      maxT,
      heat:     gazeHeatmap(gaze, window, frame, GAZE_COLS, GAZE_ROWS),
      onScreen: onScreenFraction(gaze, window, { width: frame.width, height: frame.height }),
      mean:     meanGazePosition(gaze, window),
      aois:     ordered,
      aoiRects,
      rows,
    };
  }, [gaze, ordered, calloutWindows]);

  return (
    <div className="border border-fds-border rounded-xl bg-fds-surface-card p-5 space-y-4">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-xs font-bold text-fds-text-muted uppercase tracking-wider">Gaze</h2>
          {coverage !== null && (
            <span className="text-[11px] font-mono text-fds-text-muted">
              Gaze coverage: {formatPercent(coverage)}
            </span>
          )}
          {view && lowCoverage && (
            <span
              className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider border border-amber-400/60 bg-amber-500/20 text-amber-100"
              title="Gaze is opt-in and never voids a trial; low coverage just means the gaze measures below are sparsely sampled."
            >
              low gaze coverage — interpret gaze measures with caution
            </span>
          )}
        </div>
        <p className="text-xs text-fds-text-muted mt-1">
          Where the participant looked across the session (webcam gaze, screen frame). Areas of
          interest (PFD vs control panel) are measured live from the run's layout; dwell is broken
          down per callout below.
        </p>
      </div>
      {!view ? (
        <p className="text-xs text-fds-text-muted italic">
          No gaze recorded for this session — gaze is opt-in; calibrate on <span className="font-mono">/gaze-check</span> before the run to capture it.
        </p>
      ) : (
        <>
          <div className="grid gap-4 xl:grid-cols-[1fr_220px]">
            <div
              className="relative w-full rounded-lg border border-fds-border-subtle bg-black/50 overflow-hidden"
              style={{ aspectRatio: `${view.frame.width} / ${view.frame.height}` }}
            >
              <svg viewBox={`0 0 ${GAZE_COLS} ${GAZE_ROWS}`} preserveAspectRatio="none" className="absolute inset-0 w-full h-full" role="img" aria-label="Gaze heatmap over the screen frame">
                {view.heat.cells.map((c, i) => {
                  if (c === 0) return null;
                  const a = view.heat.max > 0 ? c / view.heat.max : 0;
                  return (
                    <rect key={i} x={i % GAZE_COLS} y={Math.floor(i / GAZE_COLS)} width={1.02} height={1.02}
                          fill="#06b6d4" opacity={0.12 + 0.88 * a} />
                  );
                })}
              </svg>
              {/* AOI boxes, positioned by viewport fraction (same frame as the heatmap). */}
              {view.aois.map((a, i) => (
                <div
                  key={a.label}
                  className="absolute pointer-events-none rounded-sm border-2 border-dashed"
                  style={{
                    left:   `${a.x * 100}%`,
                    top:    `${a.y * 100}%`,
                    width:  `${a.w * 100}%`,
                    height: `${a.h * 100}%`,
                    borderColor: AOI_COLORS[i % AOI_COLORS.length],
                  }}
                  aria-hidden="true"
                >
                  <span
                    className="absolute top-0 left-0 px-1 py-0.5 text-[9px] font-mono font-bold leading-none text-black"
                    style={{ backgroundColor: AOI_COLORS[i % AOI_COLORS.length] }}
                  >
                    {a.label}
                  </span>
                </div>
              ))}
              {view.mean && (
                <div
                  className="absolute w-3 h-3 rounded-full bg-fds-accent ring-2 ring-white pointer-events-none -translate-x-1/2 -translate-y-1/2"
                  style={{ left: `${(view.mean.x / view.frame.width) * 100}%`, top: `${(view.mean.y / view.frame.height) * 100}%` }}
                  aria-hidden="true"
                />
              )}
            </div>
            <PreviewStats
              stats={[
                ['Gaze samples', String(gaze.length)],
                ['On-screen', formatPercent(view.onScreen)],
                ['Binned (on-screen)', String(view.heat.n)],
                ['Capture frame', `${view.frame.width}×${view.frame.height}`],
                ['Mean gaze', view.mean ? `${Math.round(view.mean.x)}, ${Math.round(view.mean.y)}` : 'n/a'],
              ]}
            />
          </div>
          {view.aoiRects.length === 0 ? (
            <p className="text-xs text-fds-text-muted italic">
              No area-of-interest layout was captured for this session, so per-callout dwell can't be
              computed. Sessions recorded after the AOI-capture update carry the PFD/control-panel
              rectangles needed for this breakdown.
            </p>
          ) : (
            <>
              <AoiDwellTable aois={view.aois} rows={view.rows} />
              {!isTobii && fine.length > 0 && (
                <p className="text-xs text-fds-text-muted italic">
                  Fine sub-region AOIs require the Tobii tracker; this webcam session shows coarse
                  PFD / Control panel / Callout-banner dwell only.
                </p>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
};

/**
 * Per-callout AOI dwell breakdown: a row per window (whole session, then each
 * callout) with the dwell fraction on each captured AOI and the on-screen
 * data-quality fraction. Dwell fractions are within-window shares; the remainder
 * (1 − Σ dwell) is gaze in the letter-box margins between AOIs.
 */
const AoiDwellTable: React.FC<{ aois: GazeAoi[]; rows: AoiDwellRow[] }> = ({ aois, rows }) => (
  <div className="overflow-x-auto">
    <table className="w-full text-xs border-collapse">
      <thead>
        <tr className="text-fds-text-muted">
          <th className="text-left font-bold uppercase tracking-wider py-1.5 pr-3">Window</th>
          {aois.map((a, i) => (
            <th key={a.label} className="text-right font-bold uppercase tracking-wider py-1.5 px-2 whitespace-nowrap">
              <span className="inline-block w-2 h-2 rounded-sm mr-1 align-middle" style={{ backgroundColor: AOI_COLORS[i % AOI_COLORS.length] }} />
              {a.label}
              {/* Fine sub-region AOIs read as nested under their coarse parent. */}
              {a.level === 'fine' && <span className="ml-1 normal-case font-normal text-fds-text-muted">(fine)</span>}
            </th>
          ))}
          <th className="text-right font-bold uppercase tracking-wider py-1.5 pl-2">On-screen</th>
          <th className="text-right font-bold uppercase tracking-wider py-1.5 pl-2">Samples</th>
        </tr>
      </thead>
      <tbody className="font-mono">
        {rows.map((row, idx) => (
          <tr key={row.key} className={`border-t border-fds-border-subtle ${idx === 0 ? 'bg-fds-surface/40' : ''}`}>
            <td className="py-1.5 pr-3 align-top">
              <div className="font-sans font-bold text-fds-text-secondary truncate max-w-[220px]">{row.label}</div>
              <div className="text-[10px] text-fds-text-muted">{row.sub}</div>
            </td>
            {row.dwell.map((d, i) => (
              <td key={i} className="text-right py-1.5 px-2 text-fds-text">{formatPercent(d)}</td>
            ))}
            <td className="text-right py-1.5 pl-2 text-fds-text-muted">{formatPercent(row.onScreen)}</td>
            <td className="text-right py-1.5 pl-2 text-fds-text-muted">{row.n}</td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

const SessionIdentityPills: React.FC<{ session: SessionRow | undefined }> = ({ session }) => {
  if (!session) return null;
  const modality   = sessionModality(session.params);
  const load       = session.params.disturbancePreset;
  const scenarioId = session.params.scenarioId;
  const pillBase   = 'inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider border';
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {scenarioId && (
        <span
          className={`${pillBase} border-fds-border-subtle bg-fds-surface-base text-fds-text-secondary`}
          title={scenarioId}
        >
          {scenarioId}
        </span>
      )}
      {modality && (
        <span className={`${pillBase} border-fds-accent-tint-border bg-fds-accent-tint text-fds-accent`}>
          {modality}
        </span>
      )}
      {load && (
        <span className={`${pillBase} border-fds-staged-tint-border bg-fds-staged-tint text-fds-staged`}>
          {load} load
        </span>
      )}
    </div>
  );
};

const EmptySession: React.FC<{ sessionId: string }> = ({ sessionId }) => (
  <div className="text-center py-12">
    <ClipboardList className="w-12 h-12 text-fds-text-dim mx-auto mb-4" />
    <h2 className="text-base font-bold text-fds-text-secondary mb-2">No session rows found</h2>
    <p className="text-sm text-fds-text-muted font-mono">{sessionId}</p>
  </div>
);

function syntheticPrimaryHeader(start: number, end: number): ExecutionHeader {
  return {
    executionId: 'primary-preview',
    patternId: 'physical.joystick.regulator',
    sessionId: 'primary-preview',
    startedAt: start,
    endedAt: end,
    durationMs: Math.max(0, (end - start) * 1000),
    terminalKind: 'execution_commit',
    payload: {},
    abortReason: null,
  };
}

/** Format a McRuer spectral metric (CCF / DRR), which is null when the window is too short or the frame rate too jittery. */
function formatSpectral(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return 'n/a';
  return value.toFixed(3);
}

/**
 * Human-readable status for the spectral window — so a `n/a` CCF/DRR explains
 * itself (too few steady-state frames, unstable frame rate, or no detectable
 * disturbance) rather than being a silent dash. When ok, shows frames @ rate.
 */
function formatSpectralStatus(m: RegulatorSpectralMetrics): string {
  switch (m.reason) {
    case 'insufficient_frames':
      return `n/a · too few steady frames (${m.framesUsed})`;
    case 'frame_rate_unstable':
      return `n/a · unstable rate (jitter ${(m.dtJitterCoV * 100).toFixed(0)}%)`;
    case 'no_disturbance':
      return 'n/a · no disturbance detected';
    default:
      return `${m.framesUsed} frames @ ${m.sampleRateHz.toFixed(1)} Hz`;
  }
}

function primaryMetricSummary(samples: TrackingSample[]): { meanRmse: string; maxRmse: string; meanEcs: string } {
  const rmseValues = samples.map(sample => sample.rmse);
  const ecsValues = samples.map(sample => sample.ecs);
  return {
    meanRmse: formatRmse(meanFinite(rmseValues)),
    maxRmse: formatRmse(maxFinite(rmseValues)),
    meanEcs: formatCompactNumber(meanFinite(ecsValues)),
  };
}

function executionEnd(header: ExecutionHeader, fallback?: number): number {
  if (typeof header.endedAt === 'number' && Number.isFinite(header.endedAt)) return header.endedAt;
  if (typeof header.durationMs === 'number' && Number.isFinite(header.durationMs)) {
    return header.startedAt + header.durationMs / 1000;
  }
  return fallback ?? header.startedAt;
}

function sortHeaders(headers: ExecutionHeader[]): ExecutionHeader[] {
  return headers.slice().sort((a, b) => a.startedAt - b.startedAt);
}

/**
 * End of the session timeline (seconds): the session's recorded duration when
 * present, else the furthest execution/tracking-sample end. Shared by the
 * metrics-timeline workbench and the gaze section so their callout windows are
 * built against an identical end and never drift.
 */
function timelineEndFor(
  session: SessionRow | undefined,
  trackingSamples: TrackingSample[],
  headers: ExecutionHeader[],
): number {
  const sessionDurationS = typeof session?.summary?.durationS === 'number' && Number.isFinite(session.summary.durationS)
    ? session.summary.durationS
    : null;
  const rawSampleEnd = Math.max(0, ...trackingSamples.map(sample => sample.t).filter(Number.isFinite));
  const rawExecutionEnd = Math.max(0, ...sortHeaders(headers).map(header => executionEnd(header)));
  return Math.max(1, sessionDurationS ?? rawExecutionEnd, sessionDurationS ?? rawSampleEnd);
}

/** Build the session's callout windows (shared by the timeline and gaze AOI dwell). */
function calloutWindowsFor(
  session: SessionRow | undefined,
  trackingSamples: TrackingSample[],
  headers: ExecutionHeader[],
  taskIntervals: TaskIntervalEvent[],
): CalloutWindow[] {
  const secondaries = sortHeaders(headers).filter(header => patternKindFor(header.patternId) !== 'continuous');
  return buildCalloutWindows(taskIntervals, secondaries, timelineEndFor(session, trackingSamples, headers));
}

/**
 * Tailwind classes for the secondary-lane response rectangle.
 * The colour encodes outcome at a glance: blue=responded/open,
 * red=cancelled (user dismiss or interpreter abort), amber=incomplete
 * (started but task boundary closed before commit), slate=expired
 * (callout window elapsed with no participant engagement).
 */
function calloutLaneRectClass(status: CalloutWindow['status'], isSelected: boolean): string {
  if (status === 'cancelled') {
    return isSelected
      ? 'border-red-200 bg-red-500/35 text-red-50 shadow-[0_0_0_1px_rgba(252,165,165,0.35)]'
      : 'border-red-400/60 bg-red-500/20 text-red-100 hover:bg-red-500/30';
  }
  if (status === 'incomplete') {
    return isSelected
      ? 'border-amber-200 bg-amber-500/35 text-amber-50 shadow-[0_0_0_1px_rgba(253,230,138,0.35)]'
      : 'border-amber-400/60 bg-amber-500/20 text-amber-100 hover:bg-amber-500/30';
  }
  if (status === 'expired') {
    return isSelected
      ? 'border-slate-200 bg-slate-500/40 text-slate-50 shadow-[0_0_0_1px_rgba(203,213,225,0.35)]'
      : 'border-slate-400/60 bg-slate-500/25 text-slate-100 hover:bg-slate-500/35';
  }
  return isSelected
    ? 'border-blue-200 bg-blue-500/35 text-blue-50 shadow-[0_0_0_1px_rgba(147,197,253,0.35)]'
    : 'border-blue-400/60 bg-blue-500/20 text-blue-100 hover:bg-blue-500/30';
}

function buildCalloutWindows(
  taskIntervals: TaskIntervalEvent[],
  secondaryHeaders: ExecutionHeader[],
  timelineEnd: number,
): CalloutWindow[] {
  const intervals = taskIntervals
    .filter(event => Number.isFinite(event.t))
    .slice()
    .sort((a, b) => a.t - b.t);
  const issued = intervals.filter(event => event.eventType === 'callout_issued');
  const usedExecutions = new Set<string>();

  const windows = issued.map((issue, index) => {
    const terminal = intervals.find(event =>
      event.t >= issue.t &&
      event.calloutId === issue.calloutId &&
      (event.eventType === 'callout_response' || event.eventType === 'callout_expired')
    );
    const matched = matchCalloutExecution(issue, terminal, secondaryHeaders, usedExecutions, timelineEnd);
    if (matched) usedExecutions.add(matched.executionId);
    const matchedTerminalKind = matched?.terminalKind ?? null;
    const terminalT = terminal?.t;
    const start = clamp(matched?.startedAt ?? issue.t, 0, timelineEnd);
    // When the participant closed an entry mid-flow (dismiss/abort) or the
    // task boundary closed an open one (incomplete), use the execution's
    // own end time — otherwise a later callout_expired event would falsely
    // extend the rectangle past the actual cancellation. For commit we
    // still prefer the callout_response time (legacy-safe against reused
    // executionIds whose merged header over-ran to trial end). Open
    // executions fall back to the callout terminal as before.
    const matchedClosedNonCommit = matched && (
      matchedTerminalKind === 'execution_dismiss'
        || matchedTerminalKind === 'execution_abort'
        || matchedTerminalKind === 'execution_incomplete'
    );
    const naturalEnd = matchedClosedNonCommit
      ? executionEnd(matched, timelineEnd)
      : terminalT
        ?? (matched ? executionEnd(matched, timelineEnd) : Math.min(timelineEnd, issue.t + 0.25));
    const end = Math.max(start + 0.1, clamp(naturalEnd, start, timelineEnd));
    return {
      id: issue.calloutId ? `callout:${issue.calloutId}` : `callout:${index}`,
      issuedAt: clamp(issue.t, 0, timelineEnd),
      start,
      end,
      // Always show the issued callout's value text ("SET ALT: 15000") as the
       // lane label, even when matched. The matched pattern ID lives on the
       // CalloutWindow via `patternId` and is surfaced in the side stats panel
       // and the metric-window preview header. Replacing the value with the
       // pattern ID hides the analytically meaningful "what was requested?"
       // and produces inconsistent label styles in the lane (one rectangle
       // tagged with a pattern ID, two with value text).
      label: formatCalloutLabel(issue, index),
      patternId: matched?.patternId ?? null,
      executionId: matched?.executionId ?? null,
      // Execution terminal kind WINS over callout terminal type when the
      // participant explicitly closed the entry (dismiss/abort/commit).
      // Otherwise fall back to the callout's eventType (response/expired).
      status: matchedTerminalKind === 'execution_commit'
        ? 'responded' as const
        : matchedTerminalKind === 'execution_incomplete'
          ? 'incomplete' as const
          : (matchedTerminalKind === 'execution_dismiss' || matchedTerminalKind === 'execution_abort')
            ? 'cancelled' as const
            : terminal?.eventType === 'callout_response'
              ? 'responded' as const
              : terminal?.eventType === 'callout_expired'
                ? 'expired' as const
                : 'open' as const,
      value: issue.value,
    };
  });

  if (windows.length > 0) {
    const unmatched = secondaryHeaders
      .filter(header => !usedExecutions.has(header.executionId))
      .map((header, index) => {
        const start = clamp(header.startedAt, 0, timelineEnd);
        const end = Math.max(start + 0.1, clamp(executionEnd(header, timelineEnd), start, timelineEnd));
        return {
          id: `execution:${header.executionId}`,
          issuedAt: start,
          start,
          end,
          label: header.patternId || `callout ${windows.length + index + 1}`,
          patternId: header.patternId,
          executionId: header.executionId,
          // Each terminal kind gets its own status: commit→responded,
          // incomplete→incomplete (task boundary closed an open entry),
          // dismiss/abort→cancelled (participant or interpreter explicitly
          // closed mid-flow), everything else→expired (no terminal).
          status: header.terminalKind === 'execution_commit'
            ? 'responded' as const
            : header.terminalKind === 'execution_incomplete'
              ? 'incomplete' as const
              : (header.terminalKind === 'execution_dismiss' || header.terminalKind === 'execution_abort')
                ? 'cancelled' as const
                : 'expired' as const,
        };
      });
    return [...windows, ...unmatched].sort((a, b) => a.issuedAt - b.issuedAt);
  }

  return secondaryHeaders.map((header, index) => {
    const start = clamp(header.startedAt, 0, timelineEnd);
    const end = Math.max(start + 0.1, clamp(executionEnd(header, timelineEnd), start, timelineEnd));
    return {
      id: `execution:${header.executionId}`,
      issuedAt: start,
      start,
      end,
      label: header.patternId || `callout ${index + 1}`,
      patternId: header.patternId,
      executionId: header.executionId,
      status: header.terminalKind === 'execution_commit'
        ? 'responded' as const
        : header.terminalKind === 'execution_incomplete'
          ? 'incomplete' as const
          : (header.terminalKind === 'execution_dismiss' || header.terminalKind === 'execution_abort')
            ? 'cancelled' as const
            : 'expired' as const,
    };
  });
}

function matchCalloutExecution(
  issue: TaskIntervalEvent,
  terminal: TaskIntervalEvent | undefined,
  secondaryHeaders: ExecutionHeader[],
  usedExecutions: Set<string>,
  timelineEnd: number,
): ExecutionHeader | null {
  const terminalT = terminal?.t ?? timelineEnd;
  const candidates = secondaryHeaders.filter(header => (
    !usedExecutions.has(header.executionId) &&
    header.startedAt >= issue.t - 0.25 &&
    header.startedAt <= terminalT + 0.75
  ));
  if (candidates.length === 0) return null;
  return candidates
    .slice()
    .sort((a, b) => {
      if (!terminal) {
        return Math.abs(a.startedAt - issue.t) - Math.abs(b.startedAt - issue.t);
      }
      const aEndDistance = Math.abs(executionEnd(a, timelineEnd) - terminalT);
      const bEndDistance = Math.abs(executionEnd(b, timelineEnd) - terminalT);
      if (aEndDistance !== bEndDistance) return aEndDistance - bEndDistance;
      return Math.abs(a.startedAt - issue.t) - Math.abs(b.startedAt - issue.t);
    })[0];
}

function formatCalloutLabel(issue: TaskIntervalEvent, index: number): string {
  if (issue.value?.trim()) {
    return issue.value.trim().replace(/\s+/g, ' ').slice(0, 28);
  }
  return `callout ${index + 1}`;
}

function buildTimelineTicks(start: number, end: number): number[] {
  const range = Math.max(1, end - start);
  return Array.from({ length: 5 }, (_, index) => start + (range * index) / 4);
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

// Thin wrapper that converts the shared rmseOverWindow's null sentinel to NaN,
// preserving the exact numeric type and rendering behaviour at call sites here.
function windowErrorRmse(samples: TrackingSample[], t0: number, t1: number): number {
  return rmseOverWindow(samples, t0, t1) ?? NaN;
}

function metricWindowSummary(samples: TrackingSample[], start: number, end: number): { baseline: string; concurrent: string; delta: string } {
  const baselineRmse   = windowErrorRmse(samples, start - 12, start);  // pre-callout window
  const concurrentRmse = windowErrorRmse(samples, start, end);
  const delta = Number.isFinite(baselineRmse) && Number.isFinite(concurrentRmse)
    ? concurrentRmse - baselineRmse
    : NaN;
  return {
    baseline: formatRmse(baselineRmse),
    concurrent: formatRmse(concurrentRmse),
    delta: formatSignedRmse(delta),
  };
}

function meanFinite(values: number[]): number {
  const finite = values.filter(Number.isFinite);
  if (finite.length === 0) return NaN;
  return finite.reduce((sum, value) => sum + value, 0) / finite.length;
}

function maxFinite(values: number[]): number {
  const finite = values.filter(Number.isFinite);
  if (finite.length === 0) return NaN;
  return Math.max(...finite);
}

function formatRmse(value: number): string {
  if (!Number.isFinite(value)) return 'n/a';
  return `${value.toFixed(2)} deg`;
}

function formatSignedRmse(value: number): string {
  if (!Number.isFinite(value)) return 'n/a';
  const sign = value >= 0 ? '+' : '';
  return `${sign}${value.toFixed(2)} deg`;
}


function formatClock(t: number): string {
  if (!Number.isFinite(t)) return '—';
  return `${t.toFixed(2)} s`;
}

function formatTick(t: number): string {
  if (!Number.isFinite(t)) return 'n/a';
  return `${Math.round(t)}s`;
}

function formatMs(value: number): string {
  if (!Number.isFinite(value)) return '—';
  if (value < 1000) return `${Math.round(value)} ms`;
  return `${(value / 1000).toFixed(2)} s`;
}

function formatCompactNumber(value: number): string {
  if (!Number.isFinite(value)) return 'n/a';
  if (Math.abs(value) >= 100) return value.toFixed(0);
  if (Math.abs(value) >= 10) return value.toFixed(1);
  return value.toFixed(2);
}

function humanizeAssessmentKey(key: string): string {
  return key
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/^q(\d+)$/i, 'Q$1')
    .replace(/^./, char => char.toUpperCase());
}

function downsampleSeries<T>(items: T[], maxPoints: number): T[] {
  if (items.length <= maxPoints) return items;
  if (maxPoints <= 1) return [items[0]];
  const last = items.length - 1;
  return Array.from({ length: maxPoints }, (_, index) => {
    const sourceIndex = Math.round((index * last) / (maxPoints - 1));
    return items[sourceIndex];
  });
}

