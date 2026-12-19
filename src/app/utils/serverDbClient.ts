import type { AssessmentResult } from '../assessments/types';
import type { GeneratedScenario } from '../scenarios/types';
import type {
  ExperimentRun,
  ExperimentRunStatus,
  ModalityRanking,
  TrialSlot,
} from '../experiment/experimentRun';
import type {
  CreateSessionParams,
  DataEntryEvent,
  LogEntryFilter,
  PatternLogEntryInput,
  PatternLogEntryRow,
  PersistenceStatus,
  ReadOptions,
  ScenarioRow,
  SessionRow,
  SessionSummary,
  TaskIntervalEvent,
  TrackingSample,
  GazeSample,
  RecognizerEventRow,
} from './db.indexeddb';
import { ExperimentRunNotFoundError } from './db.indexeddb';
import type { TrackingLossSummary } from './trackingLossPolicy';
import { isDev } from './env';

const DEFAULT_API_BASE_URL = 'http://127.0.0.1:8787';
/** Tracking is the research-critical stream: ~200 B/row ⇒ ~40 MB worst case.
 *  At 60 Hz, overflow now requires ~55 min of total API unreachability. */
export const TRACKING_BUFFER_CAP = 200_000;
/** Gaze + pattern-log buffers keep the previous cap. */
const BUFFER_CAP = 50_000;
/** Max rows per batch POST so even a full outage backlog stays well below the
 *  server's 16 MB MAX_BODY_BYTES limit (~1-2 MB per chunk). */
export const MAX_BATCH_ROWS = 4_000;
const FLUSH_MS = 250;

type FetchLike = typeof fetch;
type PersistenceListener = (status: PersistenceStatus) => void;

export interface ServerDbClientOptions {
  baseUrl?: string;
  /** Bearer token for the local API; defaults to VITE_FLIDIS_API_TOKEN. */
  apiToken?: string | null;
  fetchImpl?: FetchLike;
  scheduleFlush?: boolean;
}

interface TrackingBufferRow {
  sessionId: string;
  sample: TrackingSample;
}

interface GazeBufferRow {
  sessionId: string;
  sample: GazeSample;
}

interface RecognizerBufferRow {
  sessionId: string;
  sample: RecognizerEventRow;
}

interface PatternBufferRow {
  sessionId: string;
  executionId: string;
  patternId: string;
  t: number;
  kind: PatternLogEntryRow['kind'];
  entry: PatternLogEntryRow['entry'];
}

interface TrackingLossAccount {
  attemptedFrames: number;
  droppedFrames:   number;
  firstDropAt?:    number;
  lastDropAt?:     number;
}

