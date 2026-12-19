/**
 * useScenarioEngine
 *
 * Drives the time-based scenario events from a Scenario object: tracking
 * lifecycle, callouts, instructions, sensitivity changes.
 *
 * Sprint 007 (ADR 0011): replaces play/pause/reset with a
 * run-to-completion model. A scenario starts via `start()`, runs to its
 * configured `task_duration`, and ends with `outcome === 'completed'`.
 * `abandon(reason)` ends a running scenario early with
 * `outcome === 'abandoned'`. Page-unload-mid-run sessions are resolved
 * at next boot as `outcome === 'orphaned'`. There is no pause / resume.
 *
 * `scenarioCompleted` is preserved as a derived (`outcome === 'completed'`)
 * boolean so PFDHost's completion effect continues to read it without
 * branching on every state change.
 */

import { useState, useEffect, useRef, useCallback } from 'react';
import type React from 'react';
import { Scenario, ScenarioEvent } from '../scenarios';
import type { ScenarioEventTrigger } from '../scenarios/types';
import type { DisturbanceConfig, DisturbancePreset } from '../scenarios/types';
import {
  DEFAULT_PRIMARY_TASK,
  normalisePrimaryTask,
  type PrimaryTaskConfig,
} from '../sim/primaryControl';
import { DB } from '../utils/db';
import { AudioService } from '../utils/audio';

export interface TrackingState {
  visibility:        'show' | 'hide';
  status:            'stopped' | 'running';
  sensitivity:       number;
  resolverMode:      'auto' | 'manual';
  disturbance?:      { preset: DisturbancePreset };
  disturbanceActive?: boolean;
  primaryTask:       PrimaryTaskConfig;
}

export interface ActiveCallout {
  id:             string;
  text:           string;
  audio:          'voice' | 'chime' | 'none';
  param?:         'IAS' | 'ALT' | 'HDG' | 'VS';
  expectedValue?: number;
}

/**
 * Lifecycle outcome (ADR 0011). `null` while the scenario is idle or
 * running; non-null is terminal until a new scenario is picked.
 *
 * - `completed`: timer reached `task_duration` naturally.
 * - `abandoned`: user called `abandon(reason)` mid-run.
 * - `orphaned`: page unloaded mid-run; resolved at the next boot.
 */
export type ScenarioOutcome = 'completed' | 'abandoned' | 'orphaned';

export interface ScenarioEngineOptions {
  scenario:       Scenario | null;
  sessionIdRef:   React.MutableRefObject<string | null>;
  latestRmseRef:  React.MutableRefObject<number>;
  latestEcsRef:   React.MutableRefObject<number>;
  latestPitchRef: React.MutableRefObject<number>;
  latestRollRef:  React.MutableRefObject<number>;
}

export interface ScenarioEngineResult {
  timeElapsed:        number;
  /** `true` while a started scenario is actively ticking. False in idle / completed / abandoned states. */
  isRunning:          boolean;
  trackingState:      TrackingState;
  currentInstruction: string | null;
  activeCallout:      ActiveCallout | null;
  /** Terminal outcome, or `null` while idle / running. */
  outcome:            ScenarioOutcome | null;
  /** Convenience derived flag for PFDHost's completion effect. Equivalent to `outcome === 'completed'`. */
  scenarioCompleted:  boolean;
  /** Begin running the supplied scenario. No-op if no scenario picked or already running. */
  start:              () => void;
  /** End a running scenario early. Records the reason on the outcome row. */
  abandon:            (reason?: string) => void;
  /** Clear the active callout after the participant has supplied the requested response. */
  completeCallout:    (calloutId?: string) => void;
  /** Clear all engine state back to idle. Used by host when a new session is being configured. */
  reset:              () => void;
}

const IDLE_TRACKING: TrackingState = {
  visibility:    'hide',
  status:        'stopped',
  sensitivity:   0,
  resolverMode:  'manual',
  primaryTask:   DEFAULT_PRIMARY_TASK,
};

