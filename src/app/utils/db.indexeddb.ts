/**
 * DB — IndexedDB-backed persistence (Sprint 003).
 *
 * NOTE: This adapter is TEST-ONLY. It is active when `MODE === 'test'`
 * (using `fake-indexeddb` for cheap, in-process isolation). Production
 * runtime persistence uses `serverDbClient.ts` (fetch-backed against the
 * local SQLite API). The routing between adapters is in `db.ts` per
 * ADR 0022 (`docs/adr/0022-local-sqlite-persistence.md`).
 *
 * Replaces the Sprint 0 in-memory stub (see [ADR 0002](../../../docs/adr/0002-stubbed-backend-boundary.md))
 * with real IndexedDB persistence per [ADR 0006](../../../docs/adr/0006-indexeddb-persistence.md).
 * The 8-method public surface is unchanged — every existing caller in
 * PFDHost, modalities, and the scenario engine keeps working without
 * edits. See [docs/persistence.md](../../../docs/platform/reference/persistence.md) for the
 * full schema, async semantics, and the interpreter→DB pipeline.
 *
 * High-volume writes (`logTracking`, `logPatternEntry`) are
 * synchronous in signature; they push onto an in-memory buffer that a
 * setInterval-driven flush drains into IDB every 250 ms. Low-volume
 * writes (`logDataEntry`, `logTaskInterval`, `submitAssessmentResult`,
 * `finaliseSession`) await their IDB transaction directly.
 *
 * Failure mode: best-effort. If IDB open fails, persistence is disabled
 * for the page lifetime and the module logs a console warning. Runtime
 * calls still resolve so the active session can continue, but writes are
 * not durable and read helpers return empty/undefined results.
 */

import type { SessionType, GeneratedScenario } from '../scenarios/types';
import type { AssessmentResult } from '../assessments/types';
import type { LogEntry } from '../spec/interpreter/log';
import type { PrimaryTaskKind, TrackingPhase } from '../sim/primaryControl';
import {
  openDb, rwTx, roTx, reqDone, getAllFromIndex,
  DEFAULT_DB_NAME, DEFAULT_DB_VERSION,
} from './idb';
import type { CaptureReport } from './captureReport';
import type { TrackingLossSummary } from './trackingLossPolicy';
import { isDev } from './env';
import type { ExperimentRun, ExperimentRunStatus, ModalityRanking, TrialSlot } from '../experiment/experimentRun';
import type { RecognizerEvent } from '../hooks/useHandsFreeSpeech';

/**
 * Thrown by `updateExperimentRun` when the targeted run id does not exist.
 * Carry-forward parity with the server PATCH 404: a patch against a missing
 * run is a routing error, not a no-op, so it must surface (the ranking /
 * completion stamp would otherwise be silently lost).
 */
export class ExperimentRunNotFoundError extends Error {
  constructor(public readonly id: string) {
    super(`Experiment run not found: ${id}`);
    this.name = 'ExperimentRunNotFoundError';
  }
}

// ── Public types (mirror v1; preserved for Sprint 0 compat) ────────────────

export type InteractionStyle =
  | 'multi-slider'
  | 'single-slider'
  | 'keypad'
  | 'speech'
  | 'hands-free'
  | 'direct'
  | 'physical-keypad';

/**
 * Options for the session-complete checklist read helpers (4d). `strict: true`
 * asks the read to SURFACE an underlying failure (throw) instead of swallowing
 * it to `[]`, so the integrity checklist can distinguish a failed read from a
 * genuinely-empty source. The IndexedDB adapter's reads already reject on error
 * (that natural rejection IS strict), so the flag is accepted-and-ignored here;
 * it is honoured by the production fetch-backed serverDbClient.
 */
export interface ReadOptions {
  strict?: boolean;
}

export interface CreateSessionParams {
  participantId?:    string;
  sessionLabel?:     string;
  sessionType:       SessionType;
  interactionStyle:  InteractionStyle;
  primaryTaskId?:    PrimaryTaskKind;
  scenarioId?:       string;
  scenarioName?:     string;
  disturbancePreset?: string;
  runId?:            string;
  trialIndex?:       number;
  /**
   * Which side the control panel was rendered on for this session (handedness;
   * see useControlPanelSide). Recorded as an analysis covariate: panel side
   * occludes part of the PFD, so it affects the primary-task DVs and must be
   * verifiable (held constant within a participant) and balanceable across
   * participants. Absent on pre-2026-06-30 sessions ⇒ treat as 'right' (the
   * legacy fixed layout). Stored inside params_json, queryable via json_extract.
   */
  controlPanelSide?: 'left' | 'right';
}

export interface TrackingSample {
  t:              number;
  /** Inter-frame interval (s) for this frame — persisted so time-weighted
   *  metrics (RMSE, stick RMS, ΔRMSE) can be recomputed faithfully offline
   *  under frame-rate jitter, not just frame-count-averaged. */
  dt:             number;
  primaryTaskId?: string;
  taskPhase?:     TrackingPhase;
  pitch:          number;
  roll:           number;
  targetPitch:    number;
  targetRoll:     number;
  pitchError:     number;
  rollError:      number;
  rmse:           number;
  nrmse:          number;
  userDx:         number;
  userDy:         number;
  stickX:         number;
  stickY:         number;
  disturbancePitchRate?: number;
  disturbanceRollRate?:  number;
  controlEffort:  number;
  ecs:            number;
  dcContrib:          number;
  ceContrib:          number;
  ecsDcSumTotal:      number;
  ecsCeSumTotal:      number;
  fadeFactor:         number;
  accumulatorsActive: number;
  holdProgressS?:     number;
  holdComplete?:      boolean;
  trackingStatus: 'running' | 'paused' | 'stopped';
  isAuto:         boolean;
  sensitivity:    number;
}

