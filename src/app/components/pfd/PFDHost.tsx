/**
 * PFDHost
 * ────────
 * Owns the scaffolding that every PFD modality shares:
 *   - useFlightPhysics → flightData, targets, setTarget, plant API
 *   - useScenarioEngine → timer, callouts, instructions, tracking lifecycle
 *   - DB session lifecycle (createSession on scenario change, finaliseSession on stop)
 *   - SessionBar, PrimaryFlightDisplay, AssessmentOverlay layout
 *   - Default `activeTargets` derivation from flightData ↔ targets diff
 *
 * The active modality (Slider, Keypad, etc.) only renders its control panel
 * and pushes "staging" overlays + tape handlers + an optional SessionBar slot
 * via the helpers on `HostContext`.
 *
 * Adding a new modality: create a control component implementing
 * `(props: ModalityProps) => JSX.Element`, register it in `modalities/index.ts`,
 * and link to /pfd/<id>. No PFDHost changes required.
 */

import React, { useEffect, useRef, useState, useCallback } from 'react';
import { useLogPersistence } from './hooks/useLogPersistence';
import { useGazeSession, gazeStampFromTick } from './hooks/useGazeSession';
import { usePostSessionFlow } from './hooks/usePostSessionFlow';
import { useParticipantMode } from './hooks/useParticipantMode';
import { useBenchTelemetry } from './hooks/useBenchTelemetry';
import { useControlPanelSide } from './hooks/useControlPanelSide';
import { useSessionLifecycle } from './hooks/useSessionLifecycle';
import * as S from '../../styles';
import { PrimaryFlightDisplay, FlightData, ActiveTargets, StagedValues, TapeId } from './PrimaryFlightDisplay';
import { SessionBar, SessionConfig, gazeDotClass } from './SessionBar';
import { TobiiIcon } from '../gaze/TobiiIcon';
import { Webcam } from 'lucide-react';
import { useFlightPhysics, FlightTargets } from '../../hooks/useFlightPhysics';
import { useScenarioEngine, ActiveCallout } from '../../hooks/useScenarioEngine';
import { useScenarios } from '../../hooks/useScenarios';
import { useResearcherBroadcast } from '../../hooks/useResearcherBroadcast';
import { DB, DataEntryEvent, InteractionStyle, GazeAoi } from '../../utils/db';
import { resetGazeStatus } from '../../utils/gaze/gazeSource';
import { isGazeRunning } from '../../utils/gaze/gazeAdapter';
import { SessionCompleteChecklist } from './SessionCompleteChecklist';
import { GazeCalibrator } from '../gaze/GazeCalibrator';
import { AssessmentOverlay } from '../assessments/AssessmentOverlay';
import type { Scenario, GeneratedScenario } from '../../scenarios/types';
import type { AssessmentConfig } from '../../assessments/types';
import type { ModalityDef } from './modalities';
import { ExecutionLogPanel } from '../../spec/interpreter';
import type { LogEntry } from '../../spec/interpreter';

const INITIAL_FLIGHT: FlightData = {
  pitch: 0, roll: 0, airspeed: 200, altitude: 10000, heading: 360, vsi: 0,
};

// ── Modality contract ──────────────────────────────────────────────────────

export interface TapeHandlers {
  onTapeClick?: (tape: TapeId) => void;
  onTapeDrag?:  (tape: TapeId, deltaPixels: number) => void;
}

export interface HostContext {
  // Physics
  flightData: FlightData;
  targets:    FlightTargets;
  setTarget:  (mode: keyof FlightTargets, value: number) => void;

  // Scenario engine
  timeElapsed:  number;
  /** Whether a scenario is currently ticking. Replaces the pre-ADR-0011 `isPlaying`. */
  isRunning:    boolean;
  activeCallout: ActiveCallout | null;
  currentInstruction: string | null;

  /**
   * Stable getter that returns the current session-relative scenario
   * time in seconds. Pass this as `now` to `useInterpreter` so the
   * interpreter log's `t` field is session-relative (rather than
   * wall-clock Unix epoch) and `execution_commit.durationMs` is
   * measured against scenario time — which freezes when the scenario
   * pauses, the right semantic for a research instrument.
   *
   * Returns 0 outside an active scenario (modality mounted but no
   * session started); the interpreter handles that gracefully — no
   * timer fires while the clock isn't ticking.
   */
  getTimeElapsed: () => number;

  // Active scenario (for modality-specific config like wakeWord)
  activeScenario: GeneratedScenario | null;

  // Refs read by helpers (and directly by simulator-coupled logging when it lands)
  sessionIdRef:   React.MutableRefObject<string | null>;
  latestRmseRef:  React.MutableRefObject<number>;
  latestPitchRef: React.MutableRefObject<number>;
  latestRollRef:  React.MutableRefObject<number>;