export function createServerDbClient(options: ServerDbClientOptions = {}) {
  const baseUrl = normaliseBaseUrl(options.baseUrl ?? readConfiguredBaseUrl());
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const apiToken = options.apiToken === undefined ? readConfiguredApiToken() : options.apiToken;
  const authHeaders: Record<string, string> = apiToken ? { authorization: `Bearer ${apiToken}` } : {};
  const trackingBuffer: TrackingBufferRow[] = [];
  const gazeBuffer: GazeBufferRow[] = [];
  const recognizerBuffer: RecognizerBufferRow[] = [];
  const patternBuffer: PatternBufferRow[] = [];
  const pendingDataEntries: Array<{ sessionId: string; event: DataEntryEvent }> = [];
  const pendingTaskIntervals: Array<{ sessionId: string; event: TaskIntervalEvent }> = [];
  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  let flushInFlight: Promise<void> | null = null;
  let bufferOverflows = 0;
  let lastOverflowWarnAt = 0;
  const listeners = new Set<PersistenceListener>();

  // One entry per session id for the page lifetime (~300 B each; lab sessions
  // number in the tens). Entries are intentionally retained after
  // finaliseSession so loss can still be interrogated post-finalise (e.g. the
  // session-complete checklist); cleared only by _resetForTests. Do not prune
  // per-session at finalise.
  const trackingLossBySession = new Map<string, TrackingLossAccount>();

  function lossAccount(sessionId: string): TrackingLossAccount {
    let acc = trackingLossBySession.get(sessionId);
    if (!acc) {
      acc = { attemptedFrames: 0, droppedFrames: 0 };
      trackingLossBySession.set(sessionId, acc);
    }
    return acc;
  }

  let cachedStatus: PersistenceStatus = {
    available: true,
    disabled: false,
    driver: 'local-sqlite-api',
  };

  function noteBufferOverflow(): void {
    bufferOverflows += 1;
    cachedStatus = { ...cachedStatus, bufferOverflows };
    emitStatus();
    const now = Date.now();
    // Throttle to one warning per second so a sustained overflow doesn't
    // flood the console; the count keeps climbing regardless.
    if (isDev() && now - lastOverflowWarnAt > 1000) {
      lastOverflowWarnAt = now;
      console.warn(`[DB] high-volume buffer full; dropping oldest rows (total dropped: ${bufferOverflows})`);
    }
  }

  function emitStatus(): void {
    for (const listener of listeners) listener(cachedStatus);
  }

  function setFailure(reason: NonNullable<PersistenceStatus['reason']>, err?: unknown): void {
    cachedStatus = {
      available: false,
      disabled: true,
      reason,
      driver: cachedStatus.driver ?? 'local-sqlite-api',
      databasePath: cachedStatus.databasePath,
      schemaVersion: cachedStatus.schemaVersion,
      expectedSchemaVersion: cachedStatus.expectedSchemaVersion,
      counts: cachedStatus.counts,
      // Preserve the dropped-row count: a failure is exactly when the UI needs
      // to know rows were already shed by buffer overflow.
      bufferOverflows,
    };
    emitStatus();
    if (isDev()) console.warn('[DB] local SQLite API unavailable', err);
  }

  function setStatus(status: PersistenceStatus): PersistenceStatus {
    cachedStatus = {
      ...status,
      available: status.available !== false,
      disabled: status.disabled === true || status.available === false,
      driver: status.driver ?? 'local-sqlite-api',
      // A server status payload doesn't carry the client-side drop counter;
      // keep the running total unless the incoming status overrides it.
      bufferOverflows: status.bufferOverflows ?? bufferOverflows,
    };
    emitStatus();
    return cachedStatus;
  }

  async function request<T>(
    path: string,
    init: RequestInit = {},
    failureReason: NonNullable<PersistenceStatus['reason']> = 'request_failed',
    /**
     * When supplied, a 404 response is treated as a logical not-found and this
     * error is thrown WITHOUT marking persistence offline — a missing-row PATCH
     * is a routing error, not a transport failure.
     */
    notFoundError?: () => Error,
  ): Promise<T> {
    if (!fetchImpl) {
      setFailure('server_unavailable');
      throw new Error('fetch is not available');
    }

    try {
      const res = await fetchImpl(`${baseUrl}${path}`, {
        ...init,
        headers: {
          'content-type': 'application/json',
          ...authHeaders,
          ...(init.headers ?? {}),
        },
      });
      if (res.status === 404 && notFoundError) {
        // Drain the body so the socket closes cleanly; the server is healthy.
        await res.text().catch(() => undefined);
        cachedStatus = { ...cachedStatus, available: true, disabled: false, reason: undefined };
        emitStatus();
        throw notFoundError();
      }
      const text = await res.text();
      const payload = text ? JSON.parse(text) : {};
      if (!res.ok) {
        throw new Error(payload?.message ?? payload?.error ?? `HTTP ${res.status}`);
      }
      cachedStatus = {
        ...cachedStatus,
        available: true,
        disabled: false,
        reason: undefined,
      };
      emitStatus();
      return payload as T;
    } catch (err) {
      // A logical not-found is not a persistence failure — surface it without
      // flipping the offline status.
      if (notFoundError && err instanceof ExperimentRunNotFoundError) throw err;
      setFailure(failureReason, err);
      throw err;
    }
  }

  // Self-rescheduling timeout rather than a fixed setInterval: an empty drain
  // simply schedules the next tick, and a slow drain doesn't pile up overlapping
  // ticks (the flushInFlight guard plus single-timer scheduling keep it serial).
  // The timer idles cleanly and is torn down on pagehide / _resetForTests.
  function hasFinitePendingRows(): boolean {
    return (
      trackingBuffer.length > 0 ||
      patternBuffer.length > 0 ||
      pendingDataEntries.length > 0 ||
      pendingTaskIntervals.length > 0
    );
  }

  function runFlushTick(): void {
    flushTimer = null;
    void drainBuffers().catch(() => undefined).finally(() => {
      // Re-arm through scheduleFlush so its `flushTimer !== null` guard prevents
      // a double-arm if a logTracking() armed a timer during the pending drain.
      if (hasFinitePendingRows() || gazeBuffer.length > 0 || recognizerBuffer.length > 0) scheduleFlush();
    });
  }

  function scheduleFlush(): void {
    if (options.scheduleFlush === false || flushTimer) return;
    if (typeof window === 'undefined') return;
    flushTimer = setTimeout(runFlushTick, FLUSH_MS);
  }

  function stopFlushTimer(): void {
    if (!flushTimer) return;
    clearTimeout(flushTimer);
    flushTimer = null;
  }

  async function drainChunked<T>(buffer: T[], endpoint: string, maxTotal = buffer.length): Promise<void> {
    let remaining = Math.min(maxTotal, buffer.length);
    while (remaining > 0 && buffer.length > 0) {
      const count = Math.min(MAX_BATCH_ROWS, remaining, buffer.length);
      const rows = buffer.slice(0, count);
      await request<{ inserted: number }>(endpoint, {
        method: 'POST',
        body: JSON.stringify({ rows }),
      });
      buffer.splice(0, rows.length);
      remaining -= rows.length;
    }
  }

  async function drainTracking(): Promise<void> {
    await drainChunked(trackingBuffer, '/api/tracking/batch');
  }

  async function drainGaze(): Promise<void> {
    // Bound to the snapshot length present at drain start so a continuously
    // running gaze stream cannot livelock a single drain pass.
    await drainChunked(gazeBuffer, '/api/gaze/batch', gazeBuffer.length);
  }

  async function drainRecognizer(): Promise<void> {
    // Bound to snapshot length: hands-free speech recognizer may emit events
    // across the session boundary just like continuous gaze.
    await drainChunked(recognizerBuffer, '/api/recognizer/batch', recognizerBuffer.length);
  }

  async function drainPatternLog(): Promise<void> {
    await drainChunked(patternBuffer, '/api/pattern-log/batch');
  }

  async function drainPendingEvents(): Promise<void> {
    while (pendingDataEntries.length > 0) {
      const item = pendingDataEntries[0];
      await request('/api/data-entries', {
        method: 'POST',
        body: JSON.stringify(item),
      });
      pendingDataEntries.shift();
    }
    while (pendingTaskIntervals.length > 0) {
      const item = pendingTaskIntervals[0];
      await request('/api/task-intervals', {
        method: 'POST',
        body: JSON.stringify(item),
      });
      pendingTaskIntervals.shift();
    }
  }

  async function drainBuffers(): Promise<void> {
    // Re-entrancy guard: two concurrent drains would each slice() the same
    // buffered rows and POST them before either splices, double-inserting.
    // If another drain is already in flight, wait for it and then run a
    // follow-up drain if any finite-stream rows arrived in the meantime (never
    // loop indefinitely on gazeBuffer, which streams continuously).
    if (flushInFlight) {
      await flushInFlight;
      if (!hasFinitePendingRows()) return;
    }
    flushInFlight = (async () => {
      await drainTracking();
      await drainGaze();
      await drainRecognizer();
      await drainPatternLog();
      await drainPendingEvents();
    })().finally(() => {
      flushInFlight = null;
    });
    return flushInFlight;
  }

  const client = {
    async createSession(params: CreateSessionParams): Promise<string> {
      scheduleFlush();
      const payload = await request<{ id: string }>('/api/sessions', {
        method: 'POST',
        body: JSON.stringify({ params }),
      });
      return payload.id;
    },

    getPersistenceStatus(): PersistenceStatus {
      return cachedStatus;
    },

    async checkPersistenceStatus(): Promise<PersistenceStatus> {
      try {
        const status = await request<PersistenceStatus>(
          '/api/persistence/status',
          { method: 'GET' },
          'server_unavailable',
        );
        return setStatus(status);
      } catch {
        return cachedStatus;
      }
    },

    logTracking(sessionId: string, sample: TrackingSample): void {
      lossAccount(sessionId).attemptedFrames += 1;
      trackingBuffer.push({ sessionId, sample });
      if (trackingBuffer.length > TRACKING_BUFFER_CAP) {
        const evicted = trackingBuffer.shift()!;
        // Attribute the drop to the session that *owned* the evicted sample — it may
        // differ from sessionId if multiple sessions share the buffer under sustained load.
        const acc = lossAccount(evicted.sessionId);
        acc.droppedFrames += 1;
        acc.firstDropAt ??= evicted.sample.t;
        acc.lastDropAt = evicted.sample.t;
        noteBufferOverflow();
      }
      scheduleFlush();
    },

    getTrackingLoss(sessionId: string): TrackingLossSummary | null {
      const acc = trackingLossBySession.get(sessionId);
      if (!acc) return null;
      return {
        attemptedFrames: acc.attemptedFrames,
        droppedFrames:   acc.droppedFrames,
        fraction: acc.attemptedFrames > 0 ? acc.droppedFrames / acc.attemptedFrames : 0,
        firstDropAt: acc.firstDropAt,
        lastDropAt:  acc.lastDropAt,
      };
    },

    async flushTracking(): Promise<void> {
      await drainBuffers();
    },

    logGaze(sessionId: string, sample: GazeSample): void {
      gazeBuffer.push({ sessionId, sample });
      if (gazeBuffer.length > BUFFER_CAP) {
        gazeBuffer.shift();
        noteBufferOverflow();
      }
      scheduleFlush();
    },

    async getGazeSamples(sessionId: string, opts?: ReadOptions): Promise<GazeSample[]> {
      await drainBuffers();
      try {
        const payload = await request<{ rows: GazeSample[] }>(
          `/api/sessions/${encodeURIComponent(sessionId)}/gaze`,
        );
        return payload.rows;
      } catch (e) {
        if (opts?.strict) throw e;
        return [];
      }
    },

    logRecognizerEvent(sessionId: string, ev: RecognizerEventRow): void {
      recognizerBuffer.push({ sessionId, sample: ev });
      if (recognizerBuffer.length > BUFFER_CAP) {
        recognizerBuffer.shift();
        noteBufferOverflow();
      }
      scheduleFlush();
    },

    async getRecognizerEvents(sessionId: string, opts?: ReadOptions): Promise<RecognizerEventRow[]> {
      await drainBuffers();
      try {
        const payload = await request<{ rows: RecognizerEventRow[] }>(
          `/api/sessions/${encodeURIComponent(sessionId)}/recognizer`,
        );
        return payload.rows;
      } catch (e) {
        if (opts?.strict) throw e;
        return [];
      }
    },

    async logDataEntry(sessionId: string, event: DataEntryEvent): Promise<void> {
      try {
        await request('/api/data-entries', {
          method: 'POST',
          body: JSON.stringify({ sessionId, event }),
        });
      } catch {
        // Queue for automatic retry on the next flush / finaliseSession rather
        // than silently dropping primary-DV data-entry rows during a transient outage.
        pendingDataEntries.push({ sessionId, event });
        scheduleFlush();
      }
    },

    async logTaskInterval(sessionId: string, event: TaskIntervalEvent): Promise<void> {
      try {
        await request('/api/task-intervals', {
          method: 'POST',
          body: JSON.stringify({ sessionId, event }),
        });
      } catch {
        // Queue for automatic retry on the next flush / finaliseSession rather
        // than silently dropping callout/interval rows during a transient outage.
        pendingTaskIntervals.push({ sessionId, event });
        scheduleFlush();
      }
    },

    async submitAssessmentResult(sessionId: string, result: AssessmentResult): Promise<void> {
      await request('/api/assessments', {
        method: 'POST',
        body: JSON.stringify({ sessionId, result }),
      });
    },

    async finaliseSession(sessionId: string, summary: SessionSummary): Promise<void> {
      // A single drainBuffers() can return an already-in-flight drain whose row
      // snapshot predates the session's final samples, leaving the tail
      // unflushed before the summary PUT — so loop until the buffers that STOP
      // at end-of-run are empty. Tracking + pattern logging cease when the
      // scenario ends, so they converge. GAZE does NOT: WebGazer keeps running
      // across the session boundary (calibrate once, capture many trials), and
      // its sink keeps buffering until sessionIdRef clears — which only happens
      // after this resolves. Gating the loop on gazeBuffer therefore livelocks
      // and the summary PUT never fires (session reads back as outcome unknown,
      // no duration, no gazeAois). drainBuffers() above already flushed the gaze
      // buffered so far; any trailing gaze is picked up by the background flush
      // timer. 2026-05-24 fix. A failed POST throws out of drainBuffers (no
      // infinite loop).
      await drainBuffers();
      while (hasFinitePendingRows()) {
        await drainBuffers();
      }
      const loss = client.getTrackingLoss(sessionId);
      const summaryWithLoss = loss && loss.droppedFrames > 0 && summary.trackingLoss === undefined
        ? { ...summary, trackingLoss: loss }
        : summary;
      await request(`/api/sessions/${encodeURIComponent(sessionId)}/finalise`, {
        method: 'PUT',
        body: JSON.stringify({ summary: serialiseSummary(summaryWithLoss) }),
      });
    },

    async markOpenSessionsOrphaned(endedAt = new Date()): Promise<number> {
      try {
        const payload = await request<{ updated: number }>('/api/sessions/orphan-open', {
          method: 'POST',
          body: JSON.stringify({ endedAt: endedAt.toISOString() }),
        }, 'server_unavailable');
        return payload.updated;
      } catch {
        return 0;
      }
    },

    logPatternEntry(sessionId: string, input: PatternLogEntryInput): void {
      patternBuffer.push({
        sessionId,
        executionId: input.executionId,
        patternId: input.patternId,
        t: input.entry.t,
        kind: input.entry.kind,
        entry: input.entry,
      });
      if (patternBuffer.length > BUFFER_CAP) {
        patternBuffer.shift();
        noteBufferOverflow();
      }
      scheduleFlush();
    },

    async flushPatternLog(): Promise<void> {
      await drainBuffers();
    },

    async getSession(sessionId: string): Promise<SessionRow | undefined> {
      try {
        const payload = await request<{ row: unknown | null }>(
          `/api/sessions/${encodeURIComponent(sessionId)}`,
        );
        return payload.row ? reviveSession(payload.row) : undefined;
      } catch (err) {
        if (err instanceof ReviveError) throw err;
        return undefined;
      }
    },

    async listSessions(): Promise<SessionRow[]> {
      try {
        const payload = await request<{ rows: unknown[] }>('/api/sessions');
        return payload.rows.map(reviveSession);
      } catch (err) {
        if (err instanceof ReviveError) throw err;
        return [];
      }
    },

    async getDataEntries(sessionId: string, opts?: ReadOptions): Promise<DataEntryEvent[]> {
      try {
        const payload = await request<{ rows: DataEntryEvent[] }>(
          `/api/sessions/${encodeURIComponent(sessionId)}/data-entries`,
        );
        return payload.rows;
      } catch (e) {
        if (opts?.strict) throw e;
        return [];
      }
    },

    async getTaskIntervals(sessionId: string, opts?: ReadOptions): Promise<TaskIntervalEvent[]> {
      try {
        const payload = await request<{ rows: TaskIntervalEvent[] }>(
          `/api/sessions/${encodeURIComponent(sessionId)}/task-intervals`,
        );
        return payload.rows;
      } catch (e) {
        if (opts?.strict) throw e;
        return [];
      }
    },

    async getAssessmentResults(sessionId: string, opts?: ReadOptions): Promise<AssessmentResult[]> {
      try {
        const payload = await request<{ rows: AssessmentResult[] }>(
          `/api/sessions/${encodeURIComponent(sessionId)}/assessments`,
        );
        return payload.rows;
      } catch (e) {
        if (opts?.strict) throw e;
        return [];
      }
    },

    async getTrackingSamples(sessionId: string, opts?: ReadOptions): Promise<TrackingSample[]> {
      await drainBuffers();
      try {
        const payload = await request<{ rows: TrackingSample[] }>(
          `/api/sessions/${encodeURIComponent(sessionId)}/tracking`,
        );
        return payload.rows;
      } catch (e) {
        if (opts?.strict) throw e;
        return [];
      }
    },

    async queryLogEntries(filter: LogEntryFilter = {}): Promise<PatternLogEntryRow[]> {
      await drainBuffers();
      try {
        const search = new URLSearchParams();
        if (filter.sessionId !== undefined) search.set('sessionId', filter.sessionId);
        if (filter.patternId !== undefined) search.set('patternId', filter.patternId);
        if (filter.kind !== undefined) search.set('kind', filter.kind);
        if (filter.tFrom !== undefined) search.set('tFrom', String(filter.tFrom));
        if (filter.tTo !== undefined) search.set('tTo', String(filter.tTo));
        if (filter.limit !== undefined) search.set('limit', String(filter.limit));
        const suffix = search.size > 0 ? `?${search.toString()}` : '';
        const payload = await request<{ rows: PatternLogEntryRow[] }>(`/api/pattern-log${suffix}`);
        return payload.rows;
      } catch {
        return [];
      }
    },

    async listScenarios(): Promise<ScenarioRow[]> {
      try {
        const payload = await request<{ rows: unknown[] }>('/api/scenarios');
        return payload.rows.map(reviveScenario);
      } catch (err) {
        if (err instanceof ReviveError) throw err;
        return [];
      }
    },

    async getScenario(id: string): Promise<ScenarioRow | undefined> {
      try {
        const payload = await request<{ row: unknown | null }>(
          `/api/scenarios/${encodeURIComponent(id)}`,
        );
        return payload.row ? reviveScenario(payload.row) : undefined;
      } catch (err) {
        if (err instanceof ReviveError) throw err;
        return undefined;
      }
    },

    async saveScenario(params: GeneratedScenario): Promise<void> {
      try {
        await request(`/api/scenarios/${encodeURIComponent(params.id)}`, {
          method: 'PUT',
          body: JSON.stringify({ params }),
        });
      } catch {
        // Failure state is cached by request().
      }
    },

    async deleteScenario(id: string): Promise<void> {
      try {
        await request(`/api/scenarios/${encodeURIComponent(id)}`, { method: 'DELETE' });
      } catch {
        // Failure state is cached by request().
      }
    },

    async createExperimentRun(run: {
      id: string;
      participantId: string;
      modalityOrder: string[];
      trialSequence: TrialSlot[];
      createdAt: string;
    }): Promise<string> {
      await request('/api/experiment-runs', {
        method: 'POST',
        body: JSON.stringify({ run }),
      });
      return run.id;
    },

    async getExperimentRun(id: string): Promise<ExperimentRun | null> {
      const payload = await request<{ row: ExperimentRun | null }>(
        `/api/experiment-runs/${encodeURIComponent(id)}`,
      );
      return payload.row ?? null;
    },

    async updateExperimentRun(
      id: string,
      patch: {
        status?: ExperimentRunStatus;
        ranking?: ModalityRanking;
        completedAt?: string;
      },
    ): Promise<void> {
      await request(
        `/api/experiment-runs/${encodeURIComponent(id)}`,
        { method: 'PATCH', body: JSON.stringify(patch) },
        'request_failed',
        () => new ExperimentRunNotFoundError(id),
      );
    },

    async listInProgressExperimentRuns(): Promise<ExperimentRun[]> {
      const payload = await request<{ rows: ExperimentRun[] }>(
        '/api/experiment-runs?status=in_progress',
      );
      return payload.rows;
    },

    async _resetForTests(): Promise<void> {
      stopFlushTimer();
      trackingBuffer.length = 0;
      gazeBuffer.length = 0;
      recognizerBuffer.length = 0;
      patternBuffer.length = 0;
      pendingDataEntries.length = 0;
      pendingTaskIntervals.length = 0;
      flushInFlight = null;
      bufferOverflows = 0;
      lastOverflowWarnAt = 0;
      trackingLossBySession.clear();
      cachedStatus = {
        available: true,
        disabled: false,
        driver: 'local-sqlite-api',
      };
    },

    async _deleteDatabase(): Promise<void> {
      await client._resetForTests();
    },

    subscribePersistenceStatus(listener: PersistenceListener): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };

  if (typeof window !== 'undefined') {
    // Final flush + timer teardown on page teardown. `pagehide` covers the
    // mobile-Safari / bfcache case where `beforeunload` doesn't fire.
    const teardown = (): void => {
      void drainBuffers().catch(() => undefined);
      stopFlushTimer();
    };
    window.addEventListener('beforeunload', teardown);
    window.addEventListener('pagehide', teardown);
  }

  return client;
}