/**
 * One webcam-gaze estimate (WebGazer). `x`/`y` are screen-pixel coordinates of
 * the predicted point of regard; `t` is the session-relative clock (shared with
 * TrackingSample.t / task intervals so gaze joins to callout windows). No video
 * is ever stored — only these derived coordinates. See
 * [docs/scoping/webgazer-gaze-tracking.md](../../../docs/scoping/webgazer-gaze-tracking.md).
 */
export interface GazeSample {
  t: number;
  x: number;
  y: number;
  /** Optional model confidence / quality proxy in [0,1] when available. */
  confidence?: number;
  /** Presence/track validity (Tobii). WebGazer omits it; absent means valid. */
  valid?: boolean;
  /** Head pose (Tobii) — log-only movement covariate. */
  headPose?: { yaw: number; pitch: number; roll: number };
  /** Viewport size (px) at capture, so the gaze frame is self-describing
   *  (handles window resizes; lets the results view normalise to the screen). */
  vw?: number;
  vh?: number;
}

/**
 * One recognizer lifecycle event from the hands-free speech pipeline (bench
 * recognizer telemetry). `t` is the session-relative clock (shared with
 * TrackingSample.t / GazeSample.t), the rest mirrors `RecognizerEvent` from
 * `useHandsFreeSpeech` — kept as a flattened `{t} & RecognizerEvent` rather
 * than a nested `sample`, per the persistence-layer contract Task 3 consumes.
 */
export type RecognizerEventRow = { t: number } & RecognizerEvent;

export interface DataEntryEvent {
  tModeSelect:      number;
  tEntryStart?:     number;
  tConfirm?:        number;
  tFeedback?:       number;
  mode:             string;
  valueBefore:      number;
  valueEntered:     number;
  valueAfter:       number;
  isValid:          boolean;
  isConfirmed:      boolean;
  timeToEntryMs?:   number;
  timeToConfirmMs?: number;
  rmseAtEntry?:     number;
  rmseAtConfirm?:   number;
  pitchAtConfirm?:  number;
  rollAtConfirm?:   number;
  inputMethod?:     InteractionStyle;
  cancelReason?:    'explicit_cancel';
}

/**
 * One on-screen area-of-interest rectangle, captured live from the rendered PFD
 * layout and stored as fractions of the viewport [0,1]. The session view is a
 * centred, letter-boxed, responsive box, so AOI coordinates can't be pinned
 * statically — they're measured at runtime (PFDHost) in the same coordinate
 * frame WebGazer reports gaze in. Fractions so they scale into whatever px frame
 * a session's gaze samples were recorded at.
 */
export interface GazeAoi {
  label: string; x: number; y: number; w: number; h: number;
  /** Two-level taxonomy (2026-06-19). Absent = coarse (back-compat). */
  level?: 'coarse' | 'fine';
  /** Coarse parent for a fine AOI, e.g. 'PFD' | 'Control panel'. Absent for coarse. */
  parent?: string;
}

export interface SessionSummary {
  endedAt:              Date;
  durationS:            number;
  rmseMean?:            number;
  /** McRuer stick RMS (ADR 0023) — the "Control Effort" headline. */
  stickRms?:            number;
  /** McRuer stick energy Σ‖u‖²·dt (ADR 0023). */
  stickEnergy?:         number;
  /** @deprecated legacy ∫‖u‖dt — kept for back-compat / legacy export column. */
  controlEffortTotal?:  number;
  /** @deprecated legacy ECS — superseded by CCF/DRR (derive-on-read). */
  ecsFinal?:            number;
  ecsDcSum?:            number;
  ecsCeSum?:            number;
  disturbanceOnsetT?:   number;
  nrmseFinal?:          number | null;
  /**
   * Lifecycle outcome per ADR 0011. `completed` = scenario reached its
   * `task_duration` naturally; `abandoned` = user ended it early via
   * the engine's `abandon()`; `orphaned` = page unloaded mid-run;
   * `voided_data_loss` = tracking-loss policy void, ADR 0029.
   * `/results` filters to `completed` by default.
   * `superseded` = manually retired by the researcher during data curation
   * (written by hand in the database, never by code).
   */
  outcome?:             'completed' | 'abandoned' | 'orphaned' | 'voided_data_loss' | 'superseded';
  /** Reason supplied to `abandon()`, when outcome === 'abandoned'. */
  abandonReason?:       string;
  /**
   * Tracking-sample loss account injected by the persistence client at
   * finalise when any frames were dropped (spec 2026-06-10, ADR 0029).
   * `voided_data_loss` outcome ⇔ fraction ≥ 1% (TRACKING_LOSS_VOID_FRACTION).
   */
  trackingLoss?:        TrackingLossSummary;
  /**
   * On-screen area-of-interest rectangles (viewport fractions) measured live
   * from the rendered layout for this session, so /results can bin gaze into
   * PFD-vs-control-panel dwell per callout without guessing the centred,
   * letter-boxed layout. Optional — present when a PFD view rendered.
   */
  gazeAois?:            GazeAoi[];
  /** Which gaze source recorded this session (4b). Absent if gaze was off. */
  gazeSource?:            'tobii' | 'webcam';
  /** True if the Tobii bridge connection was lost at any point during the run
   *  (4b) — the 4d session-complete checklist surfaces this. */
  gazeLostDuringSession?: boolean;
  /** Per-source data-integrity report (4d), attached after the session
   *  finalises + assessments complete. Opaque JSON → no migration. */
  captureReport?:         CaptureReport;
}

export type TaskIntervalEventType =
  | 'callout_issued'
  | 'callout_response'
  | 'callout_expired'
  | 'resolver_auto'
  | 'resolver_manual'
  | 'sensitivity_change'
  | 'disturbance_profile';

export interface TaskIntervalEvent {
  t:             number;
  eventType:     TaskIntervalEventType;
  calloutId?:    string;
  value?:        string;
  expectedValue?: number;
  observedValue?: number;
  valueMatches?: boolean;
  rmseAtEvent?:  number;
  pitchAtEvent?: number;
  rollAtEvent?:  number;
}

