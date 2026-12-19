export type PrimaryTaskKind = 'regulator' | 'attitude-tracking' | 'precision-acquisition';
export type DisturbancePreset = 'low' | 'high';
export type TrackingPhase = 'baseline' | 'pre-acquisition' | 'active-acquisition' | 'sustained-hold';

export interface RegulatorPrimaryTask {
  kind: 'regulator';
  disturbancePreset: DisturbancePreset;
  disturbanceSeed: number;
  disturbanceOnsetS: number;
  targetPitch: number;
  targetRoll: number;
}

export interface AttitudeTrackingPrimaryTask {
  kind: 'attitude-tracking';
  backgroundCondition: 'null' | 'coupled' | 'decoupled';
  plantGain: number;
  targetAmplitudePitch: number;
  targetAmplitudeRoll: number;
  targetPeriodS: number;
}

export interface PrecisionAcquisitionPrimaryTask {
  kind: 'precision-acquisition';
  targetPitch: number;
  targetRoll: number;
  holdToleranceDeg: number;
  holdDurationS: number;
}

export type PrimaryTaskConfig =
  | RegulatorPrimaryTask
  | AttitudeTrackingPrimaryTask
  | PrecisionAcquisitionPrimaryTask;

export const DEFAULT_REGULATOR_TASK: RegulatorPrimaryTask = {
  kind: 'regulator',
  disturbancePreset: 'low',
  disturbanceSeed: 2026,
  // Raised-cosine onset envelope ramp-up time (seconds). Bumped from 2 → 4
  // on 2026-05-20 to give the participant more time to stabilize before
  // the disturbance reaches full amplitude.
  disturbanceOnsetS: 4,
  targetPitch: 0,
  targetRoll: 0,
};

export const DEFAULT_PRIMARY_TASK: PrimaryTaskConfig = DEFAULT_REGULATOR_TASK;

export const DEFAULT_ATTITUDE_TRACKING_TASK: AttitudeTrackingPrimaryTask = {
  kind: 'attitude-tracking',
  backgroundCondition: 'coupled',
  plantGain: 1,
  targetAmplitudePitch: 6,
  targetAmplitudeRoll: 12,
  targetPeriodS: 18,
};

export const DEFAULT_PRECISION_ACQUISITION_TASK: PrecisionAcquisitionPrimaryTask = {
  kind: 'precision-acquisition',
  targetPitch: 7,
  targetRoll: -10,
  holdToleranceDeg: 3,
  holdDurationS: 4,
};

interface DisturbanceComponent {
  amplitude: number;
  frequencyHz: number;
  phaseRad: number;
}

export interface SumOfSinesDisturbance {
  preset: DisturbancePreset;
  onsetS: number;
  pitch: DisturbanceComponent[];
  roll: DisturbanceComponent[];
}

export interface DisturbanceRate {
  pitch: number;
  roll: number;
}

export interface AttitudeTarget {
  pitch: number;
  roll: number;
}

export interface PrecisionHoldState {
  holdProgressS: number;
  hasEnteredTolerance: boolean;
}

export interface PrecisionHoldFrame {
  phase: TrackingPhase;
  holdProgressS: number;
  inTolerance: boolean;
  holdComplete: boolean;
}

export interface MetricAccumulator {
  frames: number;
  /** Sum of dt (s) over accumulated frames — the divisor for time-weighted means. */
  totalTime: number;
  /** Time-weighted: Σ ‖e‖² · dt. */
  errorSquareSum: number;
  /** McRuer stick energy: Σ ‖u‖² · dt. */
  stickEnergy: number;
  /** Legacy ∫‖u‖ dt — retained for the deprecated ECS denominator + back-compat. */
  controlEffort: number;
  /** Legacy Σ max(0, Δ‖e‖) — deprecated ECS numerator. */
  disturbanceCorrection: number;
  previousErrorMagnitude: number | null;
}

