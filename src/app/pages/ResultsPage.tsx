/**
 * /results — researcher-facing view over `pattern_log_entries`.
 *
 * Participant/session context appears first, then per-pattern table
 * drilldowns (starts / commits / dismisses / aborts / commit-rate /
 * p50-p99). Click a row to expand into a detail panel with a
 * commit-latency histogram and per-reason abort breakdown.
 *
 * Participant and session pickers scope the view before those drilldowns.
 *
 * The page reads from the DB adapter on mount and on session-picker change.
 * Refresh button forces a re-read.
 *
 * Renamed 2026-05-21 from `MetricsPage` per Sprint 009 — the file the
 * researcher opens is "results." Internal computation helpers
 * (`utils/metrics.ts`, `utils/metricsExport.ts`) keep the literature-
 * aligned name "metrics" since they're math, not UI.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { RefreshCw, BarChart3, Download, ChevronDown, ChevronRight } from 'lucide-react';
import * as S from '../styles';
import { DB, type PatternLogEntryRow, type SessionRow, type TrackingSample } from '../utils/db';
import { sessionModality } from '../utils/sessionModality';
import type { AssessmentResult } from '../assessments/types';
import {
  groupByExecution, summariseByPattern, percentile, histogram,
  distinctSessionIds, joinPrimaryWithSecondaries,
  type PatternSummary, type HistogramBin, type ExecutionHeader,
  type ContinuousAggregates,
} from '../utils/metrics';
import { annotateLinks } from '../utils/flidisPredictor';
import {
  toCsv, toJson, toTimelineCsv, toCohortCsv,
  exportFilename, timelineExportFilename, cohortExportFilename,
  type ExportFormat, type CohortSpectralMetrics,
} from '../utils/metricsExport';
import { computeRegulatorSpectralMetrics, steadyStateWarmupS } from '../sim/regulatorSpectralMetrics';
import { participantKey, participantLabel, UNASSIGNED_PARTICIPANT } from '../utils/participant';
import type { TrackingPhase } from '../sim/primaryControl';
import { triggerDownload } from '../utils/fileDownload';
import { formatRate, formatDuration } from '../utils/formatters';

const ALL_SESSIONS = '__all__';
const ALL_PARTICIPANTS = '__all_participants__';
const SESSION_FILTER_STORAGE_KEY = 'flidis.results.sessionFilter';

export const ResultsPage: React.FC = () => {
  const navigate = useNavigate();
  const cohortExportInFlightRef = useRef(false);
  const [rows, setRows]                 = useState<PatternLogEntryRow[]>([]);
  const [sessions, setSessions]         = useState<SessionRow[]>([]);
  const [assessmentsBySession, setAssessmentsBySession] = useState<Map<string, AssessmentResult[]>>(new Map());
  const [assessmentsLoading, setAssessmentsLoading]     = useState(false);
  const [assessmentsFailedCount, setAssessmentsFailedCount] = useState(0);
  const [cohortExporting, setCohortExporting]           = useState(false);
  const [exportWarning, setExportWarning]               = useState<string | null>(null);
  const [sessionFilter, setSessionFilter] = useState<string>(() => storedSessionFilter());
  const [participantFilter, setParticipantFilter] = useState<string>(ALL_PARTICIPANTS);
  const [loading, setLoading]           = useState(true);
  const [error, setError]               = useState<string | null>(null);
  const [refreshKey, setRefreshKey]     = useState(0);
  /**
   * Per ADR 0011: default to `outcome === 'completed'` only. Toggling on
   * includes abandoned / orphaned sessions + sessions in the log whose
   * session row is missing entirely (pre-ADR-0011 data).
   */
  const [includeIncomplete, setIncludeIncomplete] = useState(false);
  // ── Data load ──────────────────────────────────────────────────────
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    Promise.all([
      DB.queryLogEntries(sessionFilter === ALL_SESSIONS ? {} : { sessionId: sessionFilter }),
      DB.listSessions(),
    ])
      .then(([entries, sessionRows]) => {
        if (cancelled) return;
        setRows(entries);
        setSessions(sessionRows);
        setLoading(false);

        // Assessments load in the background, and the Cohort CSV button stays
        // disabled until they settle so an early click cannot export blank
        // assessment cells that look like "not completed".
        setAssessmentsLoading(true);
        setAssessmentsFailedCount(0);
        let failedCount = 0;
        void Promise.all(
          sessionRows.map(async (s): Promise<[string, AssessmentResult[]]> => {
            try {
              return [s.id, await DB.getAssessmentResults(s.id, { strict: true })];
            } catch {
              failedCount += 1;
              return [s.id, []];
            }
          }),
        ).then(assessmentsEntries => {
          if (cancelled) return;
          setAssessmentsBySession(new Map(assessmentsEntries));
          setAssessmentsFailedCount(failedCount);
          setAssessmentsLoading(false);
        });
      })
      .catch(err => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
        setLoading(false);
      });
    return () => { cancelled = true; };
  }, [sessionFilter, refreshKey]);

  useEffect(() => {
    if (typeof sessionStorage === 'undefined') return;
    try {
      sessionStorage.setItem(SESSION_FILTER_STORAGE_KEY, sessionFilter);
    } catch {
      // Private browsing / locked-down storage should not block the results view.
    }
  }, [sessionFilter]);

  const participantFilteredSessions = useMemo(
    () => participantFilter === ALL_PARTICIPANTS
      ? sessions
      : sessions.filter(s => participantKey(s) === participantFilter),
    [sessions, participantFilter],
  );
  // ── Derived ────────────────────────────────────────────────────────
  //
  // Outcome filter: when `includeIncomplete` is false, drop log rows
  // whose session's `summary.outcome !== 'completed'`. Sessions whose
  // row is missing from the store (pre-ADR-0011 data; orphaned by
  // construction) are filtered too. The picker still shows everything so
  // researchers can navigate to a specific incomplete session if needed.
  const filteredRows = useMemo(() => {
    const participantSessionIds = new Set(
      participantFilteredSessions.map(s => s.id),
    );
    const scopedRows = rows.filter(row => {
      if (sessionFilter !== ALL_SESSIONS && row.sessionId !== sessionFilter) return false;
      if (participantFilter !== ALL_PARTICIPANTS && !participantSessionIds.has(row.sessionId)) return false;
      return true;
    });
    if (includeIncomplete) return scopedRows;
    const completedIds = new Set(
      sessions
        .filter(s => s.summary?.outcome === 'completed')
        .map(s => s.id),
    );
    return scopedRows.filter(r => completedIds.has(r.sessionId));
  }, [rows, sessions, participantFilteredSessions, participantFilter, sessionFilter, includeIncomplete]);

  const headers        = useMemo(() => groupByExecution(filteredRows),               [filteredRows]);
  const summaries      = useMemo(() => summariseByPattern(headers),                  [headers]);
  const links          = useMemo(() => joinPrimaryWithSecondaries(headers),          [headers]);
  const annotatedLinks = useMemo(() => annotateLinks(links),                         [links]);

  const participantOptions = useMemo(
    () => summariseParticipants(sessions, rows),
    [sessions, rows],
  );


  const sessionExecutionCounts = useMemo(
    () => countExecutionsBySession(rows),
    [rows],
  );

  // ── Export ────────────────────────────────────────────────────────
  const handleExport = (format: ExportFormat): void => {
    const filterLabel = sessionFilter === ALL_SESSIONS ? 'all' : sessionFilter;
    const input = {
      filter:         filterLabel,
      headers,
      annotatedLinks,
      summaries,
    };
    const body     = format === 'csv' ? toCsv(input) : toJson(input);
    const mimeType = format === 'csv' ? 'text/csv'  : 'application/json';
    const filename = exportFilename(filterLabel, format);
    triggerDownload(body, filename, mimeType);
  };

  const handleTimelineExport = (): void => {
    const filterLabel = sessionFilter === ALL_SESSIONS ? 'all' : sessionFilter;
    triggerDownload(
      toTimelineCsv(headers),
      timelineExportFilename(filterLabel),
      'text/csv',
    );
  };

  const handleCohortExport = async (): Promise<void> => {
    // Guard against a double-click launching two concurrent sample-loading
    // passes while the first is still in flight.
    if (cohortExportInFlightRef.current || assessmentsLoading) return;
    cohortExportInFlightRef.current = true;
    setCohortExporting(true);
    setExportWarning(null);
    try {
    const filterLabel = sessionFilter === ALL_SESSIONS ? 'all' : sessionFilter;
    // Group execution headers by session for per-session execution counts.
    const executionsBySession = new Map<string, ExecutionHeader[]>();
    for (const h of headers) {
      const bucket = executionsBySession.get(h.sessionId);
      if (bucket) bucket.push(h);
      else executionsBySession.set(h.sessionId, [h]);
    }
    // Compute the McRuer spectral metrics (CCF / DRR) per session by loading
    // that session's tracking samples and running the derive-on-read analysis
    // (ADR 0023). Per-session fetch is acceptable for an explicit export action.
    const spectralBySession = new Map<string, CohortSpectralMetrics>();
    let spectralFailedCount = 0;
    await Promise.all(displaySessions.map(async session => {
      try {
        // Databook §8 / ADR 0029: any tracking loss excludes the session from
        // spectral metrics (CCF/DRR need contiguous windows) — skip the
        // computation; cohortRow also blanks defensively at the export boundary.
        if ((session.summary?.trackingLoss?.droppedFrames ?? 0) > 0) return;
        const samples = await DB.getTrackingSamples(session.id, { strict: true });
        if (samples.length === 0) return;
        const m = computeRegulatorSpectralMetrics(samples, {
          warmupS: steadyStateWarmupS(session.summary?.disturbanceOnsetT),
        });
        spectralBySession.set(session.id, { ccf: m.ccf, ccfCorrective: m.ccfCorrective, drr: m.drr });
      } catch {
        spectralFailedCount += 1;
      }
    }));
    const warnings: string[] = [];
    if (assessmentsFailedCount > 0) {
      warnings.push(`${assessmentsFailedCount} session(s) failed to load assessments`);
    }
    if (spectralFailedCount > 0) {
      warnings.push(`${spectralFailedCount} session(s) failed to load tracking samples for CCF/DRR`);
    }
    if (warnings.length > 0) {
      setExportWarning(`Partial cohort export: ${warnings.join('; ')}. Affected cells were exported blank.`);
    }
    triggerDownload(
      toCohortCsv({
        sessions: displaySessions,
        assessmentsBySession,
        executionsBySession,
        spectralBySession,
      }),
      cohortExportFilename(filterLabel),
      'text/csv',
    );
    } finally {
      cohortExportInFlightRef.current = false;
      setCohortExporting(false);
    }
  };

  // Pull any "extra" session IDs that exist in the log entries but not in
  // the sessions store (orphans / partial state) so the picker still shows them.
  const sessionPickerOptions = useMemo(() => {
    const knownIds = new Set(sessions.map(s => s.id));
    const idsInLog = distinctSessionIds(rows);
    const orphanIds = idsInLog.filter(id => !knownIds.has(id));
    return {
      sessions: participantFilteredSessions,
      orphanIds: participantFilter === ALL_PARTICIPANTS ? orphanIds : [],
    };
  }, [sessions, participantFilteredSessions, participantFilter, rows]);

  const sessionStats = useMemo(
    () => {
      const scopedSessions = sessionFilter === ALL_SESSIONS
        ? participantFilteredSessions
        : participantFilteredSessions.filter(s => s.id === sessionFilter);
      const orphanCount = participantFilter === ALL_PARTICIPANTS && sessionFilter === ALL_SESSIONS
        ? sessionPickerOptions.orphanIds.length
        : 0;
      return summariseSessions(scopedSessions, orphanCount, filteredRows);
    },
    [participantFilteredSessions, participantFilter, sessionFilter, sessionPickerOptions.orphanIds.length, filteredRows],
  );

  const displaySessions = useMemo(() => {
    const scopedSessions = sessionFilter === ALL_SESSIONS
      ? participantFilteredSessions
      : participantFilteredSessions.filter(s => s.id === sessionFilter);
    return includeIncomplete
      ? scopedSessions
      : scopedSessions.filter(s => s.summary?.outcome === 'completed');
  }, [participantFilteredSessions, sessionFilter, includeIncomplete]);
  const participantSummaries = useMemo(
    () => summariseParticipants(displaySessions, filteredRows),
    [displaySessions, filteredRows],
  );

  return (
    <div className={S.pageShell}>
      <header className="px-6 py-4 border-b border-fds-border bg-fds-surface-card flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <BarChart3 className="w-5 h-5 text-fds-accent" />
          <h1 className="text-lg font-bold tracking-tight">Session Results</h1>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-3">
          <label className="flex items-center gap-2 text-xs">
            <span className="text-fds-text-muted uppercase tracking-wider font-bold">Participant</span>
            <select
              aria-label="Participant"
              className={S.select}
              value={participantFilter}
              onChange={e => {
                setParticipantFilter(e.target.value);
                setSessionFilter(ALL_SESSIONS);
              }}
            >
              <option value={ALL_PARTICIPANTS}>All participants</option>
              {participantOptions.map(p => (
                <option key={p.key} value={p.key}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2 text-xs">
            <span className="text-fds-text-muted uppercase tracking-wider font-bold">Session</span>
            <select
              aria-label="Session"
              className={S.select}
              value={sessionFilter}
              onChange={e => { setSessionFilter(e.target.value); }}
            >
              <option value={ALL_SESSIONS}>
                {participantFilter === ALL_PARTICIPANTS ? 'All sessions' : 'All participant sessions'}
              </option>
              {sessionPickerOptions.sessions.map(s => (
                <option key={s.id} value={s.id}>
                  {formatSessionLabel(s)}
                </option>
              ))}
              {sessionPickerOptions.orphanIds.length > 0 && (
                <optgroup label="Sessions in log but not in store">
                  {sessionPickerOptions.orphanIds.map(id => (
                    <option key={id} value={id}>{id}</option>
                  ))}
                </optgroup>
              )}
            </select>
          </label>
          {sessionFilter !== ALL_SESSIONS && (
            <Link
              to={`/results/${encodeURIComponent(sessionFilter)}`}
              className="px-3 py-1.5 rounded-md border border-fds-border-subtle text-xs font-bold uppercase tracking-wider text-fds-text-secondary hover:bg-fds-surface-raised hover:text-fds-text transition-colors"
            >
              Drilldown
            </Link>
          )}
          <label className="flex items-center gap-2 text-xs cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includeIncomplete}
              onChange={e => setIncludeIncomplete(e.target.checked)}
              className="accent-fds-accent"
            />
            <span className="text-fds-text-muted uppercase tracking-wider font-bold">
              Include incomplete
            </span>
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleExport('csv')}
              disabled={summaries.length === 0}
              className="flex items-center gap-2 px-3 py-1.5 rounded-md border border-fds-border-subtle text-xs font-bold uppercase tracking-wider text-fds-text-secondary hover:bg-fds-surface-raised hover:text-fds-text transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Download className="w-3 h-3" />
              CSV
            </button>
            <button
              type="button"
              onClick={() => handleExport('json')}
              disabled={summaries.length === 0}
              className="flex items-center gap-2 px-3 py-1.5 rounded-md border border-fds-border-subtle text-xs font-bold uppercase tracking-wider text-fds-text-secondary hover:bg-fds-surface-raised hover:text-fds-text transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Download className="w-3 h-3" />
              JSON
            </button>
            <button
              type="button"
              onClick={handleTimelineExport}
              disabled={headers.length === 0}
              className="flex items-center gap-2 px-3 py-1.5 rounded-md border border-fds-border-subtle text-xs font-bold uppercase tracking-wider text-fds-text-secondary hover:bg-fds-surface-raised hover:text-fds-text transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Download className="w-3 h-3" />
              Timeline CSV
            </button>
            <button
              type="button"
              onClick={() => { void handleCohortExport(); }}
              disabled={displaySessions.length === 0 || assessmentsLoading || cohortExporting}
              title={
                assessmentsLoading
                  ? 'Waiting for session assessments to finish loading…'
                  : cohortExporting
                  ? 'Exporting cohort CSV…'
                  : 'One row per session — session metadata, summary metrics, NASA-TLX, usability'
              }
              className="flex items-center gap-2 px-3 py-1.5 rounded-md border border-fds-border-subtle text-xs font-bold uppercase tracking-wider text-fds-text-secondary hover:bg-fds-surface-raised hover:text-fds-text transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Download className="w-3 h-3" />
              {cohortExporting ? 'Exporting…' : 'Cohort CSV'}
            </button>
          </div>
          <button
            type="button"
            onClick={() => setRefreshKey(k => k + 1)}
            className="flex items-center gap-2 px-3 py-1.5 rounded-md border border-fds-border-subtle text-xs font-bold uppercase tracking-wider text-fds-text-secondary hover:bg-fds-surface-raised hover:text-fds-text transition-colors"
          >
            <RefreshCw className="w-3 h-3" />
            Refresh
          </button>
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
        {exportWarning && (
          <div role="alert" className="border border-amber-500/40 bg-amber-500/10 rounded-xl p-4 text-amber-200 text-sm">
            {exportWarning}
          </div>
        )}
        {!loading && !error && summaries.length === 0 && (
          <>
            <SessionSummaryCards stats={sessionStats} />
            <ParticipantSessionOverview
              participants={participantSummaries}
              sessions={displaySessions}
              selectedParticipant={participantFilter}
              sessionExecutionCounts={sessionExecutionCounts}
              onOpenSession={id => navigate(`/results/${encodeURIComponent(id)}`)}
            />
            <EmptyState />
          </>
        )}
        {!loading && !error && summaries.length > 0 && (
          <>
            <SessionSummaryCards stats={sessionStats} />
            <ParticipantSessionOverview
              participants={participantSummaries}
              sessions={displaySessions}
              selectedParticipant={participantFilter}
              sessionExecutionCounts={sessionExecutionCounts}
              onOpenSession={id => navigate(`/results/${encodeURIComponent(id)}`)}
            />

          </>
        )}
      </div>
    </div>
  );
};

interface SessionStats {
  total:         number;
  completed:     number;
  incomplete:   number;
  meanDurationS: number | null;
  executionCount: number;
  participantCount: number;
}

const SessionSummaryCards: React.FC<{ stats: SessionStats }> = ({ stats }) => {
  return (
    <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
      <SessionStatCard label="Sessions" value={String(stats.total)} />
      <SessionStatCard label="Completed" value={String(stats.completed)} detail={`${stats.incomplete} incomplete`} />
      <SessionStatCard label="Executions" value={String(stats.executionCount)} />
      <SessionStatCard label="Mean duration" value={stats.meanDurationS === null ? '—' : formatDuration(stats.meanDurationS)} />
      <SessionStatCard label="Participants" value={String(stats.participantCount)} />
    </div>
  );
};

const SessionStatCard: React.FC<{ label: string; value: string; detail?: string }> = ({ label, value, detail }) => (
  <div className="border border-fds-border rounded-lg bg-fds-surface-card px-4 py-3 min-h-[76px]">
    <div className="text-[10px] text-fds-text-muted uppercase tracking-wider font-bold mb-1">{label}</div>
    <div className="text-lg font-mono text-fds-text leading-tight break-words">{value}</div>
    {detail && <div className="text-[11px] text-fds-text-muted mt-1">{detail}</div>}
  </div>
);

// ── Pattern table ─────────────────────────────────────────────────────────

interface ParticipantSummary {
  key:            string;
  label:          string;
  sessionCount:   number;
  completedCount: number;
  executionCount: number;
  lastSessionAt:  Date | null;
  avgRmse:        number | null;
  avgEcs:         number | null;
  avgDurationS:   number | null;
  status:         'completed' | 'mixed' | 'incomplete';
  scenarioCounts: Map<string, number>;
  sessions:       SessionRow[];
}

const ParticipantSessionOverview: React.FC<{
  participants: ParticipantSummary[];
  sessions: SessionRow[];
  selectedParticipant: string;
  sessionExecutionCounts: Map<string, number>;
  onOpenSession: (sessionId: string) => void;
}> = ({ participants, sessions, selectedParticipant, sessionExecutionCounts, onOpenSession }) => {
  const [expandedParticipant, setExpandedParticipant] = useState<string | null>(null);
  const visibleParticipants = selectedParticipant === ALL_PARTICIPANTS
    ? participants
    : participants.filter(p => p.key === selectedParticipant);
  const sessionsByParticipant = useMemo(() => {
    const groups = new Map<string, SessionRow[]>();
    for (const session of sessions) {
      const key = participantKey(session);
      const group = groups.get(key);
      if (group) group.push(session);
      else groups.set(key, [session]);
    }
    for (const group of groups.values()) {
      group.sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt));
    }
    return groups;
  }, [sessions]);
  return (
    <section className="border border-fds-border rounded-xl overflow-hidden bg-fds-surface-card">
      <div className="px-4 py-3 border-b border-fds-border bg-fds-surface-raised">
        <h2 className="text-xs font-bold uppercase tracking-wider text-fds-text-secondary">
          Participant results
        </h2>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-xs" aria-label="Participant results">
          <thead className="text-fds-text-muted">
            <tr>
              <th className={S.thBase}>Participant</th>
              <th className={S.thNum}>Sessions</th>
              <th className={S.thNum}>Avg RMSE</th>
              <th className={S.thNum}>Avg ECS</th>
              <th className={S.thNum}>Avg duration</th>
              <th className={S.thNum}>Executions</th>
              <th className={S.thBase}>Status</th>
            </tr>
          </thead>
          <tbody className="font-mono">
            {visibleParticipants.length === 0 ? (
              <tr>
                <td className={`${S.tdBase} text-fds-text-muted italic`} colSpan={7}>No participant sessions</td>
              </tr>
            ) : visibleParticipants.map(p => {
              const participantSessions = sessionsByParticipant.get(p.key) ?? p.sessions;
              const isExpanded = expandedParticipant === p.key || selectedParticipant !== ALL_PARTICIPANTS || visibleParticipants.length === 1;
              return (
                <React.Fragment key={p.key}>
                  <tr className="border-t border-fds-border-subtle hover:bg-fds-surface-raised transition-colors">
                    <td className={S.tdBase}>
                      <button
                        type="button"
                        onClick={() => setExpandedParticipant(isExpanded ? null : p.key)}
                        className="inline-flex items-center gap-2 text-left text-fds-text hover:text-fds-accent"
                        aria-expanded={isExpanded}
                      >
                        {isExpanded
                          ? <ChevronDown className="w-3 h-3" />
                          : <ChevronRight className="w-3 h-3" />}
                        <span>{p.label}</span>
                      </button>
                      <div className="text-[10px] text-fds-text-muted mt-1">
                        {p.completedCount} completed
                        {p.lastSessionAt ? ` / last ${p.lastSessionAt.toLocaleDateString()}` : ''}
                      </div>
                      <Link
                        to={`/results/participants/${encodeURIComponent(p.key)}`}
                        className="mt-1 inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider border border-fds-accent-tint-border bg-fds-accent-tint text-fds-accent hover:bg-fds-accent/20 transition-colors"
                      >
                        Summary
                      </Link>
                      <ScenarioPills scenarioCounts={p.scenarioCounts} />
                    </td>
                    <td className={S.tdNum}>{p.sessionCount}</td>
                    <td className={S.tdNum}>{formatNumOrDash(p.avgRmse)}</td>
                    <td className={S.tdNum}>{formatNumOrDash(p.avgEcs)}</td>
                    <td className={S.tdNum}>{p.avgDurationS === null ? '—' : formatDuration(p.avgDurationS)}</td>
                    <td className={S.tdNum}>{p.executionCount}</td>
                    <td className={S.tdBase}><StatusPill status={p.status} /></td>
                  </tr>
                  {isExpanded && (
                    <tr className="border-t border-fds-border-subtle bg-fds-surface/70">
                      <td colSpan={7} className="px-4 py-3">
                        <div className="space-y-2">
                          {participantSessions.length === 0 ? (
                            <div className="text-xs text-fds-text-muted italic">No sessions in scope</div>
                          ) : participantSessions.map(session => (
                            <SessionResultDisclosure
                              key={session.id}
                              session={session}
                              executionCount={sessionExecutionCounts.get(session.id) ?? 0}
                              onOpen={() => onOpenSession(session.id)}
                            />
                          ))}
                        </div>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
};

const SessionResultDisclosure: React.FC<{
  session: SessionRow;
  executionCount: number;
  onOpen: () => void;
}> = ({ session, executionCount, onOpen }) => (
  <details className="rounded-md border border-fds-border-subtle bg-fds-surface-card">
    <summary className="cursor-pointer px-3 py-2 text-xs text-fds-text-secondary hover:text-fds-text">
      <span className="grid grid-cols-[minmax(180px,1fr)_minmax(140px,0.8fr)_100px_120px] gap-3 items-center">
        <span>
          <span className="block text-fds-text font-mono">{formatSessionDate(session)}</span>
          <span className="block text-[10px] text-fds-text-muted font-mono">{sessionModality(session.params) ?? 'baseline'}</span>
        </span>
        <span><ScenarioPill label={scenarioCode(session.params.scenarioName ?? session.params.scenarioId ?? '-')} /></span>
        <span className="font-mono text-right">{executionCount} exec</span>
        <span><StatusPill status={sessionStatus(session)} /></span>
      </span>
    </summary>
    <div className="border-t border-fds-border-subtle px-3 py-3 grid md:grid-cols-[1fr_auto] gap-3 items-center">
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-2">
        <MiniMetric label="Duration" value={session.summary?.durationS === undefined ? '—' : formatDuration(session.summary.durationS)} />
        <MiniMetric label="RMSE" value={formatNumOrDash(session.summary?.rmseMean ?? null)} />
        <MiniMetric label="ECS" value={formatNumOrDash(session.summary?.ecsFinal ?? null)} />
        <MiniMetric label="Control effort" value={formatNumOrDash(session.summary?.controlEffortTotal ?? null)} />
        <MiniMetric label="Outcome" value={session.summary?.outcome ?? 'incomplete'} />
      </div>
      <button
        type="button"
        onClick={onOpen}
        className="px-3 py-1.5 rounded-md border border-fds-border-subtle text-xs font-bold uppercase tracking-wider text-fds-text-secondary hover:bg-fds-surface-raised hover:text-fds-text transition-colors"
      >
        Open session
      </button>
    </div>
  </details>
);

const MiniMetric: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="rounded border border-fds-border-subtle bg-fds-surface px-3 py-2">
    <div className="text-[9px] uppercase tracking-wider text-fds-text-muted font-bold">{label}</div>
    <div className="text-xs text-fds-text font-mono mt-1">{value}</div>
  </div>
);

const StatusPill: React.FC<{ status: ParticipantSummary['status'] | 'orphaned' }> = ({ status }) => {
  const className = status === 'completed'
    ? 'border-fds-success-tint-border bg-fds-success-tint text-fds-success'
    : status === 'mixed'
      ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
      : 'border-fds-error-tint-border bg-fds-error-tint text-fds-error';
  return (
    <span className={`inline-flex rounded border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${className}`}>
      {status}
    </span>
  );
};

const ScenarioPills: React.FC<{ scenarioCounts: Map<string, number> }> = ({ scenarioCounts }) => {
  const entries = [...scenarioCounts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  if (entries.length === 0) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-1">
      {entries.slice(0, 4).map(([label, count]) => (
        <ScenarioPill key={label} label={count > 1 ? `${scenarioCode(label)} x${count}` : scenarioCode(label)} />
      ))}
      {entries.length > 4 && <ScenarioPill label={`+${entries.length - 4}`} />}
    </div>
  );
};

const ScenarioPill: React.FC<{ label: string }> = ({ label }) => (
  <span className="inline-flex rounded border border-fds-border-subtle bg-fds-surface px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-fds-text-secondary">
    {label}
  </span>
);

// ── Continuous metric summary (RMSE / ECS / control-effort + phase) ───────

const ContinuousMetricSummary: React.FC<{ aggregates: ContinuousAggregates }> = ({ aggregates }) => {
  const phaseEntries = [...aggregates.finalPhases.entries()];
  return (
    <div className="space-y-3">
      <h3 className="text-xs font-bold text-fds-text-muted uppercase tracking-wider">
        Per-window metrics ({aggregates.windowCount} closed window{aggregates.windowCount === 1 ? '' : 's'})
      </h3>
      <div className="grid grid-cols-3 gap-2 font-mono text-xs">
        <MetricCard label="RMSE"           values={aggregates.rmseValues}          mean={aggregates.rmseMean} />
        <MetricCard label="ECS"            values={aggregates.ecsValues}           mean={aggregates.ecsMean} />
        <MetricCard label="Control effort" values={aggregates.controlEffortValues} mean={aggregates.controlEffortMean} />
      </div>
      {phaseEntries.length > 0 && (
        <div>
          <h4 className="text-[10px] font-bold text-fds-text-muted uppercase tracking-wider mb-1">
            Final phase distribution
          </h4>
          <div className="space-y-1 font-mono text-xs">
            {phaseEntries
              .sort((a, b) => b[1] - a[1])
              .map(([phase, count]) => (
                <div key={phase} className="flex justify-between items-center px-3 py-1 rounded bg-fds-surface text-fds-text-secondary">
                  <span>{phase as TrackingPhase}</span>
                  <span className="text-fds-text-muted">{count}</span>
                </div>
              ))}
          </div>
        </div>
      )}
    </div>
  );
};

const MetricCard: React.FC<{ label: string; values: number[]; mean: number }> = ({ label, values, mean }) => {
  if (values.length === 0) {
    return (
      <div className="border border-fds-border-subtle rounded p-2 bg-fds-surface">
        <div className="text-[10px] text-fds-text-muted uppercase tracking-wider mb-1">{label}</div>
        <div className="text-fds-text-muted italic">no data</div>
      </div>
    );
  }
  const min = Math.min(...values);
  const max = Math.max(...values);
  return (
    <div className="border border-fds-border-subtle rounded p-2 bg-fds-surface">
      <div className="text-[10px] text-fds-text-muted uppercase tracking-wider mb-1">{label}</div>
      <div className="text-fds-text">mean {formatNum(mean)}</div>
      <div className="text-fds-text-muted text-[11px]">{formatNum(min)} – {formatNum(max)}</div>
    </div>
  );
};

// ── Histogram SVG ────────────────────────────────────────────────────────

const Histogram: React.FC<{ bins: HistogramBin[]; label?: string }> = ({ bins, label }) => {
  const maxCount = Math.max(...bins.map(b => b.count), 1);
  const W   = 560;
  const H   = 140;
  const padX = 30;
  const padY = 22;
  const innerW = W - padX * 2;
  const innerH = H - padY * 2;
  const barW   = innerW / bins.length;

  return (
    <div>
      <h3 className="text-xs font-bold text-fds-text-muted uppercase tracking-wider mb-2">
        {label ?? 'Commit-latency distribution'}
      </h3>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full max-w-full">
        {/* Axis */}
        <line x1={padX} y1={H - padY} x2={W - padX} y2={H - padY} className="stroke-fds-border-subtle" strokeWidth={1} />
        {/* Bars */}
        {bins.map((b, i) => {
          const h = (b.count / maxCount) * innerH;
          const x = padX + i * barW;
          const y = H - padY - h;
          return (
            <g key={i}>
              <rect
                x={x + 1}
                y={y}
                width={Math.max(0, barW - 2)}
                height={h}
                className="fill-fds-accent"
                opacity={0.8}
              >
                <title>{formatMs(b.from)} – {formatMs(b.to)} : {b.count}</title>
              </rect>
            </g>
          );
        })}
        {/* X-axis labels — first and last bin edges */}
        <text x={padX} y={H - 4} className="fill-fds-text-muted" fontSize="10" fontFamily="monospace">
          {formatMs(bins[0].from)}
        </text>
        <text x={W - padX} y={H - 4} textAnchor="end" className="fill-fds-text-muted" fontSize="10" fontFamily="monospace">
          {formatMs(bins[bins.length - 1].to)}
        </text>
      </svg>
    </div>
  );
};

// ── Empty state ────────────────────────────────────────────────────────

const EmptyState: React.FC = () => (
  <div className="text-center py-12">
    <BarChart3 className="w-12 h-12 text-fds-text-dim mx-auto mb-4" />
    <h2 className="text-base font-bold text-fds-text-secondary mb-2">No executions yet</h2>
    <p className="text-sm text-fds-text-muted max-w-md mx-auto">
      Exercise a modality (Keypad, Slider, Speech, etc.) to populate the
      <code className="px-1 mx-1 rounded bg-fds-surface-raised font-mono text-xs">pattern_log_entries</code>
      store. Refresh this page to see the per-pattern stats appear.
    </p>
  </div>
);

// ── Helpers ────────────────────────────────────────────────────────────

function formatMs(value: number): string {
  if (!Number.isFinite(value)) return '—';
  if (value < 1000)  return `${Math.round(value)} ms`;
  return `${(value / 1000).toFixed(2)} s`;
}


function formatNumOrDash(value: number | null | undefined): string {
  return typeof value === 'number' && Number.isFinite(value) ? formatNum(value) : '—';
}

function summariseSessions(
  sessions: SessionRow[],
  orphanCount: number,
  rows: PatternLogEntryRow[],
): SessionStats {
  const completed = sessions.filter(s => s.summary?.outcome === 'completed').length;
  const incomplete = Math.max(0, sessions.length + orphanCount - completed);
  const durations = sessions
    .map(s => s.summary?.durationS)
    .filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
  const executionCounts = countExecutionsBySession(rows);
  const executionCount = [...executionCounts.values()].reduce((sum, count) => sum + count, 0);
  const participantCount = new Set(sessions.map(participantKey)).size;
  const meanDurationS = durations.length > 0
    ? durations.reduce((sum, value) => sum + value, 0) / durations.length
    : null;
  return {
    total: sessions.length + orphanCount,
    completed,
    incomplete,
    meanDurationS,
    executionCount,
    participantCount,
  };
}

function formatDateRange(dates: Date[]): string {
  if (dates.length === 0) return '—';
  const sorted = dates.slice().sort((a, b) => +a - +b);
  const first = sorted[0].toLocaleDateString();
  const last = sorted[sorted.length - 1].toLocaleDateString();
  return first === last ? first : `${first} - ${last}`;
}

function scenarioCode(label: string): string {
  const cleaned = label.trim();
  if (!cleaned || cleaned === '-') return '-';
  const words = cleaned.split(/[^A-Za-z0-9]+/).filter(Boolean);
  if (words.length <= 1) return cleaned.length <= 14 ? cleaned : cleaned.slice(0, 14);
  return words.map(word => word[0]).join('').slice(0, 8);
}

function countExecutionsBySession(rows: PatternLogEntryRow[]): Map<string, number> {
  const seen = new Map<string, Set<string>>();
  for (const row of rows) {
    let executions = seen.get(row.sessionId);
    if (!executions) {
      executions = new Set();
      seen.set(row.sessionId, executions);
    }
    executions.add(row.executionId);
  }
  return new Map([...seen.entries()].map(([sessionId, executions]) => [sessionId, executions.size]));
}

function sessionStatus(session: SessionRow): ParticipantSummary['status'] {
  return session.summary?.outcome === 'completed' ? 'completed' : 'incomplete';
}

function summariseParticipants(
  sessions: SessionRow[],
  rows: PatternLogEntryRow[],
): ParticipantSummary[] {
  const executionCounts = countExecutionsBySession(rows);
  const byParticipant = new Map<string, ParticipantSummary>();
  for (const session of sessions) {
    const key = participantKey(session);
    const createdAt = session.createdAt instanceof Date
      ? session.createdAt
      : new Date(session.createdAt);
    const current = byParticipant.get(key) ?? {
      key,
      label: participantLabel(key),
      sessionCount: 0,
      completedCount: 0,
      executionCount: 0,
      lastSessionAt: null,
      avgRmse: null,
      avgEcs: null,
      avgDurationS: null,
      status: 'incomplete',
      scenarioCounts: new Map<string, number>(),
      sessions: [],
    };
    current.sessionCount += 1;
    if (session.summary?.outcome === 'completed') current.completedCount += 1;
    current.executionCount += executionCounts.get(session.id) ?? 0;
    current.sessions.push(session);
    if (Number.isFinite(+createdAt) && (!current.lastSessionAt || +createdAt > +current.lastSessionAt)) {
      current.lastSessionAt = createdAt;
    }
    const scenario = session.params.scenarioName ?? session.params.scenarioId ?? 'Unassigned';
    current.scenarioCounts.set(scenario, (current.scenarioCounts.get(scenario) ?? 0) + 1);
    byParticipant.set(key, current);
  }
  for (const summary of byParticipant.values()) {
    summary.avgRmse = meanNullable(summary.sessions.map(session => session.summary?.rmseMean));
    summary.avgEcs = meanNullable(summary.sessions.map(session => session.summary?.ecsFinal));
    summary.avgDurationS = meanNullable(summary.sessions.map(session => session.summary?.durationS));
    summary.status = summary.completedCount === summary.sessionCount
      ? 'completed'
      : summary.completedCount === 0
        ? 'incomplete'
        : 'mixed';
    summary.sessions.sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt));
  }
  return [...byParticipant.values()].sort((a, b) => {
    if (a.key === UNASSIGNED_PARTICIPANT) return 1;
    if (b.key === UNASSIGNED_PARTICIPANT) return -1;
    return a.label.localeCompare(b.label);
  });
}

function meanNullable(values: Array<number | null | undefined>): number | null {
  const finite = values.filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
  if (finite.length === 0) return null;
  return finite.reduce((sum, value) => sum + value, 0) / finite.length;
}

function formatSessionDate(session: SessionRow): string {
  return session.createdAt instanceof Date
    ? session.createdAt.toLocaleString()
    : new Date(session.createdAt).toLocaleString();
}
function storedSessionFilter(): string {
  if (typeof sessionStorage === 'undefined') return ALL_SESSIONS;
  try {
    return sessionStorage.getItem(SESSION_FILTER_STORAGE_KEY) || ALL_SESSIONS;
  } catch {
    return ALL_SESSIONS;
  }
}


/** Generic numeric formatter for the continuous metric cards (RMSE / ECS / control-effort). */
function formatNum(value: number): string {
  if (!Number.isFinite(value)) return '—';
  if (Math.abs(value) >= 100)  return value.toFixed(0);
  if (Math.abs(value) >= 10)   return value.toFixed(1);
  return value.toFixed(2);
}

function formatSessionLabel(s: SessionRow): string {
  const dateLabel = s.createdAt instanceof Date
    ? s.createdAt.toLocaleString()
    : new Date(s.createdAt).toLocaleString();
  const interaction = sessionModality(s.params) ?? 'baseline';
  return `${dateLabel} — ${interaction}${s.params.scenarioName ? ' / ' + s.params.scenarioName : ''}`;
}