/**
 * One row in the `pattern_log_entries` store — Sprint 003's queryable
 * representation of every interpreter LogEntry. See
 * docs/platform/reference/persistence.md §2.6.
 */
export interface PatternLogEntryInput {
  executionId: string;
  patternId:   string;
  entry:       LogEntry;
}

/** Filter for `queryLogEntries`. See docs/platform/reference/persistence.md §5.4. */
export interface LogEntryFilter {
  sessionId?: string;
  patternId?: string;
  kind?:      LogEntry['kind'];
  tFrom?:     number;
  tTo?:       number;
  limit?:     number;
}

/** Result row from queryLogEntries — denormalised columns + the raw entry. */
export interface PatternLogEntryRow {
  id:          number;
  sessionId:   string;
  executionId: string;
  patternId:   string;
  t:           number;
  kind:        LogEntry['kind'];
  entry:       LogEntry;
}

export interface SessionRow {
  id:        string;
  createdAt: Date;
  params:    CreateSessionParams;
  summary?:  SessionSummary;
}

/**
 * Row in the `scenarios` store (Sprint 007 Ticket 02, ADR 0011).
 * Scenarios are authored via `/scenarios` UI or imported, then persisted
 * in IDB. Empty databases stay empty until a researcher creates content.
 */
export interface ScenarioRow {
  id:             string;
  createdAt:      Date;
  lastModifiedAt: Date;
  params:         GeneratedScenario;
}

export interface PersistenceStatus {
  /** True unless the active persistence layer failed for this page lifetime. */
  available: boolean;
  /** Mirrors `!available` for call sites that read more naturally this way. */
  disabled:  boolean;
  /** Present when persistence was disabled after a storage open/request failure. */
  reason?:   'indexeddb_open_failed' | 'server_unavailable' | 'request_failed';
  driver?:   string;
  databasePath?: string;
  schemaVersion?: number;
  expectedSchemaVersion?: number;
  counts?: Record<string, number>;
  /**
   * Count of buffered high-volume rows (tracking + pattern-log) dropped
   * because the in-memory buffer hit its cap before a flush drained it.
   * Non-zero means some samples at the start of a stalled window were lost;
   * the failure UI should surface it. 0 / absent under normal operation.
   */
  bufferOverflows?: number;
}

// ── Stores + schema ─────────────────────────────────────────────────────────

const STORE = {
  sessions:             'sessions',
  trackingSamples:      'tracking_samples',
  dataEntries:          'data_entries',
  taskIntervals:        'task_intervals',
  assessments:          'assessments',
  patternLogEntries:    'pattern_log_entries',
  scenarios:            'scenarios',
  gazeSamples:          'gaze_samples',
  experimentRuns:       'experimentRuns',
  recognizerEvents:     'recognizer_events',
} as const;

const ALL_STORES = Object.values(STORE);

function applyMigrations(db: IDBDatabase, oldVersion: number, _newVersion: number): void {
  if (oldVersion < 1) {
    // ── sessions ────────────────────────────────────────────────────
    const sessions = db.createObjectStore(STORE.sessions, { keyPath: 'id' });
    sessions.createIndex('createdAt', 'createdAt');
    sessions.createIndex('scenarioId', 'params.scenarioId');

    // ── tracking_samples ───────────────────────────────────────────
    const tracking = db.createObjectStore(STORE.trackingSamples, { keyPath: 'id', autoIncrement: true });
    tracking.createIndex('sessionId', 'sessionId');
    tracking.createIndex('sessionId_t', ['sessionId', 'sample.t']);

    // ── data_entries ────────────────────────────────────────────────
    const dataEntries = db.createObjectStore(STORE.dataEntries, { keyPath: 'id', autoIncrement: true });
    dataEntries.createIndex('sessionId', 'sessionId');
    dataEntries.createIndex('sessionId_tConfirm', ['sessionId', 'event.tConfirm']);

    // ── task_intervals ──────────────────────────────────────────────
    const taskIntervals = db.createObjectStore(STORE.taskIntervals, { keyPath: 'id', autoIncrement: true });
    taskIntervals.createIndex('sessionId', 'sessionId');
    taskIntervals.createIndex('sessionId_t', ['sessionId', 'event.t']);

    // ── assessments ─────────────────────────────────────────────────
    const assessments = db.createObjectStore(STORE.assessments, { keyPath: 'id', autoIncrement: true });
    assessments.createIndex('sessionId', 'sessionId');

    // ── pattern_log_entries ─────────────────────────────────────────
    const patternLog = db.createObjectStore(STORE.patternLogEntries, { keyPath: 'id', autoIncrement: true });
    patternLog.createIndex('sessionId', 'sessionId');
    patternLog.createIndex('executionId', 'executionId');
    patternLog.createIndex('kind', 'kind');
    patternLog.createIndex('sessionId_t', ['sessionId', 't']);
    patternLog.createIndex('patternId_kind', ['patternId', 'kind']);
  }
  if (oldVersion < 2) {
    // ── scenarios (Sprint 007 Ticket 02, ADR 0011) ──────────────────
    // Authored/imported scenarios persisted here so /scenarios can edit
    // and list them without code changes.
    const scenarios = db.createObjectStore(STORE.scenarios, { keyPath: 'id' });
    scenarios.createIndex('scenarioType',   'params.scenarioType');
    scenarios.createIndex('lastModifiedAt', 'lastModifiedAt');
  }
  if (oldVersion < 3) {
    // ── gaze_samples (WebGazer feature sprint) ──────────────────────
    const gaze = db.createObjectStore(STORE.gazeSamples, { keyPath: 'id', autoIncrement: true });
    gaze.createIndex('sessionId', 'sessionId');
    gaze.createIndex('sessionId_t', ['sessionId', 'sample.t']);
  }
  if (oldVersion < 4) {
    // ── experimentRuns (Plan 1 Task 6) ──────────────────────────────
    // Full ExperimentRun records keyed by id. Unindexed; runs are small
    // in volume at study scale, so listInProgressExperimentRuns filters
    // in-process via getAll() + JS .filter().
    db.createObjectStore(STORE.experimentRuns, { keyPath: 'id' });
  }
  if (oldVersion < 5) {
    // ── recognizer_events (bench recognizer telemetry) ──────────────
    const recognizerEvents = db.createObjectStore(STORE.recognizerEvents, { keyPath: 'id', autoIncrement: true });
    recognizerEvents.createIndex('sessionId', 'sessionId');
    recognizerEvents.createIndex('sessionId_t', ['sessionId', 'sample.t']);
  }
  // Future migrations slot in here as `if (oldVersion < N) { ... }` blocks.
}