export function useScenarioEngine({
  scenario,
  sessionIdRef,
  latestRmseRef,
  latestEcsRef,
  latestPitchRef,
  latestRollRef,
}: ScenarioEngineOptions): ScenarioEngineResult {
  const [timeElapsed, setTimeElapsed]               = useState(0);
  const [isRunning,   setIsRunning]                 = useState(false);
  const [trackingState, setTrackingState]           = useState<TrackingState>(IDLE_TRACKING);
  const [currentInstruction, setCurrentInstruction] = useState<string | null>(null);
  const [activeCallout, setActiveCallout]           = useState<ActiveCallout | null>(null);
  const [outcome, setOutcome]                       = useState<ScenarioOutcome | null>(null);

  const lastTickRef    = useRef<number>(Date.now());
  const eventsHandled  = useRef<Set<number>>(new Set());
  const currentTimeRef = useRef(0);
  const activeCalloutRef = useRef<ActiveCallout | null>(null);
  /**
   * Per-event sustained-state tracker for reactive triggers (Sprint 007
   * Ticket 03). For `rmse_exceeds`-style triggers we need to know how
   * long the metric has continuously been above threshold; this map
   * stores the scenario time at which the threshold was first crossed
   * for each event index, or `null` when the threshold isn't currently
   * met. Cleared on `reset()`.
   */
  const triggerStateRef = useRef<Map<number, number | null>>(new Map());

  const processEvent = useCallback((event: ScenarioEvent) => {
    const t         = currentTimeRef.current;
    const sessionId = sessionIdRef.current;

    if (event.target === 'tracking') {
      if (sessionId) {
        const snap = {
          rmseAtEvent:  latestRmseRef.current  || undefined,
          pitchAtEvent: latestPitchRef.current || undefined,
          rollAtEvent:  latestRollRef.current  || undefined,
        };
        switch (event.action) {
          case 'set_auto':
            DB.logTaskInterval(sessionId, { t, eventType: 'resolver_auto', ...snap });
            break;
          case 'set_manual':
            DB.logTaskInterval(sessionId, { t, eventType: 'resolver_manual', ...snap });
            break;
          case 'set_sensitivity':
            DB.logTaskInterval(sessionId, {
              t, eventType: 'sensitivity_change',
              value: String(event.value), ...snap,
            });
            break;
        }
      }

      setTrackingState(prev => {
        const next = { ...prev };
        switch (event.action) {
          case 'show':            next.visibility  = 'show';    break;
          case 'hide':            next.visibility  = 'hide';    break;
          case 'start':           next.status      = 'running'; break;
          case 'stop':            next.status      = 'stopped'; break;
          case 'set_sensitivity': next.sensitivity = event.value; break;
          case 'set_manual': next.status = 'running'; next.resolverMode = 'manual'; break;
          case 'set_auto':   next.status = 'running'; next.resolverMode = 'auto';   break;
          case 'set_disturbance':
            if (event.value === false) {
              next.disturbanceActive = false;
            } else {
              next.disturbanceActive = true;
              if (typeof event.value === 'string') {
                next.disturbance = { preset: event.value as DisturbancePreset };
                if (next.primaryTask.kind === 'regulator') {
                  next.primaryTask = {
                    ...next.primaryTask,
                    disturbancePreset: event.value as DisturbancePreset,
                  };
                }
              }
            }
            break;
        }
        return next;
      });

    } else if (event.target === 'instruction') {
      if (event.action === 'set_instruction') {
        const val = event.value;

        if (!val) {
          setCurrentInstruction(null);
          const expiring = activeCalloutRef.current;
          if (expiring && sessionId) {
            DB.logTaskInterval(sessionId, {
              t, eventType: 'callout_expired',
              calloutId: expiring.id,
              rmseAtEvent:  latestRmseRef.current  || undefined,
              pitchAtEvent: latestPitchRef.current || undefined,
              rollAtEvent:  latestRollRef.current  || undefined,
            });
          }
          activeCalloutRef.current = null;
          setActiveCallout(null);

        } else if (typeof val === 'string') {
          setCurrentInstruction(val);

        } else {
          const info = val as {
            text: string;
            audio: 'voice' | 'chime' | 'none';
            calloutId: string;
            param?: 'IAS' | 'ALT' | 'HDG' | 'VS';
            expectedValue?: number;
          };
          setCurrentInstruction(info.text);

          const callout: ActiveCallout = {
            id:    info.calloutId,
            text:  info.text,
            audio: info.audio,
            param: info.param,
            expectedValue: info.expectedValue,
          };
          activeCalloutRef.current = callout;
          setActiveCallout(callout);

          if (sessionId) {
            DB.logTaskInterval(sessionId, {
              t, eventType: 'callout_issued',
              calloutId: info.calloutId,
              value: info.text,
              rmseAtEvent:  latestRmseRef.current  || undefined,
              pitchAtEvent: latestPitchRef.current || undefined,
              rollAtEvent:  latestRollRef.current  || undefined,
            });
          }

          if (info.audio === 'chime') {
            AudioService.playTargetApproaching();
          } else if (info.audio === 'voice' && typeof window !== 'undefined' && window.speechSynthesis) {
            const utt = new SpeechSynthesisUtterance(info.text);
            window.speechSynthesis.cancel();
            window.speechSynthesis.speak(utt);
          }
        }
      }
    }
  }, [sessionIdRef, latestRmseRef, latestEcsRef, latestPitchRef, latestRollRef]);

  useEffect(() => {
    if (!isRunning || !scenario) {
      lastTickRef.current = Date.now();
      return;
    }

    const maxDuration = scenario.task_duration;

    // Surface the scenario's disturbance preset to the tracking state.
    const scenarioDist = (scenario as unknown as { disturbance?: DisturbanceConfig }).disturbance;
    const primaryTask = normalisePrimaryTask(
      (scenario as unknown as { primaryTask?: PrimaryTaskConfig }).primaryTask
      ?? (scenarioDist ? { kind: 'regulator', disturbancePreset: scenarioDist.preset } : undefined),
    );
    if (scenarioDist) {
      setTrackingState(prev => ({
        ...prev,
        disturbance: { preset: scenarioDist.preset },
        disturbanceActive: prev.disturbanceActive ?? true,
        primaryTask,
      }));
    } else {
      setTrackingState(prev => ({ ...prev, primaryTask }));
    }

    const interval = setInterval(() => {
      const now = Date.now();
      const dt  = (now - lastTickRef.current) / 1000;
      lastTickRef.current = now;

      setTimeElapsed(prev => {
        const t = prev + dt;
        currentTimeRef.current = t;

        if (t >= maxDuration) {
          setIsRunning(false);
          setTrackingState(IDLE_TRACKING);
          setOutcome('completed');
          return t;
        }

        scenario.events.forEach((ev, idx) => {
          if (eventsHandled.current.has(idx)) return;
          if (ev.time > t) return;                 // `time` acts as the not-before floor

          if (!ev.trigger) {
            // Time-only dispatch (the v2.0 / pre-Sprint-7 default).
            processEvent(ev);
            eventsHandled.current.add(idx);
            return;
          }
          // Reactive trigger — gate dispatch on the condition.
          if (evaluateTrigger(ev.trigger, idx, t, triggerStateRef.current, latestRmseRef.current)) {
            processEvent(ev);
            eventsHandled.current.add(idx);
            triggerStateRef.current.delete(idx);
          }
        });

        return t;
      });
    }, 100);

    return () => clearInterval(interval);
  }, [isRunning, scenario, processEvent]);

  const start = useCallback(() => {
    if (!scenario) return;
    // Idempotent: ignore start while a terminal outcome is in play or while already running.
    // The host must call reset() to clear state before starting another run.
    if (outcome !== null) return;
    if (isRunning) return;
    lastTickRef.current = Date.now();
    setIsRunning(true);
  }, [scenario, outcome, isRunning]);

  const abandon = useCallback((_reason?: string) => {
    // The reason is consumed by PFDHost's session-end pipeline, which reads it
    // from the outcome alongside the engine state. Engine just records the
    // terminal transition.
    if (!isRunning) return;
    setIsRunning(false);
    setTrackingState(IDLE_TRACKING);
    setOutcome('abandoned');
  }, [isRunning]);

  const completeCallout = useCallback((calloutId?: string) => {
    const current = activeCalloutRef.current;
    if (!current) return;
    if (calloutId && current.id !== calloutId) return;
    setCurrentInstruction(null);
    activeCalloutRef.current = null;
    setActiveCallout(null);
  }, []);

  const reset = useCallback(() => {
    setIsRunning(false);
    setTimeElapsed(0);
    setCurrentInstruction(null);
    activeCalloutRef.current = null;
    setActiveCallout(null);
    eventsHandled.current.clear();
    triggerStateRef.current.clear();
    setTrackingState(IDLE_TRACKING);
    setOutcome(null);
  }, []);

  return {
    timeElapsed,
    isRunning,
    trackingState,
    currentInstruction,
    activeCallout,
    outcome,
    scenarioCompleted: outcome === 'completed',
    start,
    abandon,
    completeCallout,
    reset,
  };
}