function readConfiguredBaseUrl(): string {
  try {
    return import.meta.env?.VITE_FLIDIS_API_BASE_URL ?? DEFAULT_API_BASE_URL;
  } catch {
    return DEFAULT_API_BASE_URL;
  }
}

function readConfiguredApiToken(): string | null {
  try {
    const token = import.meta.env?.VITE_FLIDIS_API_TOKEN;
    return typeof token === 'string' && token.trim() ? token.trim() : null;
  } catch {
    return null;
  }
}

function normaliseBaseUrl(url: string): string {
  return url.replace(/\/+$/, '');
}

/**
 * Sentinel error thrown when a server JSON row fails structural validation at
 * the revive boundary. Callers that catch-and-swallow network errors must
 * re-throw this so Invalid Date never propagates silently.
 */
class ReviveError extends Error {
  readonly isReviveError = true as const;
  constructor(message: string) {
    super(message);
    this.name = 'ReviveError';
  }
}

function reviveTimestamp(value: unknown, field: string, ctx: string): Date {
  if (value == null) {
    throw new ReviveError(`serverDbClient: ${ctx} missing "${field}"`);
  }
  const d = new Date(value as string | number);
  if (Number.isNaN(d.getTime())) {
    throw new ReviveError(`serverDbClient: ${ctx} has invalid "${field}": ${String(value)}`);
  }
  return d;
}