// ── Connection state ────────────────────────────────────────────────────────

interface DbInternalState {
  dbName:      string;
  dbVersion:   number;
  /** Resolved when the database is ready (or rejected if open failed). */
  ready:       Promise<IDBDatabase> | null;
  /** Cached open connection. Lazily initialised. */
  conn:        IDBDatabase | null;
  /** Set to true after openDb rejects; subsequent calls bypass IDB. */
  failed:      boolean;
  /** Stable reason for the page-lifetime failure state, if any. */
  failureReason: PersistenceStatus['reason'] | null;
}

let state: DbInternalState = createInternalState();

function createInternalState(): DbInternalState {
  return {
    dbName:    DEFAULT_DB_NAME,
    dbVersion: DEFAULT_DB_VERSION,
    ready:     null,
    conn:      null,
    failed:    false,
    failureReason: null,
  };
}

async function ensureOpen(): Promise<IDBDatabase | null> {
  if (state.failed) return null;
  if (state.conn)   return state.conn;
  if (state.ready) {
    try { return await state.ready; } catch { return null; }
  }
  state.ready = openDb({
    name:    state.dbName,
    version: state.dbVersion,
    upgrade: applyMigrations,
  }).then(db => {
    state.conn = db;
    return db;
  }).catch(err => {
    state.failed = true;
    state.failureReason = 'indexeddb_open_failed';
    state.ready  = null;
    console.warn('[DB] IndexedDB open failed; persistence disabled for this session', err);
    throw err;
  });
  try { return await state.ready; } catch { return null; }
}

// ── In-memory buffer + flush loop ───────────────────────────────────────────

const BUFFER_CAP = 5_000;
const FLUSH_INTERVAL_MS = 250;

interface TrackingBufferEntry   { sessionId: string; sample: TrackingSample }
interface GazeBufferEntry       { sessionId: string; sample: GazeSample }
interface RecognizerBufferEntry { sessionId: string; sample: RecognizerEventRow }
interface PatternBufferEntry  {
  sessionId:   string;
  executionId: string;
  patternId:   string;
  t:           number;
  kind:        LogEntry['kind'];
  entry:       LogEntry;
}

const trackingBuffer:   TrackingBufferEntry[]   = [];
const gazeBuffer:       GazeBufferEntry[]       = [];
const recognizerBuffer: RecognizerBufferEntry[] = [];
const patternBuffer:    PatternBufferEntry[]    = [];

let flushTimerId: number | null = null;
/**
 * The currently-running drain, or null if idle. A PROMISE (not a boolean) so a
 * concurrent caller can `await` the in-flight drain instead of skipping it.
 * Set synchronously at the top of `drainBuffers` so the in-flight state is
 * observable before the first `await` — closing the race where an awaited
 * caller (flushTracking / getTrackingSamples / finaliseSession) slipped past a
 * boolean guard that was only set after `await ensureOpen()`.
 */
let flushInFlight: Promise<void> | null = null;

function scheduleFlush(): void {
  if (flushTimerId !== null) return;
  if (typeof window === 'undefined') return;
  flushTimerId = window.setInterval(() => { void drainBuffers(); }, FLUSH_INTERVAL_MS);
}

function stopFlushTimer(): void {
  if (flushTimerId !== null && typeof window !== 'undefined') {
    window.clearInterval(flushTimerId);
    flushTimerId = null;
  }
}

/**
 * One pass: splice the three buffers and write the snapshot to IDB. Rows
 * buffered AFTER the splice are handled by the next pass in `drainBuffers`'s
 * loop. Returns true if it wrote anything (i.e. there was work to do).
 */
async function drainOnce(): Promise<boolean> {
  if (
    trackingBuffer.length === 0 && patternBuffer.length === 0 &&
    gazeBuffer.length === 0 && recognizerBuffer.length === 0
  ) return false;
  const db = await ensureOpen();
  if (!db) {
    // Open failed — drop buffered rows; persistence is disabled.
    trackingBuffer.length   = 0;
    patternBuffer.length    = 0;
    gazeBuffer.length       = 0;
    recognizerBuffer.length = 0;
    return false;
  }
  const trackingDrain   = trackingBuffer.splice(0, trackingBuffer.length);
  const gazeDrain       = gazeBuffer.splice(0, gazeBuffer.length);
  const recognizerDrain = recognizerBuffer.splice(0, recognizerBuffer.length);
  const patternDrain    = patternBuffer.splice(0, patternBuffer.length);
  const writes: Promise<unknown>[] = [];
  if (trackingDrain.length > 0) {
    writes.push(rwTx(db, STORE.trackingSamples, tx => {
      const store = tx.objectStore(STORE.trackingSamples);
      for (const entry of trackingDrain) store.add(entry);
    }));
  }
  if (gazeDrain.length > 0) {
    writes.push(rwTx(db, STORE.gazeSamples, tx => {
      const store = tx.objectStore(STORE.gazeSamples);
      for (const entry of gazeDrain) store.add(entry);
    }));
  }
  if (recognizerDrain.length > 0) {
    writes.push(rwTx(db, STORE.recognizerEvents, tx => {
      const store = tx.objectStore(STORE.recognizerEvents);
      for (const entry of recognizerDrain) store.add(entry);
    }));
  }
  if (patternDrain.length > 0) {
    writes.push(rwTx(db, STORE.patternLogEntries, tx => {
      const store = tx.objectStore(STORE.patternLogEntries);
      for (const row of patternDrain) store.add(row);
    }));
  }
  await Promise.all(writes);
  return true;
}