// ── Reactive trigger evaluator (Sprint 007 Ticket 03, ADR 0011) ─────────────

/**
 * Pure evaluator for a `ScenarioEventTrigger`. Returns true iff the
 * trigger condition is currently met. Mutates the shared
 * `sustainedState` map to remember the moment each event first
 * crossed its threshold — without that, a trigger asking for "RMSE >
 * 5° for at least 4s sustained" couldn't distinguish a sustained
 * breach from a four-second-spaced sequence of spikes.
 *
 * Exported for testing; the hook calls it inside the tick loop.
 */
export function evaluateTrigger(
  trigger:        ScenarioEventTrigger,
  eventIdx:       number,
  currentTimeS:   number,
  sustainedState: Map<number, number | null>,
  currentRmse:    number,
): boolean {
  if (trigger.kind === 'rmse_exceeds') {
    const above = currentRmse > trigger.threshold;
    if (!above) {
      // Reset sustained-start any time the condition is unmet so a brief
      // dip below the threshold restarts the clock.
      sustainedState.set(eventIdx, null);
      return false;
    }
    const sustainedStartT = sustainedState.get(eventIdx) ?? null;
    if (sustainedStartT === null) {
      sustainedState.set(eventIdx, currentTimeS);
      // First tick above threshold — duration is 0, not yet sustained.
      return trigger.sustainedForS === 0;
    }
    return currentTimeS - sustainedStartT >= trigger.sustainedForS;
  }
  // Exhaustive over the union; future trigger kinds fall through to false
  // until they have an explicit case.
  return false;
}