export interface MetricFrame {
  pitchError: number;
  rollError: number;
  errorMagnitude: number;
  /** Time-weighted RMSE (ADR 0023). */
  rmse: number;
  nrmse: number;
  /** McRuer stick RMS: √(stickEnergy / totalTime). The "Control Effort" HUD value. */
  stickRms: number;
  /** McRuer stick energy: Σ ‖u‖² · dt. */
  stickEnergy: number;
  /** @deprecated legacy ∫‖u‖ dt — kept for back-compat; use stickEnergy / stickRms. */
  controlEffort: number;
  /** @deprecated legacy ECS bits — superseded by CCF/DRR (derive-on-read). */
  dcContrib: number;
  ceContrib: number;
  ecs: number;
  ecsDcSumTotal: number;
  ecsCeSumTotal: number;
}

/**
 * The disturbance sum-of-sines frequency grid. The first 7 are the `low`
 * preset; all 10 are `high`. Exported so the spectral-metric layer can target
 * the exact frequencies the disturbance injects power at (CCF / DRR).
 */
export const FREQUENCY_GRID_HZ = [
  0.017, 0.037, 0.061, 0.091, 0.137,
  0.211, 0.317, 0.463, 0.719, 1.103,
] as const;

// Per-axis RMS of the rate disturbance (°/s). Doubled from the original
// low:1 / high:2 (2026-06-06) to widen the difficulty axis. HIGH is now
// established at 4 °/s: the saturation pilot cleared the pitch-axis
// control-authority concern, so 4 is the committed value and the 3 °/s
// comparison fallback is retired (see docs/thesis/disturbance-gain-implications.md
// §6). The golden disturbance test pins the `low` preset only.
const PRESET_RMS_DEG_PER_SEC: Record<DisturbancePreset, number> = {
  low: 2,
  high: 4,
};

const PRESET_COMPONENT_COUNT: Record<DisturbancePreset, number> = {
  low: 7,
  high: 10,
};

/** Frequencies (Hz) the given preset injects disturbance power at. */
export function disturbanceFrequencies(preset: DisturbancePreset): number[] {
  return FREQUENCY_GRID_HZ.slice(0, PRESET_COMPONENT_COUNT[preset]);
}

/** Default NRMSE normaliser (deg). Scenarios may override via config (ADR 0023). */
export const DEFAULT_ERROR_NORMALISER_DEG = 90;

export function normalisePrimaryTask(input?: Partial<PrimaryTaskConfig> | null): PrimaryTaskConfig {
  if (!input?.kind) return DEFAULT_PRIMARY_TASK;

  if (input.kind === 'attitude-tracking') {
    return {
      kind: 'attitude-tracking',
      backgroundCondition: input.backgroundCondition ?? 'null',
      plantGain: input.plantGain ?? 1,
      targetAmplitudePitch: input.targetAmplitudePitch ?? DEFAULT_ATTITUDE_TRACKING_TASK.targetAmplitudePitch,
      targetAmplitudeRoll: input.targetAmplitudeRoll ?? DEFAULT_ATTITUDE_TRACKING_TASK.targetAmplitudeRoll,
      targetPeriodS: input.targetPeriodS ?? DEFAULT_ATTITUDE_TRACKING_TASK.targetPeriodS,
    };
  }

  if (input.kind === 'precision-acquisition') {
    return {
      kind: 'precision-acquisition',
      targetPitch: input.targetPitch ?? DEFAULT_PRECISION_ACQUISITION_TASK.targetPitch,
      targetRoll: input.targetRoll ?? DEFAULT_PRECISION_ACQUISITION_TASK.targetRoll,
      holdToleranceDeg: input.holdToleranceDeg ?? DEFAULT_PRECISION_ACQUISITION_TASK.holdToleranceDeg,
      holdDurationS: input.holdDurationS ?? DEFAULT_PRECISION_ACQUISITION_TASK.holdDurationS,
    };
  }

  const regulator = input as Partial<RegulatorPrimaryTask>;
  return {
    kind: 'regulator',
    disturbancePreset: regulator.disturbancePreset ?? DEFAULT_REGULATOR_TASK.disturbancePreset,
    disturbanceSeed: regulator.disturbanceSeed ?? DEFAULT_REGULATOR_TASK.disturbanceSeed,
    disturbanceOnsetS: regulator.disturbanceOnsetS ?? DEFAULT_REGULATOR_TASK.disturbanceOnsetS,
    targetPitch: regulator.targetPitch ?? DEFAULT_REGULATOR_TASK.targetPitch,
    targetRoll: regulator.targetRoll ?? DEFAULT_REGULATOR_TASK.targetRoll,
  };
}