/**
 * Flush the high-volume buffers to IDB and resolve only once they are empty.
 *
 * Concurrency contract (mirrors serverDbClient.drainBuffers):
 *  - If a drain is already running, `await` it rather than skipping — so an
 *    awaited caller never returns before the buffer it cares about is persisted.
 *  - After awaiting an in-flight drain, run a FRESH drain so rows that were
 *    buffered *during* that drain are also written (the in-flight snapshot
 *    predates them).
 *  - `flushInFlight` is set synchronously before the first `await`, so two
 *    callers in the same tick share one drain chain — no double-splice / double
 *    -insert.
 *  - Loops until all three buffers are empty, so on resolution the buffer is
 *    fully drained (logTracking/logGaze/logPatternEntry are synchronous, so
 *    no new rows can be appended between the empty-check and resolution within
 *    a single awaited call).
 */
function drainBuffers(): Promise<void> {
  // Chain onto any in-flight drain: the new drain starts only after the
  // current one settles, then catches whatever was buffered meanwhile.
  const prior = flushInFlight ?? Promise.resolve();
  const next = prior.then(async () => {
    try {
      // Loop until empty: each pass writes a snapshot; rows buffered during a
      // pass are caught by the following pass. drainOnce returns false when
      // there is nothing left (or persistence is disabled / buffers dropped).
      while (await drainOnce()) { /* keep draining */ }
    } catch (err) {
      console.warn('[DB] flush failed', err);
    }
  }).finally(() => {
    // Only clear the marker if no later drain chained on after us.
    if (flushInFlight === next) flushInFlight = null;
  });
  flushInFlight = next;
  return next;
}

// ── Public API ──────────────────────────────────────────────────────────────