  /**
   * Convenience helper: persist a confirmed/abandoned data entry.
   * The host fills in `inputMethod`, the modality supplies the rest.
   */
  logDataEntry: (event: Omit<DataEntryEvent, 'inputMethod'>) => void;

  /** Log a callout_response if the active callout's param and value match. */
  logCalloutResponse: (param: 'IAS' | 'ALT' | 'HDG' | 'VS', value?: number) => void;

  /**
   * Tell the host which axes are "actively staged" by the modality.
   * Merged with the host's own physics-difference detection (true if
   * either side flags the axis active).
   */
  setStagingMask: (mask: Partial<ActiveTargets>) => void;

  /** Tell the host which staged values to overlay on the PFD tapes (Direct, etc.) */
  setStagedValues: (values: StagedValues | undefined) => void;

  /** Tell the host to forward tape pointer events to the modality (Direct). */
  registerTapeHandlers: (handlers: TapeHandlers | undefined) => void;

  /** Render extra controls into the SessionBar (e.g. Slider's multi/single toggle). */
  setSessionBarExtra: (node: React.ReactNode) => void;

  /** Reset hook called by the host's fullReset. Modality clears its local state. */
  registerOnReset: (fn: () => void) => void;

  /**
   * Bench recognizer telemetry flag (localStorage `flidis.benchTelemetry`).
   * When true, modalities that emit recognizer events (currently
   * HandsFreeControls) should wire `onRecognizerEvent` into their
   * recognizer hook; when false/absent they must pass `undefined` so no
   * events are constructed at all (zero-cost when off).
   */
  benchTelemetryOn: boolean;

  /**
   * Sub-tick session-relative clock for recognizer-event timestamps, same
   * `gazeStampFromTick` refinement `getGazeTime` uses — the engine tick
   * only advances every ~100 ms, so multiple recognizer events landing
   * within one tick need distinct monotonic stamps.
   */
  getBenchTime: () => number;

  /**
   * Push the modality's interpreter log into the host's right-column
   * dev panel. The modality re-registers on each interp mutation
   * (deps: [interp.state.version, interp.log.length]) so PFDHost
   * always renders the live log. Pass `null` on unmount.
   */
  registerLogSource: (source: LogPanelSource | null) => void;

  /**
   * Synchronously persist whatever's in the active log source to
   * `pattern_log_entries`. Modalities should pass this through to
   * `useInterpreter`'s `flushNow` option so `interp.reset()` can
   * persist the dismiss / abort terminal row BEFORE clearing the
   * log — without this hook the row is wiped synchronously before
   * React's flush effect runs, and cancelled entries render as
   * 'expired' extending to session end with no closure on disk.
   */
  flushNow: () => void;
}

/** Live handle to a modality's interpreter log, surfaced in the right column. */
export interface LogPanelSource {
  log: readonly LogEntry[];
  executionId: string;
  /** Pattern id this source's log belongs to (e.g. 'touch.keypad'). Persisted into pattern_log_entries.patternId. */
  patternId: string;
  clearLog: () => void;
  /** Close the live execution as incomplete at the task boundary. */
  markIncomplete: (t: number) => void;
}

export interface ModalityProps {
  host: HostContext;
}

// ── Defaults ────────────────────────────────────────────────────────────────

function defaultActiveTargets(flightData: FlightData, targets: FlightTargets): ActiveTargets {
  const hdgDiff = (() => {
    let d = Math.abs((flightData.heading % 360) - (targets.heading % 360));
    if (d > 180) d = 360 - d;
    return d;
  })();
  return {
    airspeed: Math.abs(flightData.airspeed - targets.airspeed) > 1,
    altitude: Math.abs(flightData.altitude - targets.altitude) > 10,
    heading:  hdgDiff > 1,
    vsi:      Math.abs(flightData.vsi - targets.vsi) > 50,
  };
}

// ── Experiment-runner driven mode ───────────────────────────────────────────

/**
 * Supplied by the experiment runner to drive ONE trial through PFDHost.
 * When `driver` is present on PFDHostProps, PFDHost seeds its sessionConfig
 * from it, overrides the post-session assessment battery with `assessments`,
 * suppresses the scenario picker (rendering a minimal "Trial N of 8" header),
 * hides the per-trial gaze affordance (the runner owns block-level gaze), and
 * calls `onTrialComplete` exactly once when the post-session checklist for this
 * trial is dismissed. Every driven behavior is gated on `driver != null`; the
 * non-driven path is unchanged.
 *
 * Note: PFDHost reads the resolved `modality: ModalityDef` prop, which the
 * runner resolves (e.g. via getModality(...)) and passes alongside `driver`.
 * The driver shape below matches the brief's contract and does not carry a
 * redundant modality id.
 */
export interface ExperimentTrialDriver {
  runId:         string;
  trialIndex:    number;             // 0..7
  scenarioId:    string;
  participantId: string;
  assessments:   AssessmentConfig[]; // per-trial battery, e.g. [{type:'nasa-tlx'},{type:'mrq'}]
  onTrialComplete: () => void;
}

