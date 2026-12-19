/**
 * useSessionLifecycle
 * ────────────────────
 * Owns the session-end orchestration for PFDHost:
 *   - DB session creation (startDBSession) + participant auto-start wiring
 *   - handleSessionChange / handleStart / handleAbandon / handleSessionEnd / handleTrackingSample
 *   - The single-owner engine-outcome finalise effect (ADR 0011)
 *   - The unmount cleanup effect
 *
 * Extracted from PFDHost.tsx as a pure behavior-preserving move.
 * No logic or timing was changed — only references to moved symbols were
 * redirected through the `deps` parameter.
 */

import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { DB, type TrackingSample, type SessionSummary } from '../../../utils/db';
import { useParticipantAutoStart } from '../../../hooks/useParticipantAutoStart';
import { readControlPanelSide } from './useControlPanelSide';
import { clearSessionIdIfStillCurrent } from '../PFDHost';
import { normalisePrimaryTask } from '../../../sim/primaryControl';
import { getGazeStatus } from '../../../utils/gaze/gazeSource';
import { evaluateTrackingLoss, type TrackingLossSummary } from '../../../utils/trackingLossPolicy';
import type { SessionConfig } from '../SessionBar';
import type { ScenarioEngineResult } from '../../../hooks/useScenarioEngine';
import { useFlightPhysics } from '../../../hooks/useFlightPhysics';
import type { ModalityDef } from '../modalities';
import type { Scenario, GeneratedScenario } from '../../../scenarios/types';
import type { GazeSession } from './useGazeSession';
import type { LogPersistence } from './useLogPersistence';
import type { PostSessionFlow } from './usePostSessionFlow';
import type { AssessmentConfig } from '../../../assessments/types';

export interface SessionLifecycle {
  handleSessionChange: (config: SessionConfig) => Promise<void>;
  handleStart: () => Promise<void>;
  handleAbandon: () => void;
  handleSessionEnd: (summary: SessionSummary) => Promise<void>;
  handleTrackingSample: (sample: TrackingSample) => void;
  sessionStartError: string | null;
  /** Non-null while the current/last run was voided for tracking-data loss
   *  (ADR 0029). PFDHost renders it as a red alarm banner. Cleared on the
   *  next handleStart. */
  trackingLossAlarm: TrackingLossSummary | null;
}

export interface SessionLifecycleDeps {
  engine: ScenarioEngineResult;
  physics: ReturnType<typeof useFlightPhysics>;
  modality: ModalityDef;
  scenarios: Scenario[];
  sessionConfig: SessionConfig;
  setSessionConfig: (c: SessionConfig) => void;
  sessionIdRef: MutableRefObject<string | null>;
  latestRefs: {
    rmse:  MutableRefObject<number>;
    nrmse: MutableRefObject<number>;
    pitch: MutableRefObject<number>;
    roll:  MutableRefObject<number>;
    ecs:   MutableRefObject<number>;
  };
  timeElapsedRef: MutableRefObject<number>;
  gazeAoisRef: GazeSession['gazeAoisRef'];
  getGazeOutcome: GazeSession['getGazeOutcome'];
  resetGazeForNewSession: GazeSession['resetForNewSession'];
  flushNow: LogPersistence['flushNow'];
  setPendingAbortReason: LogPersistence['setPendingAbortReason'];
  logSource: LogPersistence['logSource'];
  startPostSession: PostSessionFlow['startPostSession'];
  resetModalitySlots: () => void;
  /**
   * Driven mode (experiment runner) override for the post-session assessment
   * battery. When present, the finalise effect uses THIS set for both
   * `hasAssessments` and the `assessments` passed to `startPostSession`,
   * instead of deriving them from the scenario's own `assessments` field.
   * Per-trial battery is runner-supplied (TLX+MRQ) regardless of what the
   * scenario declares; usability is block-level now. Undefined in the
   * non-driven path (no behavior change). An EMPTY array is meaningful:
   * "this trial has no per-trial assessments" (checklist runs directly).
   */
  assessmentsOverride?: AssessmentConfig[];
}

