import type { PrimaryTaskConfig, DisturbancePreset } from '../sim/primaryControl';
export type { DisturbancePreset } from '../sim/primaryControl';

/**
 * Scenario data schema — kept structurally compatible with v1 so PFDHost
 * and the modalities can work with scenarios end-to-end once the new
 * simulator/scenario builder lands.
 *
 * Notes for Sprint 00:
 *   - Disturbance/sensitivity/auto-solver fields are accepted but the stubbed
 *     scenario engine does not act on them.
 *   - The compiler/generator that derived `events` from a callout schedule is
 *     not ported; for now scenarios populate `events` directly.
 */

export type EventAction =
  | 'start'
  | 'stop'
  | 'show'
  | 'hide'
  | 'set_auto'
  | 'set_manual'
  | 'set_sensitivity'
  | 'set_instruction'
  | 'set_disturbance';

/**
 * Reactive trigger that gates an event's dispatch (Sprint 007 Ticket 03,
 * ADR 0011 Decision 4). When `trigger` is present on a `ScenarioEvent`,
 * the event fires when the trigger condition is met AND `time` has
 * been reached (time acts as a not-before floor). When `trigger` is
 * absent, the event fires at `time` exactly as before — the existing
 * time-only behaviour is preserved as the default.
 *
 * Sprint 007 ships one trigger kind as a proof-of-concept. The
 * discriminated-union shape is intentional so additional kinds
 * (`pattern_committed`, `time_in_phase`, `metric_below_threshold`,
 * etc.) can be added in follow-up sprints without churning consumers.
 */
export type ScenarioEventTrigger =
  | {
      kind:          'rmse_exceeds';
      /** Threshold in degrees. Fires when RMSE has been strictly above this value… */
      threshold:     number;
      /** …continuously for at least this many seconds. */
      sustainedForS: number;
    };

export interface ScenarioEvent {
  time:    number;
  target:  'tracking' | 'instruction';
  action:  EventAction;
  value?:  any;
  trigger?: ScenarioEventTrigger;
}

// The scenario/session type vocabulary — the single runtime source of truth.
// The Python report pipeline reads the same list from predictor_table.json
// (drift-guarded by flidisPredictor.fixture.test.ts), so the vocabulary is
// defined once and never hardcoded in two languages.
//
// A `baseline` scenario runs the primary task only (no callouts) as a secondary-
// free reference; the report matches it to dual-task cells by load, ignoring the
// modality tag (a primary-only run is modality-agnostic).
export const SCENARIO_TYPES = ['practice', 'experiment', 'baseline'] as const;
export type ScenarioType = (typeof SCENARIO_TYPES)[number];
export type SessionType = ScenarioType;

export interface Scenario {
  id:            string;
  name:          string;
  scenarioType:  ScenarioType;
  task_duration: number;
  primaryTask?:  PrimaryTaskConfig;
  events:        ScenarioEvent[];
  description?:  string;
}

export type { AssessmentConfig } from '../assessments/types';

export type InteractionStyleOption =
  | 'slider'
  | 'keypad'
  | 'speech'
  | 'hands-free'
  | 'multimodal'
  | 'direct';

export interface DisturbanceConfig {
  preset:          DisturbancePreset;
  trialDurationS?: number;
  startTime?:      number;
}

export interface CallOut {
  id:       string;
  time:     number;
  duration: number;
  text:     string;
  audio:    'voice' | 'chime' | 'none';
  param:    'IAS' | 'ALT' | 'HDG' | 'VS';
  value:    number;
}

export interface GeneratedScenario {
  id:                   string;
  name:                 string;
  scenarioType:         ScenarioType;
  description?:         string;
  task_duration:        number;
  requireParticipantId: boolean;
  wakeWord?:            string;
  primaryTask?:         PrimaryTaskConfig;
  disturbance:          DisturbanceConfig;
  disturbanceActive?:   boolean;
  sensitivity:          number;
  autoSolverEnabled:    boolean;
  autoSolverWindows:    { startTime: number; endTime: number }[];
  callOuts:             CallOut[];
  assessments?:         import('../assessments/types').AssessmentConfig[];
  events:               ScenarioEvent[];
}