export function createSumOfSinesDisturbance(
  preset: DisturbancePreset,
  seed = DEFAULT_REGULATOR_TASK.disturbanceSeed,
  onsetS = DEFAULT_REGULATOR_TASK.disturbanceOnsetS,
): SumOfSinesDisturbance {
  const count = PRESET_COMPONENT_COUNT[preset];
  const rms = PRESET_RMS_DEG_PER_SEC[preset];
  const amplitude = rms / Math.sqrt(count / 2);
  const rand = mulberry32(seed);

  // Pitch and roll get independent random phases simply by drawing from the
  // same seeded stream sequentially (makeAxis() consumes `count` draws each).
  // No phase offset is applied: adding a constant to a uniform[0,1) value mod 1
  // is still uniform[0,1), so an offset would not change the decorrelation the
  // independent draws already provide.
  const makeAxis = (): DisturbanceComponent[] =>
    FREQUENCY_GRID_HZ.slice(0, count).map(frequencyHz => ({
      frequencyHz,
      amplitude,
      phaseRad: 2 * Math.PI * rand(),
    }));

  return {
    preset,
    onsetS,
    pitch: makeAxis(),
    roll: makeAxis(),
  };
}

export function sampleDisturbance(
  disturbance: SumOfSinesDisturbance,
  t: number,
  active = true,
  startTimeS = 0,
): DisturbanceRate {
  if (!active) return { pitch: 0, roll: 0 };
  const envelope = raisedCosineEnvelope(t - startTimeS, disturbance.onsetS);
  if (envelope === 0) return { pitch: 0, roll: 0 };
  return {
    pitch: envelope * sampleAxis(disturbance.pitch, t),
    roll: envelope * sampleAxis(disturbance.roll, t),
  };
}

export function sampleAttitudeTrackingTarget(
  task: AttitudeTrackingPrimaryTask,
  t: number,
): AttitudeTarget {
  const period = Math.max(1, task.targetPeriodS);
  const phase = (2 * Math.PI * t) / period;

  if (task.backgroundCondition === 'decoupled') {
    return {
      pitch: task.targetAmplitudePitch * Math.sin(phase),
      roll: task.targetAmplitudeRoll * Math.sin(phase * 1.37 + Math.PI / 3),
    };
  }

  if (task.backgroundCondition === 'null') {
    return {
      pitch: task.targetAmplitudePitch * Math.sin(phase),
      roll: 0,
    };
  }

  return {
    pitch: task.targetAmplitudePitch * Math.sin(phase),
    roll: task.targetAmplitudeRoll * Math.sin(phase + Math.PI / 2),
  };
}

export function sampleAttitudeTrackingBackground(
  task: AttitudeTrackingPrimaryTask,
  t: number,
): DisturbanceRate {
  if (task.backgroundCondition === 'null') return { pitch: 0, roll: 0 };

  const phase = 2 * Math.PI * t / 11;
  const magnitude = task.backgroundCondition === 'coupled' ? 0.35 : 0.5;

  if (task.backgroundCondition === 'coupled') {
    const rate = magnitude * Math.sin(phase);
    return { pitch: rate, roll: rate };
  }

  return {
    pitch: magnitude * Math.sin(phase),
    roll: magnitude * Math.sin(phase * 1.9 + Math.PI / 5),
  };
}

export function getPrecisionAcquisitionTarget(
  task: PrecisionAcquisitionPrimaryTask,
): AttitudeTarget {
  return {
    pitch: task.targetPitch,
    roll: task.targetRoll,
  };
}

export function createPrecisionHoldState(): PrecisionHoldState {
  return {
    holdProgressS: 0,
    hasEnteredTolerance: false,
  };
}