/** Total trials in a driven run — surfaced in the driven header ("Trial N of 8"). */
const DRIVEN_TRIAL_COUNT = 8;

// ── Component ───────────────────────────────────────────────────────────────

interface PFDHostProps {
  modality: ModalityDef;
  /** Experiment-runner hook. Absent in the manual (researcher-driven) flow. */
  driver?: ExperimentTrialDriver;
}

export function clearSessionIdIfStillCurrent(
  sessionIdRef: React.MutableRefObject<string | null>,
  capturedSessionId: string,
): void {
  if (sessionIdRef.current === capturedSessionId) {
    sessionIdRef.current = null;
  }
}

/**
 * Minimum sensible size for a FINE AOI, as a viewport fraction (~2% ≈ 20–40 px
 * on study displays). Below this the rect is under eye-tracker accuracy
 * (~0.5–1° ≈ 30–50 px), which almost always means the tag landed on a
 * shrink-to-fit text node instead of its fixed container (the bug behind the
 * original 18×40 px "Value preview" rect). Warn-only: the AOI is still
 * emitted so a deliberately small region isn't silently dropped.
 */
const MIN_FINE_AOI_FRACTION = 0.02;

/**
 * Measure tagged AOI rectangles (elements carrying `data-gaze-aoi`) as viewport
 * fractions, in the same frame gaze is reported in. Two-level: `data-gaze-level`
 * ('coarse'|'fine', default coarse) and `data-gaze-parent` (coarse parent label).
 * The layout is centred/letter-boxed/responsive, so AOIs are read from the
 * rendered DOM. Returns null if nothing measurable. Tag fixed layout
 * containers, not content: a shrink-to-fit element measures its current
 * glyphs, and the re-measure triggers (resize / log-column toggle) never fire
 * on content change, so a content-sized rect is both tiny and stale.
 */
export function measureGazeAois(
  root: ParentNode,
  viewport: { width: number; height: number },
): GazeAoi[] | null {
  if (!(viewport.width > 0 && viewport.height > 0)) return null;
  const aois: GazeAoi[] = [];
  for (const el of Array.from(root.querySelectorAll('[data-gaze-aoi]'))) {
    const label = el.getAttribute('data-gaze-aoi');
    if (!label) continue;
    const r = el.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0)) continue;
    const level: 'coarse' | 'fine' = el.getAttribute('data-gaze-level') === 'fine' ? 'fine' : 'coarse';
    const parent = el.getAttribute('data-gaze-parent') ?? undefined;
    const w = r.width  / viewport.width;
    const h = r.height / viewport.height;
    if (level === 'fine' && (w < MIN_FINE_AOI_FRACTION || h < MIN_FINE_AOI_FRACTION)) {
      console.warn(
        `measureGazeAois: fine AOI "${label}" measures ${(w * 100).toFixed(2)}% × ${(h * 100).toFixed(2)}% ` +
        `of the viewport — below the ${MIN_FINE_AOI_FRACTION * 100}% floor, likely under eye-tracker ` +
        `accuracy. Tag the AOI's fixed container, not shrink-to-fit content.`,
      );
    }
    aois.push({
      label,
      x: r.left / viewport.width,
      y: r.top  / viewport.height,
      w,
      h,
      level,
      ...(parent ? { parent } : {}),
    });
  }
  return aois.length > 0 ? aois : null;
}

function valuesMatch(param: 'IAS' | 'ALT' | 'HDG' | 'VS', observed: number, expected: number): boolean {
  const normalisedObserved = param === 'HDG' ? normaliseHeading(observed) : observed;
  const normalisedExpected = param === 'HDG' ? normaliseHeading(expected) : expected;
  return Math.abs(normalisedObserved - normalisedExpected) <= 1e-6;
}

function normaliseHeading(value: number): number {
  return ((value - 1 + 360) % 360) + 1;
}