export const DB = {
  /**
   * Create a new session row. Resolves to the assigned session id.
   * Persistence is best-effort: if IDB open fails, a synthetic id is
   * still returned so the running session continues to function.
   */
  async createSession(params: CreateSessionParams): Promise<string> {
    const id = newId();
    scheduleFlush();
    const db = await ensureOpen();
    if (!db) return id;
    try {
      await rwTx(db, STORE.sessions, tx => {
        tx.objectStore(STORE.sessions).put({
          id,
          createdAt: new Date(),
          params,
        } satisfies SessionRow);
      });
      // Log non-identifying fields only — participantId / sessionLabel are PII
      // and a dev build with import.meta.env.DEV=true would otherwise print
      // them to a shared researcher-workstation console.
      if (isDev()) console.debug('[DB] createSession', id, {
        sessionType: params.sessionType,
        interactionStyle: params.interactionStyle,
        scenarioId: params.scenarioId,
      });
    } catch (err) {
      console.warn('[DB] createSession failed', err);
    }
    return id;
  },

  /**
   * Returns the current page-lifetime persistence state without forcing
   * an IndexedDB open. Call after a DB operation if the UI needs to warn
   * that the active session is running without durable storage.
   */
  getPersistenceStatus(): PersistenceStatus {
    if (!state.failed) return { available: true, disabled: false };
    return {
      available: false,
      disabled:  true,
      reason:    state.failureReason ?? 'indexeddb_open_failed',
    };
  },

  /** High-volume sync write. Buffered + batch-flushed. */
  logTracking(sessionId: string, sample: TrackingSample): void {
    trackingBuffer.push({ sessionId, sample });
    if (trackingBuffer.length > BUFFER_CAP) trackingBuffer.shift();
    scheduleFlush();
  },

  getTrackingLoss(_sessionId: string): TrackingLossSummary | null {
    // null ⇒ no loss to report (this path has no bounded buffer; nothing can
    // drop). NOTE: the server client instead returns a non-null account with
    // droppedFrames: 0 for a tracked-but-lossless session — consumers must not
    // use null vs non-null to distinguish "no activity" from "no drops".
    return null;
  },

  /** Drain the tracking buffer to IDB. */
  async flushTracking(): Promise<void> {
    await drainBuffers();
  },

  /** High-volume sync write — one webcam-gaze sample, buffered + batch-flushed. */
  logGaze(sessionId: string, sample: GazeSample): void {
    gazeBuffer.push({ sessionId, sample });
    if (gazeBuffer.length > BUFFER_CAP) gazeBuffer.shift();
    scheduleFlush();
  },

  async getGazeSamples(sessionId: string, _opts?: ReadOptions): Promise<GazeSample[]> {
    await drainBuffers();
    const db = await ensureOpen();
    if (!db) return [];
    return roTx(db, STORE.gazeSamples, async tx => {
      const rows = await getAllFromIndex<{ sessionId: string; sample: GazeSample }>(
        tx.objectStore(STORE.gazeSamples), 'sessionId', sessionId,
      );
      return rows.map(r => r.sample);
    });
  },

  /** High-volume sync write — one recognizer lifecycle event, buffered + batch-flushed. */
  logRecognizerEvent(sessionId: string, sample: RecognizerEventRow): void {
    recognizerBuffer.push({ sessionId, sample });
    if (recognizerBuffer.length > BUFFER_CAP) recognizerBuffer.shift();
    scheduleFlush();
  },

  async getRecognizerEvents(sessionId: string, _opts?: ReadOptions): Promise<RecognizerEventRow[]> {
    await drainBuffers();
    const db = await ensureOpen();
    if (!db) return [];
    return roTx(db, STORE.recognizerEvents, async tx => {
      const rows = await getAllFromIndex<{ sessionId: string; sample: RecognizerEventRow }>(
        tx.objectStore(STORE.recognizerEvents), 'sessionId', sessionId,
      );
      return rows.map(r => r.sample);
    });
  },

  async logDataEntry(sessionId: string, event: DataEntryEvent): Promise<void> {
    const db = await ensureOpen();
    if (!db) return;
    try {
      await rwTx(db, STORE.dataEntries, tx => {
        tx.objectStore(STORE.dataEntries).add({ sessionId, event });
      });
      if (isDev()) console.debug('[DB] logDataEntry', sessionId, event);
    } catch (err) {
      console.warn('[DB] logDataEntry failed', err);
    }
  },

  async logTaskInterval(sessionId: string, event: TaskIntervalEvent): Promise<void> {
    const db = await ensureOpen();
    if (!db) return;
    try {
      await rwTx(db, STORE.taskIntervals, tx => {
        tx.objectStore(STORE.taskIntervals).add({ sessionId, event });
      });
    } catch (err) {
      console.warn('[DB] logTaskInterval failed', err);
    }
  },

  async submitAssessmentResult(sessionId: string, result: AssessmentResult): Promise<void> {
    const db = await ensureOpen();
    if (!db) throw new Error('Persistence is disabled; assessment result was not saved.');
    try {
      await rwTx(db, STORE.assessments, tx => {
        tx.objectStore(STORE.assessments).add({ sessionId, result });
      });
      if (isDev()) console.debug('[DB] submitAssessmentResult', sessionId, result);
    } catch (err) {
      console.warn('[DB] submitAssessmentResult failed', err);
      throw err;
    }
  },

  async finaliseSession(sessionId: string, summary: SessionSummary): Promise<void> {
    await drainBuffers();
    const db = await ensureOpen();
    if (!db) return;
    try {
      await rwTx(db, STORE.sessions, async tx => {
        const store = tx.objectStore(STORE.sessions);
        const existing = await reqDone<SessionRow | undefined>(store.get(sessionId));
        if (!existing) return;
        store.put({ ...existing, summary });
      });
      if (isDev()) console.debug('[DB] finaliseSession', sessionId, summary);
    } catch (err) {
      console.warn('[DB] finaliseSession failed', err);
    }
  },

  /**
   * Startup recovery for sessions that were created but never finalised,
   * usually because the page reloaded or crashed while a trial was active.
   * Rows that already have a summary are terminal and left untouched.
   */
  async markOpenSessionsOrphaned(endedAt = new Date()): Promise<number> {
    const db = await ensureOpen();
    if (!db) return 0;
    try {
      let updated = 0;
      await rwTx(db, STORE.sessions, async tx => {
        const store = tx.objectStore(STORE.sessions);
        const rows = await reqDone<SessionRow[]>(store.getAll() as IDBRequest<SessionRow[]>);
        for (const row of rows) {
          if (row.summary) continue;
          const createdAt = row.createdAt instanceof Date ? row.createdAt : new Date(row.createdAt);
          const durationS = Math.max(0, (endedAt.getTime() - createdAt.getTime()) / 1000);
          store.put({
            ...row,
            summary: {
              endedAt,
              durationS,
              outcome: 'orphaned',
            },
          } satisfies SessionRow);
          updated += 1;
        }
      });
      if (updated > 0 && isDev()) console.debug('[DB] markOpenSessionsOrphaned', updated);
      return updated;
    } catch (err) {
      console.warn('[DB] markOpenSessionsOrphaned failed', err);
      return 0;
    }
  },

  /**
   * High-volume sync write — appends one LogEntry to the
   * `pattern_log_entries` store via the same batch-flush pipeline as
   * `logTracking`. Sprint 003 Ticket 02 wires this into PFDHost.
   */
  logPatternEntry(sessionId: string, input: PatternLogEntryInput): void {
    patternBuffer.push({
      sessionId,
      executionId: input.executionId,
      patternId:   input.patternId,
      t:           input.entry.t,
      kind:        input.entry.kind,
      entry:       input.entry,
    });
    if (patternBuffer.length > BUFFER_CAP) patternBuffer.shift();
    scheduleFlush();
  },

  /** Drain only the pattern_log_entries buffer. */
  async flushPatternLog(): Promise<void> {
    await drainBuffers();
  },

  // ── Read helpers (Sprint 003 / metrics view) ──────────────────────

  /**
   * Read a session row by id. Returns `undefined` if not found OR if
   * persistence is disabled (open failed). Useful for tests + the
   * metrics view's session picker.
   */
  async getSession(sessionId: string): Promise<SessionRow | undefined> {
    const db = await ensureOpen();
    if (!db) return undefined;
    return roTx(db, STORE.sessions, async tx => {
      return reqDone<SessionRow | undefined>(tx.objectStore(STORE.sessions).get(sessionId));
    });
  },

  /** List every known session, newest-first by createdAt. */
  async listSessions(): Promise<SessionRow[]> {
    const db = await ensureOpen();
    if (!db) return [];
    return roTx(db, STORE.sessions, async tx => {
      const rows = await reqDone<SessionRow[]>(
        tx.objectStore(STORE.sessions).getAll() as IDBRequest<SessionRow[]>,
      );
      return rows.sort((a, b) => +b.createdAt - +a.createdAt);
    });
  },

  /**
   * Pull all data-entry rows for one session. Used by the metrics view
   * to correlate interpreter executions with the modality-side
   * confirmed/abandoned record.
   */
  async getDataEntries(sessionId: string, _opts?: ReadOptions): Promise<DataEntryEvent[]> {
    const db = await ensureOpen();
    if (!db) return [];
    return roTx(db, STORE.dataEntries, async tx => {
      const rows = await getAllFromIndex<{ sessionId: string; event: DataEntryEvent }>(
        tx.objectStore(STORE.dataEntries), 'sessionId', sessionId,
      );
      return rows.map(r => r.event);
    });
  },

  /** Pull all task-interval rows for one session, ordered by scenario time. */
  async getTaskIntervals(sessionId: string, _opts?: ReadOptions): Promise<TaskIntervalEvent[]> {
    const db = await ensureOpen();
    if (!db) return [];
    return roTx(db, STORE.taskIntervals, async tx => {
      const rows = await getAllFromIndex<{ sessionId: string; event: TaskIntervalEvent }>(
        tx.objectStore(STORE.taskIntervals),
        'sessionId_t',
        IDBKeyRange.bound([sessionId, MIN_INDEXEDDB_NUMBER], [sessionId, MAX_INDEXEDDB_NUMBER]),
      );
      return rows.map(r => r.event);
    });
  },

  /** Pull all assessment result rows for one session. */
  async getAssessmentResults(sessionId: string, _opts?: ReadOptions): Promise<AssessmentResult[]> {
    const db = await ensureOpen();
    if (!db) return [];
    return roTx(db, STORE.assessments, async tx => {
      const rows = await getAllFromIndex<{ sessionId: string; result: AssessmentResult }>(
        tx.objectStore(STORE.assessments), 'sessionId', sessionId,
      );
      return rows.map(r => r.result);
    });
  },

  /**
   * Pull all tracking samples for one session. Buffered rows are
   * flushed first so the returned array is current as of call time.
   */
  async getTrackingSamples(sessionId: string, _opts?: ReadOptions): Promise<TrackingSample[]> {
    await drainBuffers();
    const db = await ensureOpen();
    if (!db) return [];
    return roTx(db, STORE.trackingSamples, async tx => {
      const rows = await getAllFromIndex<{ sessionId: string; sample: TrackingSample }>(
        tx.objectStore(STORE.trackingSamples), 'sessionId', sessionId,
      );
      return rows.map(r => r.sample);
    });
  },

  /**
   * The /results view's primary read path. Filters by any combination
   * of `sessionId`, `patternId`, `kind`, `tFrom`, `tTo`, and `limit`.
   * The index strategy in
   * docs/platform/reference/persistence.md §2.6 means most filters hit one index;
   * post-fetch JS narrows further if multiple keys are provided.
   */
  async queryLogEntries(filter: LogEntryFilter = {}): Promise<PatternLogEntryRow[]> {
    await drainBuffers();
    const db = await ensureOpen();
    if (!db) return [];
    return roTx(db, STORE.patternLogEntries, async tx => {
      const store = tx.objectStore(STORE.patternLogEntries);

      // Pick the most-selective indexed path available.
      let rows: PatternLogEntryRow[];
      if (filter.sessionId && (filter.tFrom !== undefined || filter.tTo !== undefined)) {
        rows = await getAllFromIndex<PatternLogEntryRow>(
          store,
          'sessionId_t',
          IDBKeyRange.bound(
            [filter.sessionId, filter.tFrom ?? MIN_INDEXEDDB_NUMBER],
            [filter.sessionId, filter.tTo ?? MAX_INDEXEDDB_NUMBER],
          ),
        );
      } else if (filter.patternId && filter.kind) {
        rows = await getAllFromIndex<PatternLogEntryRow>(
          store, 'patternId_kind', [filter.patternId, filter.kind],
        );
      } else if (filter.sessionId) {
        rows = await getAllFromIndex<PatternLogEntryRow>(store, 'sessionId', filter.sessionId);
      } else if (filter.kind) {
        rows = await getAllFromIndex<PatternLogEntryRow>(store, 'kind', filter.kind);
      } else if (filter.patternId) {
        // No single index by patternId alone; fall back to scan-and-filter.
        rows = await reqDone<PatternLogEntryRow[]>(store.getAll() as IDBRequest<PatternLogEntryRow[]>);
      } else {
        rows = await reqDone<PatternLogEntryRow[]>(store.getAll() as IDBRequest<PatternLogEntryRow[]>);
      }

      // Narrow if multiple keys were given.
      const filtered = rows.filter(r =>
        (filter.sessionId === undefined || r.sessionId === filter.sessionId) &&
        (filter.patternId === undefined || r.patternId === filter.patternId) &&
        (filter.kind      === undefined || r.kind      === filter.kind) &&
        (filter.tFrom     === undefined || r.t         >= filter.tFrom) &&
        (filter.tTo       === undefined || r.t         <= filter.tTo),
      );
      return applyQueryLimit(filtered, filter.limit);
    });
  },

  // ── Scenarios (Sprint 007 Ticket 02, ADR 0011) ────────────────────

  /**
   * List every persisted scenario, newest-first by `lastModifiedAt`.
   * Returns an empty array if persistence is disabled (open failed).
   */
  async listScenarios(): Promise<ScenarioRow[]> {
    const db = await ensureOpen();
    if (!db) return [];
    return roTx(db, STORE.scenarios, async tx => {
      const rows = await reqDone<ScenarioRow[]>(
        tx.objectStore(STORE.scenarios).getAll() as IDBRequest<ScenarioRow[]>,
      );
      return rows.sort((a, b) => +b.lastModifiedAt - +a.lastModifiedAt);
    });
  },

  async getScenario(id: string): Promise<ScenarioRow | undefined> {
    const db = await ensureOpen();
    if (!db) return undefined;
    return roTx(db, STORE.scenarios, async tx =>
      reqDone<ScenarioRow | undefined>(tx.objectStore(STORE.scenarios).get(id)),
    );
  },

  /**
   * Upsert a scenario. If a row with the same `id` exists, `createdAt`
   * is preserved and `lastModifiedAt` is bumped; otherwise both
   * timestamps land at `now`.
   */
  async saveScenario(params: GeneratedScenario): Promise<void> {
    const db = await ensureOpen();
    if (!db) return;
    const now = new Date();
    try {
      await rwTx(db, STORE.scenarios, async tx => {
        const store = tx.objectStore(STORE.scenarios);
        const existing = await reqDone<ScenarioRow | undefined>(store.get(params.id));
        store.put({
          id:             params.id,
          createdAt:      existing?.createdAt ?? now,
          lastModifiedAt: now,
          params,
        } satisfies ScenarioRow);
      });
      if (isDev()) console.debug('[DB] saveScenario', params.id);
    } catch (err) {
      console.warn('[DB] saveScenario failed', err);
    }
  },

  async deleteScenario(id: string): Promise<void> {
    const db = await ensureOpen();
    if (!db) return;
    try {
      await rwTx(db, STORE.scenarios, tx => {
        tx.objectStore(STORE.scenarios).delete(id);
      });
      if (isDev()) console.debug('[DB] deleteScenario', id);
    } catch (err) {
      console.warn('[DB] deleteScenario failed', err);
    }
  },

  // ── Experiment runs (Plan 1 Task 6) ──────────────────────────────

  /**
   * Persist a new experiment run. Stores the full ExperimentRun record
   * keyed by `id` with `status:'in_progress'`, `ranking:null`, and
   * `completedAt:null`. Resolves to the supplied `id`.
   */
  async createExperimentRun(run: {
    id: string;
    participantId: string;
    modalityOrder: string[];
    trialSequence: TrialSlot[];
    createdAt: string;
  }): Promise<string> {
    const db = await ensureOpen();
    if (!db) return run.id;
    const record: ExperimentRun = {
      id:            run.id,
      participantId: run.participantId,
      status:        'in_progress',
      modalityOrder: run.modalityOrder,
      trialSequence: run.trialSequence,
      ranking:       null,
      createdAt:     run.createdAt,
      completedAt:   null,
    };
    try {
      await rwTx(db, STORE.experimentRuns, tx => {
        tx.objectStore(STORE.experimentRuns).put(record);
      });
      if (isDev()) console.debug('[DB] createExperimentRun', run.id);
    } catch (err) {
      console.warn('[DB] createExperimentRun failed', err);
    }
    return run.id;
  },

  /** Read a run by id. Returns null if not found or persistence disabled. */
  async getExperimentRun(id: string): Promise<ExperimentRun | null> {
    const db = await ensureOpen();
    if (!db) return null;
    return roTx(db, STORE.experimentRuns, async tx => {
      const result = await reqDone<ExperimentRun | undefined>(
        tx.objectStore(STORE.experimentRuns).get(id),
      );
      return result ?? null;
    });
  },

  /**
   * Merge patch fields into an existing run. Reads the current record,
   * applies the supplied subset of fields, and writes it back. No-op if
   * the run does not exist or persistence is disabled.
   */
  async updateExperimentRun(
    id: string,
    patch: {
      status?:      ExperimentRunStatus;
      ranking?:     ModalityRanking;
      completedAt?: string;
    },
  ): Promise<void> {
    const db = await ensureOpen();
    if (!db) return;
    // Carry-forward: fail closed on an unknown run id (mirrors the server PATCH
    // 404). A missing record means the caller targeted the wrong run — silently
    // dropping the update would lose the ranking / completion stamp. Surface it.
    await rwTx(db, STORE.experimentRuns, async tx => {
      const store = tx.objectStore(STORE.experimentRuns);
      const existing = await reqDone<ExperimentRun | undefined>(store.get(id));
      if (!existing) {
        throw new ExperimentRunNotFoundError(id);
      }
      store.put({ ...existing, ...patch });
    });
    if (isDev()) console.debug('[DB] updateExperimentRun', id, patch);
  },

  /** List all runs whose status is 'in_progress', ordered by createdAt descending (newest first). */
  async listInProgressExperimentRuns(): Promise<ExperimentRun[]> {
    const db = await ensureOpen();
    if (!db) return [];
    return roTx(db, STORE.experimentRuns, async tx => {
      const rows = await reqDone<ExperimentRun[]>(
        tx.objectStore(STORE.experimentRuns).getAll() as IDBRequest<ExperimentRun[]>,
      );
      return rows
        .filter(r => r.status === 'in_progress')
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    });
  },

  // ── Test / dev helpers ────────────────────────────────────────────

  /**
   * Test helper: override the database name + version, drop existing
   * connection, and force re-open on next call. Vitest's setup uses
   * fake-indexeddb so this is safe within tests.
   */
  async _resetForTests(opts: { name?: string; version?: number } = {}): Promise<void> {
    if (state.conn) state.conn.close();
    stopFlushTimer();
    flushInFlight = null;
    trackingBuffer.length   = 0;
    gazeBuffer.length       = 0;
    recognizerBuffer.length = 0;
    patternBuffer.length    = 0;
    state = createInternalState();
    state.dbName    = opts.name    ?? state.dbName;
    state.dbVersion = opts.version ?? state.dbVersion;
  },

  /** Test helper: delete the underlying database. */
  async _deleteDatabase(name = DEFAULT_DB_NAME): Promise<void> {
    if (state.conn) { state.conn.close(); state.conn = null; }
    stopFlushTimer();
    flushInFlight = null;
    trackingBuffer.length   = 0;
    gazeBuffer.length       = 0;
    recognizerBuffer.length = 0;
    patternBuffer.length    = 0;
    state.ready = null;
    state.failed = false;
    state.failureReason = null;
    if (typeof indexedDB === 'undefined') return;
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.deleteDatabase(name);
      req.onsuccess = () => resolve();
      req.onerror   = () => reject(req.error);
      req.onblocked = () => reject(new Error('deleteDatabase blocked'));
    });
  },
};

// ── Utilities ───────────────────────────────────────────────────────────────

const MIN_INDEXEDDB_NUMBER = -Number.MAX_VALUE;
const MAX_INDEXEDDB_NUMBER = Number.MAX_VALUE;

let nextId = 1;
function newId(): string {
  return `local-${nextId++}-${Date.now().toString(36)}`;
}

function applyQueryLimit<T>(rows: T[], limit?: number): T[] {
  if (limit === undefined || !Number.isFinite(limit) || limit < 0) return rows;
  return rows.slice(0, Math.floor(limit));
}


// ── beforeunload best-effort flush ──────────────────────────────────────────

if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', () => {
    // IDB transactions can't be awaited inside beforeunload reliably;
    // we kick the drain and hope for the best. The next page load
    // recovers whatever made it through.
    void drainBuffers();
  });
}
