/**
 * usePrimaryControlTask — the runtime side of the primary continuous-
 * control task. Extracted from TrackingTask in Sprint 004 Ticket 01
 * per [ADR 0007](../../../docs/adr/0007-primary-control-task-model.md)'s
 * follow-up note ("the next material change should extract a runtime
 * hook to keep the component readable").
 *
 * The hook owns:
 *  - the per-frame `requestAnimationFrame` loop
 *  - the metric accumulator, precision-hold state, and disturbance generator
 *  - keyboard / gamepad input capture
 *  - status-transition handling (start fresh on `running`; emit
 *    `onSessionEnd` on `running → stopped`)
 *  - per-frame `TrackingSample` emission
 *  - HUD state derived from the running accumulator (throttled to 250 ms)
 *  - lifecycle events for continuous-pattern persistence
 *    (`onPrimaryTaskWindow` — Sprint 004 Ticket 02, per
 *    [ADR 0008](../../../docs/adr/0008-continuous-pattern-execution-emission.md))
 *
 * TrackingTask becomes a thin renderer of the returned HUD state.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import type { TrackingSample, SessionSummary } from '../utils/db';
import { tickAttitude } from './useFlightPhysics';
import {
  createMetricAccumulator,
  createPrecisionHoldState,
  createSumOfSinesDisturbance,
  DEFAULT_ERROR_NORMALISER_DEG,
  getPrecisionAcquisitionTarget,
  normalisePrimaryTask,
  sampleAttitudeTrackingBackground,
  sampleAttitudeTrackingTarget,
  sampleDisturbance,
  updatePrecisionHold,
  updateMetrics,
  type AttitudeTarget,
  type PrimaryTaskConfig,
  type PrimaryTaskKind,
  type PrecisionHoldState,
  type SumOfSinesDisturbance,
  type TrackingPhase,
} from '../sim/primaryControl';

// ── Public types ────────────────────────────────────────────────────────

export interface PrimaryTaskHudState {
  frames:        number;
  rmse:          number;
  /** McRuer stick RMS — the "Control Effort" HUD chip (ADR 0023). Replaces ECS. */
  stickRms:      number;
  targetPitch:   number;
  targetRoll:    number;
  phase:         TrackingPhase;
  holdProgressS: number;
  holdComplete:  boolean;
}

/**
 * Metric summary attached to `close` window events. Mirrors the fields
 * ADR 0008 §"Decision" specifies for `execution_commit.payload` on a
 * continuous-pattern window.
 */
export interface PrimaryTaskWindowMetrics {
  durationS:          number;
  rmseMean:           number;
  rmseFinal:          number;
  /** McRuer stick RMS (ADR 0023). */
  stickRms:           number;
  /** McRuer stick energy Σ‖u‖²·dt (ADR 0023). */
  stickEnergy:        number;
  /** @deprecated legacy ∫‖u‖dt — kept for back-compat; prefer stickEnergy. */
  controlEffortTotal: number;
  /** @deprecated legacy ECS — superseded by CCF/DRR (derive-on-read). */
  ecsFinal:           number;
  finalPhase:         TrackingPhase;
}

/**
 * One transition in the continuous-task window lifecycle. PFDHost
 * subscribes via `onPrimaryTaskWindow` and translates these into rows
 * in `pattern_log_entries` (per ADR 0008).
 *
 *  - `open`  fires on `stopped → running` (or `paused → running` when
 *    coming from a fresh session) — the window is now collecting frames.
 *  - `close` fires on `running → stopped` once the window produced
 *    metric frames; carries the per-window summary the metrics view
 *    persists as the `execution_commit` payload.
 *  - `abort` fires on `running → stopped` when no frames were
 *    accumulated (modality opened but never produced data); `reason`
 *    defaults to `'scenario_end_no_metrics'`. The host can still emit
 *    its own abort entry for cases the hook can't observe (page unload,
 *    explicit user reset before the engine flipped status).
 */