function reviveSession(value: unknown): SessionRow {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) {
    throw new ReviveError(`serverDbClient: malformed session row (expected object, got ${value === null ? 'null' : typeof value})`);
  }
  const row = value as Record<string, unknown>;
  const summary = row['summary'] as Record<string, unknown> | undefined;
  return {
    ...(row as unknown as SessionRow),
    createdAt: reviveTimestamp(row['createdAt'], 'createdAt', 'session row'),
    summary: summary
      ? {
          ...(summary as unknown as NonNullable<SessionRow['summary']>),
          endedAt: reviveTimestamp(summary['endedAt'], 'summary.endedAt', 'session row'),
        }
      : undefined,
  };
}

function reviveScenario(value: unknown): ScenarioRow {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) {
    throw new ReviveError(`serverDbClient: malformed scenario row (expected object, got ${value === null ? 'null' : typeof value})`);
  }
  const row = value as Record<string, unknown>;
  return {
    ...(row as unknown as ScenarioRow),
    createdAt: reviveTimestamp(row['createdAt'], 'createdAt', 'scenario row'),
    lastModifiedAt: reviveTimestamp(row['lastModifiedAt'], 'lastModifiedAt', 'scenario row'),
  };
}

function serialiseSummary(summary: SessionSummary): SessionSummary {
  return {
    ...summary,
    endedAt: summary.endedAt instanceof Date ? summary.endedAt : new Date(summary.endedAt),
  };
}