export function useSessionLifecycle(deps: SessionLifecycleDeps): SessionLifecycle {
  const {
    engine,
    physics,
    modality,
    scenarios,
    sessionConfig,
    setSessionConfig,
    sessionIdRef,
    latestRefs,
    gazeAoisRef,
    getGazeOutcome,
    resetGazeForNewSession,
    flushNow,
    setPendingAbortReason,
    logSource,
    startPostSession,
    resetModalitySlots,
  } = deps;

  // ── Internal bookkeeping refs ──────────────────────────────────────────────
  // Session ids the engine-outcome effect has already terminally finalised
  // (completed / abandoned). The unmount cleanup consults this so it never
  // re-finalises a session that already reached a terminal outcome — without
  // it, a completed session whose async finalise hasn't yet cleared
  // sessionIdRef gets clobbered to `abandoned` by the unmount path. Baseline
  // sessions (no post-run assessment modal to keep the host mounted) are the
  // common trigger: the participant moves on before the slow tracking-buffer
  // drain in the completed-finalise resolves. 2026-05-23 fix.
  const terminallyFinalisedRef = useRef<Set<string>>(new Set());
  const startInFlightRef = useRef(false);

  // Per ADR 0011, finaliseSession is owned by the engine-outcome effect
  // below (single write site). The primary-task hook fires `onSessionEnd`
  // when its tracking sample stream stops; we stash that summary in a ref
  // for the outcome effect to merge with the outcome + abandon-reason.
  const pendingSummaryRef = useRef<SessionSummary | null>(null);

  // Session ids voided for tracking-data loss (ADR 0029). Written by
  // handleTrackingSample when the loss account crosses the void threshold;
  // read by the outcome effect to rewrite outcome → 'voided_data_loss'.
  // A Set (not a single id) so a voided session can never be confused with
  // a successor created by an immediate re-run. Grows at most one entry per
  // run for the page lifetime; lab sessions are O(tens) — never pruned,
  // matching trackingLossBySession in serverDbClient.ts.
  const voidedSessionsRef = useRef<Set<string>>(new Set());
  const [trackingLossAlarm, setTrackingLossAlarm] = useState<TrackingLossSummary | null>(null);

  const [sessionStartError, setSessionStartError] = useState<string | null>(null);

  // ── Lifecycle helpers ──────────────────────────────────────────────────────

  const fullReset = useCallback(async () => {
    engine.reset();
    physics.resetPhysics();
    latestRefs.rmse.current  = 0;
    latestRefs.nrmse.current = 0;
    latestRefs.pitch.current = 0;
    latestRefs.roll.current  = 0;
    latestRefs.ecs.current   = 0;
    resetModalitySlots();
  // intentionally not depending on engine/physics — they're stable for the
  // lifetime of this component
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const startDBSession = useCallback(async (config: SessionConfig, pidOverride?: string) => {
    if (!config.scenarioId) return;
    const scenario = scenarios.find(s => s.id === config.scenarioId) ?? null;
    if (!scenario) return;
    // SessionConfig.participantId is the canonical source (entered in
    // SessionBar's PID field); pidOverride remains for legacy callers
    // (e.g. participant-window URL params).
    const pid = pidOverride ?? config.participantId?.trim() ?? undefined;
    const primaryTask = (scenario as GeneratedScenario).primaryTask
      ? normalisePrimaryTask((scenario as GeneratedScenario).primaryTask)
      : null;
    const id = await DB.createSession({
      sessionType:      scenario.scenarioType,
      interactionStyle: modality.interactionStyle,
      primaryTaskId:    primaryTask?.kind,
      scenarioId:       config.scenarioId,
      scenarioName:     scenario.name,
      participantId:    pid,
      disturbancePreset: (scenario as GeneratedScenario).disturbance?.preset,
      runId:            config.runId,
      trialIndex:       config.trialIndex,
      // Read at creation time from the localStorage source of truth so the
      // recorded side matches exactly what was rendered for this trial.
      controlPanelSide: readControlPanelSide(),
    });
    sessionIdRef.current = id;
  }, [scenarios, modality.interactionStyle]);

  useParticipantAutoStart({
    scenarios,
    sessionIdRef,
    setSessionConfig,
  });

  const handleSessionChange = useCallback(async (config: SessionConfig) => {
    // Don't create the DB session here — every SessionBar change (typing
    // a PID character, switching scenarios) would otherwise spawn a
    // sessions-row + drift the count. handleStart owns DB session
    // creation now (lazy "create if missing" path landed 2026-05-21).
    // Only the structural reset + config update happen on change.
    const scenarioChanged = config.scenarioId !== sessionConfig.scenarioId;
    if (scenarioChanged) await fullReset();
    setSessionStartError(null);
    setSessionConfig(config);
  }, [fullReset, sessionConfig.scenarioId]);

  const handleStart = useCallback(async () => {
    setTrackingLossAlarm(null);
    resetGazeForNewSession();
    if (startInFlightRef.current) return;
    startInFlightRef.current = true;
    // Re-running the same scenario without re-picking it from the dropdown
    // leaves sessionIdRef.current === null (the prior session's finalise
    // promise nulled it). Without a fresh session, DB.logTracking +
    // DB.logDataEntry guard out and the trial records nothing. Create
    // one on the fly so "click Start again" produces a real session.
    // 2026-05-21 fix.
    try {
      if (!sessionIdRef.current && sessionConfig.scenarioId) {
        await startDBSession(sessionConfig);
      }
      if (!sessionIdRef.current) {
        setSessionStartError('A durable database session could not be created.');
        return;
      }
      setSessionStartError(null);
      engine.start();
    } catch (err) {
      setSessionStartError(
        err instanceof Error
          ? err.message
          : 'A durable database session could not be created.',
      );
    } finally {
      startInFlightRef.current = false;
    }
  }, [engine, sessionConfig, startDBSession]);

  // `engine` is a fresh object literal every render (useScenarioEngine builds
  // its return object inline), and engine.abandon itself is a useCallback on
  // [isRunning] — neither is referentially stable. handleTrackingSample feeds
  // the RAF frame loop (it is a dep of usePrimaryControlTask's frame-loop
  // effect) and MUST stay referentially stable, or every identity change
  // cancels and restarts the loop, resetting its time/metric accumulators.
  // Route the abort through a ref kept current by effect instead of depending
  // on engine.
  const engineAbandonRef = useRef(engine.abandon);
  useEffect(() => { engineAbandonRef.current = engine.abandon; }, [engine.abandon]);

  const handleAbandon = useCallback(() => {
    // Mark the continuous-window abort as a user reset so the metric row
    // is labelled correctly. The engine flips outcome → 'abandoned' which
    // the completion effect picks up to finalise the session.
    setPendingAbortReason('user_reset');
    engine.abandon('user_abandon');
  }, [engine, setPendingAbortReason]);

  const handleTrackingSample = useCallback((sample: TrackingSample) => {
    latestRefs.rmse.current  = sample.rmse;
    latestRefs.nrmse.current = sample.nrmse;
    latestRefs.pitch.current = sample.pitch;
    latestRefs.roll.current  = sample.roll;
    latestRefs.ecs.current   = sample.ecs;
    const sid = sessionIdRef.current;
    if (!sid) return;
    DB.logTracking(sid, sample);
    // Tracking-loss void guard (spec 2026-06-10, ADR 0029): ≥1% of attempted
    // frames dropped ⇒ the session is unusable for analysis. Abort once,
    // loudly, mid-run — the researcher re-runs the cell now instead of
    // discovering the hole at export. Guarded by voidedSessionsRef so the
    // abort + alarm fire exactly once per session even though samples keep
    // arriving until the engine winds down.
    if (voidedSessionsRef.current.has(sid)) return;
    const loss = DB.getTrackingLoss(sid);
    if (evaluateTrackingLoss(loss) === 'void') {
      voidedSessionsRef.current.add(sid);
      setTrackingLossAlarm(loss);
      setPendingAbortReason('data_loss');
      engineAbandonRef.current('data_loss');
    }
  // setPendingAbortReason is a stable useCallback ([] deps) from
  // useLogPersistence, so this callback keeps a single identity for the
  // component's lifetime.
  }, [setPendingAbortReason]);

  const handleSessionEnd = useCallback(async (summary: SessionSummary) => {
    pendingSummaryRef.current = summary;
    await DB.flushTracking();
  }, []);

  // ── Active scenario (needed by the finalise effect) ────────────────────────
  // We resolve it here the same way PFDHost did — from the live dep array.
  // The effect closes over `activeGenScenario` from the render where
  // engine.outcome became non-null, which is the correct semantic.
  const ALL_SCENARIOS = scenarios;
  const activeGenScenario = (
    (ALL_SCENARIOS.find(s => s.id === sessionConfig.scenarioId) ?? null) as GeneratedScenario | null
  );

  // Single owner of `finaliseSession` per ADR 0011. The engine's outcome
  // transition is the canonical "this run ended" signal; this effect
  // merges the metric summary the primary-task hook stashed (if any)
  // with the outcome + reason, writes once, and clears the session id.
  useEffect(() => {
    if (engine.outcome === null) return;
    const gs = activeGenScenario;
    const capturedSessionId = sessionIdRef.current;

    // Task-boundary janitor: an entry still awaiting when the run ends is
    // `incomplete` (slow/abandoned, not timed-out). Close it and flush the
    // terminal row BEFORE fullReset() clears the interpreter log.
    if (capturedSessionId && logSource) {
      logSource.markIncomplete(engine.timeElapsed);
      flushNow();
    }

    // Driven mode overrides the scenario's own assessment set with the
    // runner-supplied per-trial battery. `assessmentsOverride === undefined`
    // ⇒ non-driven path (unchanged: derive from gs.assessments). An override
    // is read off `deps` so the effect (deps: [engine.outcome]) always sees
    // the current render's value rather than a stale closure.
    const assessmentSet: AssessmentConfig[] =
      deps.assessmentsOverride !== undefined
        ? deps.assessmentsOverride
        : (gs?.assessments ?? []);

    const hasAssessments =
      engine.outcome === 'completed' && !!(assessmentSet.length && capturedSessionId);

    let finalised: Promise<unknown> = Promise.resolve();
    if (capturedSessionId) {
      // Mark terminally finalised SYNCHRONOUSLY so the unmount cleanup can't
      // race ahead and overwrite this run's outcome (e.g. 'completed' →
      // 'abandoned') while the finalise below is still draining the tracking
      // buffer. See terminallyFinalisedRef declaration. 2026-05-23 fix.
      terminallyFinalisedRef.current.add(capturedSessionId);
      const baseSummary: SessionSummary = pendingSummaryRef.current ?? {
        endedAt:   new Date(),
        durationS: engine.timeElapsed,
      };
      const { source: gazeSource, lost: gazeLost } = getGazeOutcome();
      // A session voided for tracking loss (ADR 0029) ends via
      // engine.abandon('data_loss'), so engine.outcome reads 'abandoned';
      // rewrite it to the dedicated terminal outcome here, at the single
      // finalise site, so /results and the export label it correctly.
      const voided = capturedSessionId !== null && voidedSessionsRef.current.has(capturedSessionId);
      finalised = DB.finaliseSession(capturedSessionId, {
        ...baseSummary,
        outcome:       voided ? 'voided_data_loss' : engine.outcome,
        abandonReason: voided ? 'data_loss'
                      : engine.outcome === 'abandoned' ? 'user_abandon' : undefined,
        gazeAois:      gazeAoisRef.current ?? undefined,
        gazeSource:    gazeSource ?? undefined,
        gazeLostDuringSession: gazeLost || undefined,
      }).then(() => {
        // Only clear if the user hasn't already started another session in
        // the meantime — without this guard, the late-resolving promise
        // would clobber the new session's id (which startDBSession or
        // handleStart had assigned synchronously after the user re-ran).
        // 2026-05-21 fix for "second trial silently records nothing."
        clearSessionIdIfStillCurrent(sessionIdRef, capturedSessionId);
        pendingSummaryRef.current = null;
      }).catch(() => undefined);
    }

    const { source: gazeSourceCtx, lost: gazeLostCtx } = getGazeOutcome();

    // fullReset starts immediately (in parallel with finalise), but the
    // post-session flow — whose runCaptureChecklist → persistCaptureReport
    // reads the row via DB.getSession — must NOT begin until the finalise PUT
    // has durably written the summary. Otherwise persistCaptureReport reads a
    // summary-less row and silently drops summary.captureReport (production
    // finaliseSession is an un-awaited PUT that getSession does not wait for).
    // Gate startPostSession on BOTH the finalise resolving AND the reset done.
    Promise.all([finalised, fullReset()]).then(() => {
      if (hasAssessments) {
        startPostSession({
          sessionId:           capturedSessionId ?? '',
          gazeSource:          gazeSourceCtx,
          gazeLost:            gazeLostCtx,
          expectedAssessments: assessmentSet.length,
          hasAssessments:      true,
          assessments:         assessmentSet,
        });
      } else if (engine.outcome === 'completed') {
        startPostSession({
          sessionId:           capturedSessionId ?? '',
          gazeSource:          gazeSourceCtx,
          gazeLost:            gazeLostCtx,
          expectedAssessments: assessmentSet.length,
          hasAssessments:      false,
          assessments:         [],
        });
      }
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine.outcome]);

  // ── Unmount cleanup: end any in-flight session ─────────────────────────────
  //
  // Route changes (switching modalities, navigating to /results or
  // /scenarios) unmount the entire PFDHost tree. Dev-server HMR can also
  // trigger this cleanup; treating that as `host_unmount` is intentional
  // because the live React tree really did disappear mid-session.
  // Without this cleanup, a session that's still running when the user
  // switches interfaces
  // would be left orphaned in persistence — sessionIdRef discarded with no
  // DB.finaliseSession call, no abandon reason, no terminal outcome.
  // The boot-time orphan resolver would catch it on next reload, but
  // the row stays in `outcome: null` purgatory until then.
  //
  // Fire-and-forget finalise: the cleanup can't await, but DB.finaliseSession
  // is idempotent (upserts on session id) and the buffered tracking +
  // pattern-log entries get drained before the upsert resolves. If the
  // promise loses to a page reload, the boot-time orphan handler picks
  // it up. 2026-05-21 fix.
  useEffect(() => {
    return () => {
      const sid = sessionIdRef.current;
      if (!sid) return;
      // A session that already reached a terminal engine outcome
      // (completed / abandoned) is being finalised by the outcome effect.
      // Re-finalising here would clobber that outcome with 'abandoned' —
      // the "completed session records as incomplete" bug. Skip it.
      if (terminallyFinalisedRef.current.has(sid)) return;
      // A session voided for tracking loss (ADR 0029) whose engine outcome
      // hasn't landed yet must keep its voided_data_loss record — finalising
      // it as 'abandoned'/'host_unmount' here would silently destroy the
      // void marker. Preserve the voided outcome instead.
      const voided = voidedSessionsRef.current.has(sid);
      const summary: SessionSummary = pendingSummaryRef.current ?? {
        endedAt:   new Date(),
        durationS: deps.timeElapsedRef.current,
      };
      void DB.finaliseSession(sid, {
        ...summary,
        outcome:       voided ? 'voided_data_loss' : 'abandoned',
        abandonReason: voided ? 'data_loss' : 'host_unmount',
        gazeAois:      gazeAoisRef.current ?? undefined,
        // Read the live store (this cleanup closes over a stale render's gazeStatus).
        gazeSource:    getGazeStatus().source ?? undefined,
        gazeLostDuringSession: getGazeOutcome().lost || undefined,
      }).catch(() => undefined);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return {
    handleSessionChange,
    handleStart,
    handleAbandon,
    handleSessionEnd,
    handleTrackingSample,
    sessionStartError,
    trackingLossAlarm,
  };
}