export function updatePrecisionHold(
  state: PrecisionHoldState,
  args: {
    errorMagnitude: number;
    holdToleranceDeg: number;
    holdDurationS: number;
    dt: number;
  },
): { next: PrecisionHoldState; frame: PrecisionHoldFrame } {
  const inTolerance = args.errorMagnitude <= args.holdToleranceDeg;
  const holdProgressS = inTolerance ? state.holdProgressS + args.dt : 0;
  const hasEnteredTolerance = state.hasEnteredTolerance || inTolerance;
  const holdComplete = holdProgressS >= args.holdDurationS;
  const phase: TrackingPhase = holdComplete || inTolerance
    ? 'sustained-hold'
    : hasEnteredTolerance
      ? 'active-acquisition'
      : 'pre-acquisition';

  return {
    next: {
      holdProgressS,
      hasEnteredTolerance,
    },
    frame: {
      phase,
      holdProgressS,
      inTolerance,
      holdComplete,
    },
  };
}

export function createMetricAccumulator(): MetricAccumulator {
  return {
    frames: 0,
    totalTime: 0,
    errorSquareSum: 0,
    stickEnergy: 0,
    controlEffort: 0,
    disturbanceCorrection: 0,
    previousErrorMagnitude: null,
  };
}

export function updateMetrics(
  acc: MetricAccumulator,
  args: {
    pitch: number;
    roll: number;
    targetPitch: number;
    targetRoll: number;
    stickX: number;
    stickY: number;
    dt: number;
    /** NRMSE normaliser (deg). Defaults to DEFAULT_ERROR_NORMALISER_DEG. */
    errorNormaliserDeg?: number;
  },
): { next: MetricAccumulator; frame: MetricFrame } {
  const pitchError = args.pitch - args.targetPitch;
  const rollError = args.roll - args.targetRoll;
  const errorMagnitude = Math.hypot(pitchError, rollError);
  const stickMag = Math.hypot(args.stickX, args.stickY);

  // McRuer: time-weighted error power and stick energy.
  const frames = acc.frames + 1;
  const totalTime = acc.totalTime + args.dt;
  const errorSquareSum = acc.errorSquareSum + errorMagnitude * errorMagnitude * args.dt;
  const stickEnergy = acc.stickEnergy + stickMag * stickMag * args.dt;
  const rmse = totalTime > 0 ? Math.sqrt(errorSquareSum / totalTime) : 0;
  const stickRms = totalTime > 0 ? Math.sqrt(stickEnergy / totalTime) : 0;
  const normaliser = args.errorNormaliserDeg ?? DEFAULT_ERROR_NORMALISER_DEG;
  const nrmse = normaliser > 0 ? rmse / normaliser : 0;

  // Legacy ECS bits — deprecated by CCF/DRR but kept populated so existing
  // tracking-sample consumers and the legacy export column keep working.
  const dcContrib = acc.previousErrorMagnitude === null
    ? 0
    : Math.max(0, acc.previousErrorMagnitude - errorMagnitude);
  const ceContrib = stickMag * args.dt;
  const controlEffort = acc.controlEffort + ceContrib;
  const disturbanceCorrection = acc.disturbanceCorrection + dcContrib;
  const ecs = controlEffort > 0 ? disturbanceCorrection / controlEffort : 0;

  const next: MetricAccumulator = {
    frames,
    totalTime,
    errorSquareSum,
    stickEnergy,
    controlEffort,
    disturbanceCorrection,
    previousErrorMagnitude: errorMagnitude,
  };

  return {
    next,
    frame: {
      pitchError,
      rollError,
      errorMagnitude,
      rmse,
      nrmse,
      stickRms,
      stickEnergy,
      controlEffort,
      dcContrib,
      ceContrib,
      ecs,
      ecsDcSumTotal: disturbanceCorrection,
      ecsCeSumTotal: controlEffort,
    },
  };
}

function sampleAxis(components: readonly DisturbanceComponent[], t: number): number {
  return components.reduce(
    (sum, c) => sum + c.amplitude * Math.sin(2 * Math.PI * c.frequencyHz * t + c.phaseRad),
    0,
  );
}

function raisedCosineEnvelope(t: number, onsetS: number): number {
  if (onsetS <= 0) return 1;
  if (t <= 0) return 0;
  if (t >= onsetS) return 1;
  return 0.5 - 0.5 * Math.cos(Math.PI * t / onsetS);
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a += 0x6D2B79F5;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