export const PFDHost: React.FC<PFDHostProps> = ({ modality, driver }) => {
  // ── Session config ────────────────────────────────────────────────────────
  const [sessionConfig, setSessionConfig] = useState<SessionConfig>({});
  const ALL_SCENARIOS = useScenarios();

  // ── Driven mode (experiment runner) ─────────────────────────────────────────
  // Req 1: seed sessionConfig from the driver on mount / each new trial. Keyed
  // on the trial identity (runId + trialIndex + scenarioId) so re-using the same
  // PFDHost instance across a block re-seeds for every trial. Non-driven: no-op.
  useEffect(() => {
    if (!driver) return;
    setSessionConfig({
      scenarioId:    driver.scenarioId,
      participantId: driver.participantId,
      runId:         driver.runId,
      trialIndex:    driver.trialIndex,
    });
  // Re-seed when the trial changes. setSessionConfig is a stable setState.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [driver?.runId, driver?.trialIndex, driver?.scenarioId, driver?.participantId]);

  // Dev ↔ participant view, toggled from the SessionBar. In participant mode the
  // execution log, tracking HUD ticks, and gaze webcam preview are hidden in this
  // same window. Persisted in localStorage (survives a mid-session reload).
  const [participantMode, toggleParticipantMode] = useParticipantMode();
  const [controlPanelSide, toggleControlPanelSide] = useControlPanelSide();
  const { benchTelemetryOn } = useBenchTelemetry();

  // ── Refs (DB / metric snapshots) ──────────────────────────────────────────
  const sessionIdRef    = useRef<string | null>(null);
  const latestRmseRef   = useRef(0);
  const latestNrmseRef  = useRef(0);
  const latestPitchRef  = useRef(0);
  const latestRollRef   = useRef(0);
  const latestEcsRef    = useRef(0);
  // Mirror of engine.timeElapsed so the unmount-cleanup (inside useSessionLifecycle)
  // can read the last-known scenario time without stale-closure issues
  // (a `useEffect` tied to engine.timeElapsed updates it each tick).
  const timeElapsedRef  = useRef(0);


  // ── Physics ───────────────────────────────────────────────────────────────
  const physics = useFlightPhysics(INITIAL_FLIGHT);

  // ── Active scenario ───────────────────────────────────────────────────────
  const activeScenario: Scenario | null =
    ALL_SCENARIOS.find(s => s.id === sessionConfig.scenarioId) ?? null;
  const activeGenScenario =
    (activeScenario as GeneratedScenario | null) ?? null;

  // ── Scenario engine ───────────────────────────────────────────────────────
  const engine = useScenarioEngine({
    scenario: activeScenario,
    sessionIdRef, latestRmseRef, latestEcsRef, latestPitchRef, latestRollRef,
  });

  useResearcherBroadcast({
    isPlaying:    engine.isRunning,
    timeElapsed:  engine.timeElapsed,
    rmseRef:      latestRmseRef,
    ecsRef:       latestEcsRef,
    calloutText:  engine.currentInstruction ?? null,
    scenarioName: activeScenario?.name ?? null,
    sessionIdRef,
  });

  // ── Modality-supplied PFD overlays + slots ────────────────────────────────
  const [stagingMask, _setStagingMask] = useState<Partial<ActiveTargets>>({});
  const [stagedValues, _setStagedValues] = useState<StagedValues | undefined>(undefined);
  const [tapeHandlers, setTapeHandlers] = useState<TapeHandlers | undefined>(undefined);
  const [sessionBarExtra, setSessionBarExtra] = useState<React.ReactNode>(null);
  const onResetRef = useRef<() => void>(() => {});
  const registerOnReset = useCallback((fn: () => void) => { onResetRef.current = fn; }, []);

  const log = useLogPersistence(sessionIdRef);

  // Stable session-clock accessor for the interpreter, continuous-window
  // events, and the gaze sink. Modalities pass `now: host.getTimeElapsed` to
  // useInterpreter; the closure captures this once at lazy createExecution
  // time, so a stable useCallback is essential.
  //
  // During a real (persisted) run we return SCENARIO time (engine.timeElapsed,
  // via timeElapsedRef) so executions in `pattern_log_entries`, `task_intervals`
  // (callouts), and gaze share the engine's session-relative timeline — /results
  // joins and matches them by time. NOTE: `tracking_samples` runs a
  // co-initialised SIBLING clock, not this counter — the rAF loop integrates
  // its own dt (clamped at 0.1 s/frame, usePrimaryControlTask), so under frame
  // jank it lags the engine clock. Measured corpus bound: median ~13 ms, worst
  // ~0.44 s over 180 s (audit_experiment_integrity.py --clock-check). Earlier
  // this returned wall-clock-since-mount, which drifted by the page-open→Start
  // delay: callouts (scenario time) and executions (wall-clock) no longer
  // matched, and the continuous window appeared to start mid-trial.
  // 2026-05-24 fix.
  //
  // In sandbox (no session yet) engine.timeElapsed is pinned at 0, so every log
  // entry would collapse to 0.000s — there we fall back to wall-clock-since-mount
  // for a monotonic timeline. The discriminator is "a persisted session exists".
  const interpreterMountRef = useRef<number>(Date.now());
  const getTimeElapsed = useCallback(
    () => (sessionIdRef.current != null
      ? timeElapsedRef.current
      : (Date.now() - interpreterMountRef.current) / 1000),
    [],
  );

  // Gaze stamp: the engine clock only ticks at ~100 ms, but Tobii samples at
  // ~33 Hz, so stamping gaze with the raw tick collapses ~3 samples onto one
  // timestamp (sample rate reads ~10 Hz; alignment quantised to ±100 ms). We
  // refine the tick with the wall-clock elapsed since it was recorded, keeping
  // gaze on the engine timeline at its true resolution. `getTimeElapsed` is left
  // untouched so interpreter/execution timing is unchanged.
  const perfAtTickRef = useRef<number>(performance.now());
  const getGazeTime = useCallback(
    () => (sessionIdRef.current != null
      ? gazeStampFromTick(timeElapsedRef.current, perfAtTickRef.current, performance.now())
      : (Date.now() - interpreterMountRef.current) / 1000),
    [],
  );

  const gaze = useGazeSession(sessionIdRef, getGazeTime, log.logSource != null);

  // Recognizer-event stamp: same sub-tick refinement as gaze, sharing
  // perfAtTickRef/timeElapsedRef — multiple recognizer events (start,
  // speechstart, result, ...) can land within one ~100 ms engine tick and
  // need distinct monotonic stamps for the persisted order to be meaningful.
  const getBenchTime = useCallback(
    () => (sessionIdRef.current != null
      ? gazeStampFromTick(timeElapsedRef.current, perfAtTickRef.current, performance.now())
      : (Date.now() - interpreterMountRef.current) / 1000),
    [],
  );

  // ── Continuous-pattern window + log persistence moved to useLogPersistence ──

  // Modalities call these in useEffects whose deps include `host` (a fresh
  // object each render), so calls happen on every host re-render. Bail out
  // at the setter level when the next value is structurally identical to
  // the previous, so React doesn't schedule a no-op re-render and we don't
  // burn frames on idle modalities.
  const setStagingMask = useCallback((next: Partial<ActiveTargets>) => {
    _setStagingMask(prev => (
      !!prev.airspeed === !!next.airspeed &&
      !!prev.altitude === !!next.altitude &&
      !!prev.heading  === !!next.heading  &&
      !!prev.vsi      === !!next.vsi
        ? prev : next
    ));
  }, []);

  const setStagedValues = useCallback((next: StagedValues | undefined) => {
    _setStagedValues(prev => {
      if (prev === next) return prev;
      if (prev === undefined && next === undefined) return prev;
      if (prev && next &&
          prev.airspeed === next.airspeed &&
          prev.altitude === next.altitude &&
          prev.heading  === next.heading  &&
          prev.vsi      === next.vsi) {
        return prev;
      }
      return next;
    });
  }, []);

  const postSession = usePostSessionFlow();

  // Per ADR 0011 (revised 2026-05-20 mid-T01): picking a scenario does
  // NOT auto-start. The participant always clicks Start explicitly so
  // they're in control of the play sequence. The pre-Sprint-7 auto-play
  // path (and the Sprint 006 auto-restart bug it inherited) is gone.

  // ── Modality slot reset — passed into useSessionLifecycle as a stable callback ──
  const resetModalitySlots = useCallback(() => {
    onResetRef.current();
    setStagingMask({});
    setStagedValues(undefined);
  }, [setStagingMask, setStagedValues]);

  // ── Session lifecycle (handlers + finalise/unmount orchestration) ──────────
  const lifecycle = useSessionLifecycle({
    engine,
    physics,
    modality,
    scenarios: ALL_SCENARIOS,
    sessionConfig,
    setSessionConfig,
    sessionIdRef,
    latestRefs: {
      rmse:  latestRmseRef,
      nrmse: latestNrmseRef,
      pitch: latestPitchRef,
      roll:  latestRollRef,
      ecs:   latestEcsRef,
    },
    timeElapsedRef,
    gazeAoisRef:            gaze.gazeAoisRef,
    getGazeOutcome:         gaze.getGazeOutcome,
    resetGazeForNewSession: gaze.resetForNewSession,
    flushNow:               log.flushNow,
    setPendingAbortReason:  log.setPendingAbortReason,
    logSource:              log.logSource,
    startPostSession:       postSession.startPostSession,
    resetModalitySlots,
    // Req 2: in driven mode the per-trial battery comes from the runner, not
    // the scenario's own `assessments`. Undefined when not driven (no change).
    assessmentsOverride:    driver?.assessments,
  });

  // Keep the cleanup-readable mirror in lockstep with engine.timeElapsed, and
  // record the wall-clock at each tick so the gaze stamp can interpolate within it.
  useEffect(() => {
    timeElapsedRef.current = engine.timeElapsed;
    perfAtTickRef.current = performance.now();
  }, [engine.timeElapsed]);

  // ── Driven mode: trial-completion detection (Req 4) ─────────────────────────
  // Completion = the post-session checklist transitions shown → dismissed (the
  // terminal step after the assessment battery). `checklistShownRef` records
  // that the checklist was rendered for THIS trial; when it then goes back to
  // null we fire `driver.onTrialComplete()` exactly once. The ref also gates
  // against the checklist===null state at mount (which is not a completion).
  // Reset when a new trial seeds (so each trial can complete once). Non-driven:
  // the effect early-returns and never touches the runner.
  const checklistShownRef = useRef(false);
  const trialCompleteFiredRef = useRef(false);
  useEffect(() => {
    if (!driver) return;
    if (postSession.checklist) {
      // Checklist is up for this trial — arm the transition guard.
      checklistShownRef.current = true;
    } else if (checklistShownRef.current && !trialCompleteFiredRef.current) {
      // shown → dismissed for this trial: fire once.
      trialCompleteFiredRef.current = true;
      checklistShownRef.current = false;
      driver.onTrialComplete();
    }
  }, [driver, postSession.checklist]);

  // Re-arm the completion guard for each new trial so a re-used PFDHost instance
  // can report completion once per trial. Keyed on the same trial identity as
  // the seed effect. Skips the very first run's reset is harmless (refs already
  // default false). Non-driven: no-op.
  useEffect(() => {
    if (!driver) return;
    checklistShownRef.current = false;
    trialCompleteFiredRef.current = false;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [driver?.runId, driver?.trialIndex, driver?.scenarioId]);

  // ── HostContext for the modality ──────────────────────────────────────────

  const logDataEntry = useCallback((event: Omit<DataEntryEvent, 'inputMethod'>) => {
    if (!sessionIdRef.current) return;
    DB.logDataEntry(sessionIdRef.current, {
      ...event,
      inputMethod: modality.interactionStyle,
    });
  }, [modality.interactionStyle]);

  const logCalloutResponse = useCallback((param: 'IAS' | 'ALT' | 'HDG' | 'VS', value?: number) => {
    const id = sessionIdRef.current;
    const callout = engine.activeCallout;
    if (!id || !callout) return;
    if (callout.param && callout.param !== param) return;
    const expectedValue = callout.expectedValue;
    const valueMatches = expectedValue === undefined
      ? true
      : typeof value === 'number' && Number.isFinite(value) && valuesMatch(param, value, expectedValue);
    if (!valueMatches) return;
    DB.logTaskInterval(id, {
      t: engine.timeElapsed, eventType: 'callout_response',
      calloutId: callout.id,
      expectedValue,
      observedValue: value,
      valueMatches,
      rmseAtEvent:  latestRmseRef.current  || undefined,
      pitchAtEvent: latestPitchRef.current || undefined,
      rollAtEvent:  latestRollRef.current  || undefined,
    });
    engine.completeCallout(callout.id);
  }, [engine.activeCallout, engine.completeCallout, engine.timeElapsed]);

  const host: HostContext = {
    flightData: physics.flightData,
    targets:    physics.targets,
    setTarget:  physics.setTarget,

    timeElapsed:        engine.timeElapsed,
    isRunning:          engine.isRunning,
    activeCallout:      engine.activeCallout,
    currentInstruction: engine.currentInstruction,
    getTimeElapsed,

    activeScenario: activeGenScenario,

    sessionIdRef,
    latestRmseRef,
    latestPitchRef,
    latestRollRef,

    logDataEntry,
    logCalloutResponse,

    setStagingMask,
    setStagedValues,
    registerTapeHandlers: setTapeHandlers,
    setSessionBarExtra,
    registerOnReset,
    registerLogSource: log.registerLogSource,
    flushNow: log.flushNow,

    benchTelemetryOn,
    getBenchTime,
  };

  // ── Compose activeTargets: physics-derived ∪ modality staging mask ────────

  const baseActive = defaultActiveTargets(physics.flightData, physics.targets);
  const activeTargets: ActiveTargets = {
    airspeed: baseActive.airspeed || !!stagingMask.airspeed,
    altitude: baseActive.altitude || !!stagingMask.altitude,
    heading:  baseActive.heading  || !!stagingMask.heading,
    vsi:      baseActive.vsi      || !!stagingMask.vsi,
  };

  const ModalityControls = modality.Controls;

  return (
    <div className={S.pageShell}>
      {driver ? (
        // ── Driven header (Req 3 + 5) ──────────────────────────────────────────
        // Minimal read-only header for the experiment runner: participant +
        // "Trial N of 8" and a Start button wired to the existing handler (no
        // auto-start, ADR 0011). The scenario picker is suppressed (the runner
        // owns scenario selection) and the per-trial gaze affordance is omitted
        // (the runner owns block-level gaze; sampling stays intact).
        <div className="w-full bg-fds-surface-inset border-b border-fds-border flex items-center gap-4 px-6 py-3 shrink-0 flex-wrap min-h-[52px]">
          <span className="text-xs font-mono text-fds-text-dim uppercase tracking-widest">
            {`Participant ${driver.participantId}`}
          </span>
          <span className="text-[10px] font-bold uppercase tracking-widest px-2 py-0.5 rounded-full border text-fds-accent bg-fds-accent-tint border-fds-accent-tint-border">
            {`Trial ${driver.trialIndex + 1} of ${DRIVEN_TRIAL_COUNT}`}
          </span>
          <div className="flex-1 min-w-0">
            <span className="text-xs font-mono text-fds-text-dim uppercase tracking-widest truncate block">
              {activeScenario?.name ?? 'Loading scenario…'}
            </span>
          </div>
          <span className="font-mono text-sm text-fds-text-secondary tabular-nums">
            {`${String(Math.floor(engine.timeElapsed / 60)).padStart(2, '0')}:${String(Math.floor(engine.timeElapsed % 60)).padStart(2, '0')}`}
          </span>
          {/* Live gaze indicator + revalidation. The block-level gaze calibration
              carries over from the practice run (ExperimentRunner skips the pre-
              block gazeCal when gaze is live), so the operator can MONITOR gaze
              health here throughout the run and RE-VALIDATE between trials if the
              participant shifts. Opening the calibrator mid-trial would obscure
              the display, so the click is gated on `!engine.isRunning`; the health
              dot stays live either way. */}
          {gaze.gazeSupported && (() => {
            const dot = gazeDotClass(gaze.gazeStatus.health);
            const idle = !engine.isRunning;
            return (
              <button
                type="button"
                onClick={() => { if (idle) gaze.setGazeOpen(true); }}
                disabled={!idle}
                aria-label="revalidate-eye-tracking"
                title={idle
                  ? `Eye tracking (${gaze.gazeStatus.source ?? 'tobii'}) — click to re-validate before the next trial`
                  : `Eye tracking (${gaze.gazeStatus.source ?? 'tobii'}) — re-validate between trials`}
                className={`relative rounded-full ${S.playbackBtn} ${
                  idle ? 'text-fds-text-secondary hover:text-fds-text' : 'text-fds-text-dim cursor-default'
                }`}
              >
                {gaze.gazeStatus.source === 'webcam' ? <Webcam size={16} /> : <TobiiIcon size={16} />}
                {dot && (
                  <span
                    data-gaze-dot={gaze.gazeStatus.health ?? undefined}
                    className={`absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full ring-1 ring-fds-surface-inset ${dot}`}
                  />
                )}
              </button>
            );
          })()}
          {!engine.isRunning && (
            <button
              type="button"
              onClick={toggleControlPanelSide}
              title="Move the control panel to the other side (set to the participant's data-entry hand)"
              className={`text-fds-text-secondary hover:text-fds-text ${S.playbackBtn}`}
            >
              {`Panel: ${controlPanelSide === 'right' ? 'Right' : 'Left'}`}
            </button>
          )}
          {!engine.isRunning ? (
            <button
              type="button"
              onClick={lifecycle.handleStart}
              disabled={!activeScenario || engine.outcome !== null}
              title="Start scenario"
              className={`text-fds-success hover:text-fds-success disabled:opacity-40 disabled:cursor-not-allowed ${S.playbackBtn}`}
            >
              Start
            </button>
          ) : (
            <button
              type="button"
              onClick={lifecycle.handleAbandon}
              title="Abandon scenario (records as incomplete)"
              className={`text-fds-error hover:text-fds-error ${S.playbackBtn}`}
            >
              Abandon
            </button>
          )}
        </div>
      ) : (
        <SessionBar
          sessionConfig={sessionConfig}
          onChange={lifecycle.handleSessionChange}
          availableScenarios={ALL_SCENARIOS}
          timeElapsed={engine.timeElapsed}
          isRunning={engine.isRunning}
          outcome={engine.outcome}
          onStart={lifecycle.handleStart}
          onAbandon={lifecycle.handleAbandon}
          participantMode={participantMode}
          onParticipantModeToggle={toggleParticipantMode}
          controlPanelSide={controlPanelSide}
          onControlPanelSideToggle={toggleControlPanelSide}
          currentInstruction={engine.currentInstruction}
          gazeRunning={gaze.gazeRunning}
          onGazeToggle={gaze.gazeSupported ? gaze.handleGazeToggle : undefined}
          gazeSource={gaze.gazeStatus.source}
          gazeHealth={gaze.gazeStatus.health}
          benchTelemetryOn={benchTelemetryOn}
        >
          {sessionBarExtra}
        </SessionBar>
      )}

      {lifecycle.sessionStartError && (
        <div role="alert" className="border-b border-red-500/40 bg-red-950/85 px-6 py-2 text-xs text-red-50">
          <span className="font-bold uppercase tracking-wider">Session not started</span>
          <span className="ml-3 text-red-100">{lifecycle.sessionStartError}</span>
        </div>
      )}

      {lifecycle.trackingLossAlarm && (
        <div role="alert" aria-atomic="true" className="border-b border-red-500/40 bg-red-950/85 px-6 py-2 text-xs text-red-50">
          <span className="font-bold uppercase tracking-wider">Session voided — tracking data loss</span>
          <span className="ml-3 text-red-100">
            {lifecycle.trackingLossAlarm.droppedFrames} of {lifecycle.trackingLossAlarm.attemptedFrames} frames
            lost ({(lifecycle.trackingLossAlarm.fraction * 100).toFixed(1)}%). Do not use this run —
            check the persistence-status indicator, then re-run this cell.
          </span>
        </div>
      )}

      <div className={S.mainArea}>
        {/* Participant mode shrinks the simulator (control + PFD) into a compact
            centred frame — like the old participant view — instead of letting it
            fill the viewport. Dev mode keeps the full-width frame + log column. */}
        <div className={S.splitFrame(participantMode ? 'max-w-[70vw]' : undefined)} data-testid="pfd-split-frame">
          {/* Control panel */}
          <div ref={gaze.controlPanelRef} className={S.controlPanel(undefined, controlPanelSide)} data-gaze-aoi="Control panel" data-gaze-level="coarse">
            <ModalityControls host={host} />
          </div>

          {/* PFD viewport */}
          <div ref={gaze.pfdViewportRef} className={S.pfdViewport(controlPanelSide)} data-gaze-aoi="PFD" data-gaze-level="coarse">
            <div className="w-full h-full">
              <PrimaryFlightDisplay
                data={physics.flightData}
                trackingConfig={engine.trackingState}
                calloutText={engine.currentInstruction}
                showTrackingHud={!participantMode}
                activeTargets={activeTargets}
                stagedValues={stagedValues}
                onTapeClick={tapeHandlers?.onTapeClick}
                onTapeDrag={tapeHandlers?.onTapeDrag}
                setStickInput={physics.setStickInput}
                setDisturbanceRate={physics.setDisturbanceRate}
                stepAttitude={physics.stepAttitude}
                stickXRef={physics.stickXRef}
                stickYRef={physics.stickYRef}
                onTrackingSample={lifecycle.handleTrackingSample}
                onSessionEnd={lifecycle.handleSessionEnd}
                onPrimaryTaskWindow={log.handlePrimaryTaskWindow}
                getEventTime={getTimeElapsed}
                timeElapsed={engine.timeElapsed}
              />
            </div>
          </div>

          {/* Researcher-only dev log panel, registered by the active modality. */}
          {log.logSource && !participantMode && (
            <div className={S.logPanelColumn}>
              <ExecutionLogPanel
                log={log.logSource.log}
                executionId={log.logSource.executionId}
                onClear={log.logSource.clearLog}
                variant="column"
              />
            </div>
          )}
        </div>
      </div>

      {postSession.showAssessments && postSession.assessmentSessionId && postSession.assessmentConfigs.length > 0 && (
        <AssessmentOverlay
          assessments={postSession.assessmentConfigs}
          sessionId={postSession.assessmentSessionId}
          onAllComplete={postSession.onAssessmentsComplete}
        />
      )}

      {postSession.checklist && (
        <SessionCompleteChecklist
          report={postSession.checklist.report}
          onConfirm={postSession.dismissChecklist}
        />
      )}

      {/* Eye-tracking calibration panel (opened from the SessionBar pill).
          WebGazer runs in THIS window. The video preview is shown in dev mode;
          in participant mode it's suppressed so it can't distract the
          participant. No full-screen backdrop — the calibrator's own
          calibrate/validate overlays (fixed z-50) paint over this z-40 panel
          and the trial. */}
      {/* The calibrator panel opens from the SessionBar pill (non-driven) OR the
          driven header's revalidation pill. In driven mode the pill only opens it
          between trials (`!engine.isRunning`), so it never paints over a running
          trial; either way, closing it leaves gaze running (re-validated). */}
      {gaze.gazeOpen && (
        <div className="fixed top-14 right-3 z-40 w-[min(92vw,34rem)] rounded-xl border border-fds-border bg-fds-surface-card text-fds-text p-5 shadow-2xl space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-bold text-fds-text">Eye tracking</h2>
            <button
              type="button"
              onClick={() => { gaze.setGazeOpen(false); gaze.setGazeRunning(isGazeRunning()); }}
              className="text-fds-text-muted hover:text-fds-text text-xs font-bold uppercase tracking-wider"
            >
              Close
            </button>
          </div>
          <p className="text-xs text-fds-text-muted">
            Calibrate gaze on <span className="font-bold">this screen</span> before the trial. The webcam
            video stays in the browser; only gaze coordinates are stored. Sit ~50–70 cm away in even,
            front lighting and keep your head reasonably still.
          </p>
          <GazeCalibrator
            showVideoPreview={!participantMode}
            onReady={() => gaze.setGazeRunning(true)}
            onStopped={() => { gaze.setGazeRunning(false); gaze.setGazeOpen(false); }}
            onCancel={() => { gaze.setGazeOpen(false); gaze.setGazeRunning(isGazeRunning()); resetGazeStatus(); }}
            readyExtra={
              <button
                type="button"
                onClick={() => gaze.setGazeOpen(false)}
                className="px-3 py-1.5 rounded-md bg-fds-accent text-black text-sm font-semibold"
              >
                Return to trial
              </button>
            }
          />
        </div>
      )}
    </div>
  );
};

export type { InteractionStyle };