export type PrimaryTaskWindowEvent =
  | { kind: 'open';  taskKind: PrimaryTaskKind; t: number }
  | { kind: 'close'; taskKind: PrimaryTaskKind; t: number; metrics: PrimaryTaskWindowMetrics }
  | { kind: 'abort'; taskKind: PrimaryTaskKind; t: number; reason: string; partialMetrics?: PrimaryTaskWindowMetrics };

export interface UsePrimaryControlTaskOptions {
  /** UI / status configuration; same shape TrackingTask currently receives. */
  status:             'stopped' | 'running' | 'paused';
  sensitivity?:       number;
  resolverMode?:      'auto' | 'manual';
  disturbanceActive?: boolean;
  primaryTask?:       PrimaryTaskConfig;

  /** Live attitude readback from useFlightPhysics. */
  flightData?:        { pitch: number; roll: number };

  /** Scenario-engine clock (seconds). */
  timeElapsed?:       number;

  /** Per-frame and end-of-session callbacks. */
  onTrackingSample?:  (sample: TrackingSample) => void;
  onSessionEnd?:      (summary: SessionSummary) => void;

  /**
   * Continuous-pattern window lifecycle (ADR 0008). PFDHost subscribes
   * here to write `execution_start` / `execution_commit` /
   * `execution_abort` rows into `pattern_log_entries` for analysis. The
   * hook fires `open` / `close` / `abort` at status transitions; the
   * event's `t` field uses `getEventTime()` so the host can timestamp
   * the persisted entry with the same wall-clock the interpreter uses
   * for transactional patterns.
   */
  onPrimaryTaskWindow?: (event: PrimaryTaskWindowEvent) => void;

  /**
   * Clock used to timestamp window-lifecycle events. Defaults to the
   * scenario-engine `timeElapsed` prop. PFDHost overrides with its
   * wall-clock-since-mount accessor so continuous-pattern rows share a
   * clock with transactional rows in `pattern_log_entries`.
   */
  getEventTime?:       () => number;

  /** Plant integration API. */
  setStickInput:      (sx: number, sy: number, opts?: { mode?: 'absolute' }) => void;
  setDisturbanceRate: (pitchDegPerSec: number, rollDegPerSec: number) => void;
  stepAttitude:       (dt: number) => void;
  stickXRef:          React.MutableRefObject<number>;
  stickYRef:          React.MutableRefObject<number>;
}

export interface UsePrimaryControlTaskResult {
  /** HUD state, updated at ~4 Hz so the React tree doesn't re-render every frame. */
  hud:         PrimaryTaskHudState;
  /** Normalised task config (defaults filled in). Used by TrackingTask for task-kind-specific UI bits. */
  primaryTask: PrimaryTaskConfig;
}

const INITIAL_HUD: PrimaryTaskHudState = {
  frames:        0,
  rmse:          0,
  stickRms:      0,
  targetPitch:   0,
  targetRoll:    0,
  phase:         'baseline',
  holdProgressS: 0,
  holdComplete:  false,
};

// ── Hook ─────────────────────────────────────────────────────────────────

export function usePrimaryControlTask(
  opts: UsePrimaryControlTaskOptions,
): UsePrimaryControlTaskResult {
  const {
    status, sensitivity,
    disturbanceActive = true, primaryTask: rawPrimaryTask,
    flightData, timeElapsed = 0,
    onTrackingSample, onSessionEnd, onPrimaryTaskWindow, getEventTime,
    setStickInput, setDisturbanceRate, stepAttitude,
    stickXRef, stickYRef,
  } = opts;

  const primaryTask = useMemo(
    () => normalisePrimaryTask(rawPrimaryTask),
    [rawPrimaryTask],
  );

  const [hud, setHud] = useState<PrimaryTaskHudState>(INITIAL_HUD);

  // ── Refs that the frame loop reads ──────────────────────────────
  const requestRef        = useRef<number>(0);
  const lastTimeRef       = useRef<number>(Date.now());
  const keys              = useRef<Record<string, boolean>>({});
  const flightDataRef     = useRef(flightData);
  const primaryTaskRef    = useRef(primaryTask);
  const metricsRef        = useRef(createMetricAccumulator());
  const simTimeRef        = useRef(timeElapsed);
  const timeElapsedRef    = useRef(timeElapsed);
  const lastHudUpdateRef  = useRef(0);
  const previousStatusRef = useRef(status);
  const sessionEndedRef   = useRef(false);
  const precisionHoldRef  = useRef<PrecisionHoldState>(createPrecisionHoldState());
  const disturbanceRef    = useRef<SumOfSinesDisturbance>(
    createSumOfSinesDisturbance('low'),
  );
  const disturbanceStartTimeRef = useRef<number | null>(null);
  const lastPhaseRef      = useRef<TrackingPhase>('baseline');
  const onPrimaryTaskWindowRef = useRef(onPrimaryTaskWindow);
  const getEventTimeRef        = useRef(getEventTime);

  useEffect(() => { flightDataRef.current   = flightData;   }, [flightData]);
  useEffect(() => { timeElapsedRef.current  = timeElapsed;  }, [timeElapsed]);
  useEffect(() => { onPrimaryTaskWindowRef.current = onPrimaryTaskWindow; }, [onPrimaryTaskWindow]);
  useEffect(() => { getEventTimeRef.current        = getEventTime;        }, [getEventTime]);

  // ── Primary-task config changes ──────────────────────────────────
  useEffect(() => {
    primaryTaskRef.current = primaryTask;
    if (primaryTask.kind === 'regulator') {
      disturbanceRef.current = createSumOfSinesDisturbance(
        primaryTask.disturbancePreset,
        primaryTask.disturbanceSeed,
        primaryTask.disturbanceOnsetS,
      );
    }
    if (primaryTask.kind === 'precision-acquisition') {
      precisionHoldRef.current = createPrecisionHoldState();
    }
  }, [primaryTask]);

  // ── Status transitions: reset on start, emit session-end on stop ─
  useEffect(() => {
    const prev = previousStatusRef.current;
    const eventT = getEventTimeRef.current?.() ?? timeElapsedRef.current;
    if (status === 'running' && prev !== 'running') {
      metricsRef.current = createMetricAccumulator();
      precisionHoldRef.current = createPrecisionHoldState();
      simTimeRef.current = timeElapsedRef.current;
      disturbanceStartTimeRef.current = disturbanceActive ? simTimeRef.current : null;
      sessionEndedRef.current = false;
      lastPhaseRef.current = 'baseline';
      setHud(INITIAL_HUD);
      onPrimaryTaskWindowRef.current?.({
        kind:     'open',
        taskKind: primaryTaskRef.current.kind,
        t:        eventT,
      });
    }

    if (prev === 'running' && status === 'stopped' && !sessionEndedRef.current) {
      const m = metricsRef.current;
      const taskKind = primaryTaskRef.current.kind;
      if (m.frames > 0) {
        // Time-weighted RMSE (ADR 0023): divide the dt-weighted error-square
        // sum by total time, not frame count.
        const denom = m.totalTime > 0 ? m.totalTime : m.frames;
        const rmse = Math.sqrt(m.errorSquareSum / denom);
        const stickRms = Math.sqrt(m.stickEnergy / denom);
        const ecs = m.controlEffort > 0 ? m.disturbanceCorrection / m.controlEffort : 0;
        const metrics: PrimaryTaskWindowMetrics = {
          durationS:          timeElapsedRef.current,
          rmseMean:           rmse,
          rmseFinal:          rmse,
          stickRms,
          stickEnergy:        m.stickEnergy,
          controlEffortTotal: m.controlEffort,
          ecsFinal:           ecs,
          finalPhase:         lastPhaseRef.current,
        };
        onPrimaryTaskWindowRef.current?.({
          kind: 'close',
          taskKind,
          t:    eventT,
          metrics,
        });
        if (onSessionEnd) {
          onSessionEnd({
            endedAt: new Date(),
            durationS: timeElapsedRef.current,
            rmseMean: rmse,
            nrmseFinal: rmse / DEFAULT_ERROR_NORMALISER_DEG,
            stickRms,
            stickEnergy: m.stickEnergy,
            controlEffortTotal: m.controlEffort,
            ecsFinal: ecs,
            ecsDcSum: m.disturbanceCorrection,
            ecsCeSum: m.controlEffort,
            disturbanceOnsetT: primaryTaskRef.current.kind === 'regulator'
              ? (disturbanceStartTimeRef.current ?? 0) + primaryTaskRef.current.disturbanceOnsetS
              : undefined,
          });
        }
      } else {
        onPrimaryTaskWindowRef.current?.({
          kind:    'abort',
          taskKind,
          t:       eventT,
          reason:  'scenario_end_no_metrics',
        });
      }
      sessionEndedRef.current = true;
    }

    previousStatusRef.current = status;
  }, [status, onSessionEnd]);

  // ── Keyboard input capture ───────────────────────────────────────
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => { keys.current[e.code] = true; };
    const handleKeyUp   = (e: KeyboardEvent) => { keys.current[e.code] = false; };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup',   handleKeyUp);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup',   handleKeyUp);
    };
  }, []);

  // ── Frame loop ───────────────────────────────────────────────────
  useEffect(() => {
    const updateLoop = () => {
      const now = Date.now();
      const dt  = Math.min((now - lastTimeRef.current) / 1000, 0.1);
      lastTimeRef.current = now;

      if (status !== 'running') {
        requestRef.current = requestAnimationFrame(updateLoop);
        return;
      }

      const currentPitch = flightDataRef.current?.pitch ?? 0;
      const currentRoll  = flightDataRef.current?.roll  ?? 0;
      const task = primaryTaskRef.current;

      simTimeRef.current += dt;
      const t = simTimeRef.current;

      const target = resolveTarget(task, t);
      const targetPitch = target.pitch;
      const targetRoll  = target.roll;

      let userDx = 0;
      let userDy = 0;
      if (keys.current['ArrowUp']    || keys.current['KeyW']) userDy += 1;
      if (keys.current['ArrowDown']  || keys.current['KeyS']) userDy -= 1;
      if (keys.current['ArrowLeft']  || keys.current['KeyA']) userDx -= 1;
      if (keys.current['ArrowRight'] || keys.current['KeyD']) userDx += 1;

      // Pick the first connected gamepad — not `[0]`. On Windows the
      // active stick can land at any non-zero index when other HID
      // devices are present (Thrustmaster commonly appears at index 1
      // or 2). 2026-05-21 fix for "the stick worked in the wizard but
      // not in the simulator."
      const pads = navigator.getGamepads?.() ?? [];
      let gp: Gamepad | null = null;
      for (let i = 0; i < pads.length; i++) {
        if (pads[i] !== null) { gp = pads[i]; break; }
      }
      if (gp) {
        if (Math.abs(gp.axes[0]) > 0.1) userDx += gp.axes[0];
        if (Math.abs(gp.axes[1]) > 0.1) userDy -= gp.axes[1];
      }

      const dMag = Math.hypot(userDx, userDy);
      if (dMag > 1) { userDx /= dMag; userDy /= dMag; }

      const sensitivityScale = sensitivity && sensitivity > 0 ? sensitivity / 3 : 1;
      const plantGain = task.kind === 'attitude-tracking' ? task.plantGain : 1;

      setStickInput(
        clamp(userDx * sensitivityScale * plantGain, -1, 1),
        clamp(userDy * sensitivityScale * plantGain, -1, 1),
        { mode: 'absolute' },
      );

      const stick = { x: stickXRef.current, y: stickYRef.current };
      if (disturbanceActive && disturbanceStartTimeRef.current === null) {
        disturbanceStartTimeRef.current = t;
      }
      const disturbance = resolveDisturbance(
        task,
        t,
        disturbanceActive,
        disturbanceRef.current,
        disturbanceStartTimeRef.current ?? 0,
      );

      setDisturbanceRate(disturbance.pitch, disturbance.roll);

      const nextAttitude = tickAttitude(
        { pitch: currentPitch, roll: currentRoll },
        stick,
        disturbance,
        dt,
      );
      stepAttitude(dt);

      const metricResult = updateMetrics(metricsRef.current, {
        pitch: nextAttitude.pitch,
        roll: nextAttitude.roll,
        targetPitch,
        targetRoll,
        stickX: stick.x,
        stickY: stick.y,
        dt,
      });
      metricsRef.current = metricResult.next;
      const f = metricResult.frame;
      const precisionFrame = task.kind === 'precision-acquisition'
        ? updatePrecisionHold(precisionHoldRef.current, {
          errorMagnitude:   f.errorMagnitude,
          holdToleranceDeg: task.holdToleranceDeg,
          holdDurationS:    task.holdDurationS,
          dt,
        })
        : null;
      if (precisionFrame) precisionHoldRef.current = precisionFrame.next;
      const taskPhase     = precisionFrame?.frame.phase ?? 'baseline';
      const holdProgressS = precisionFrame?.frame.holdProgressS;
      const holdComplete  = precisionFrame?.frame.holdComplete;
      lastPhaseRef.current = taskPhase;

      onTrackingSample?.({
        t,
        dt,
        primaryTaskId: task.kind,
        taskPhase,
        pitch: nextAttitude.pitch,
        roll:  nextAttitude.roll,
        targetPitch,
        targetRoll,
        pitchError: f.pitchError,
        rollError:  f.rollError,
        rmse:       f.rmse,
        nrmse:      f.nrmse,
        userDx,
        userDy,
        stickX: stick.x,
        stickY: stick.y,
        disturbancePitchRate: disturbance.pitch,
        disturbanceRollRate:  disturbance.roll,
        controlEffort: f.controlEffort,
        ecs:           f.ecs,
        dcContrib:     f.dcContrib,
        ceContrib:     f.ceContrib,
        ecsDcSumTotal: f.ecsDcSumTotal,
        ecsCeSumTotal: f.ecsCeSumTotal,
        fadeFactor:         disturbanceActive ? 1 : 0,
        accumulatorsActive: metricResult.next.frames,
        trackingStatus:     status,
        isAuto:             false,
        sensitivity:        sensitivity ?? 0,
        holdProgressS,
        holdComplete,
      });

      // HUD update throttle — keeps the React tree from re-rendering every frame.
      if (t - lastHudUpdateRef.current >= 0.25) {
        lastHudUpdateRef.current = t;
        setHud({
          frames:        metricResult.next.frames,
          rmse:          f.rmse,
          stickRms:      f.stickRms,
          targetPitch,
          targetRoll,
          phase:         taskPhase,
          holdProgressS: holdProgressS ?? 0,
          holdComplete:  holdComplete  ?? false,
        });
      }

      requestRef.current = requestAnimationFrame(updateLoop);
    };

    requestRef.current = requestAnimationFrame(updateLoop);
    return () => cancelAnimationFrame(requestRef.current);
  }, [
    status,
    disturbanceActive,
    sensitivity,
    onTrackingSample,
    setStickInput,
    setDisturbanceRate,
    stepAttitude,
    stickXRef,
    stickYRef,
  ]);

  return { hud, primaryTask };
}

// ── Internal helpers ─────────────────────────────────────────────────────

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function resolveTarget(task: PrimaryTaskConfig, t: number): AttitudeTarget {
  if (task.kind === 'regulator') {
    return { pitch: task.targetPitch, roll: task.targetRoll };
  }
  if (task.kind === 'attitude-tracking') {
    return sampleAttitudeTrackingTarget(task, t);
  }
  return getPrecisionAcquisitionTarget(task);
}

function resolveDisturbance(
  task: PrimaryTaskConfig,
  t: number,
  active: boolean,
  regulatorDisturbance: SumOfSinesDisturbance,
  startTimeS = 0,
): { pitch: number; roll: number } {
  if (!active) return { pitch: 0, roll: 0 };
  if (task.kind === 'regulator') {
    return sampleDisturbance(regulatorDisturbance, t, active, startTimeS);
  }
  if (task.kind === 'attitude-tracking') {
    return sampleAttitudeTrackingBackground(task, t);
  }
  return { pitch: 0, roll: 0 };
}
