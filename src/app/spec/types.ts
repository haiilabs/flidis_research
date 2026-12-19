/**
 * Structural specification language for FLIDIS modalities.
 *
 * See [docs/spec-language.md](../../../docs/platform/reference/spec-language.md) for the full
 * vocabulary and [docs/adr/0004-adopt-structural-spec-language.md](../../../docs/adr/0004-adopt-structural-spec-language.md)
 * for the v2.2-specific deviations from the v2.1 trilogy and the ICMI'26
 * paper. This module defines the TypeScript types that mirror the
 * spec language; `validate.ts` enforces the structural invariants the
 * type system can't.
 */

// ── Layer 1: modality channel ────────────────────────────────────────────────

export type Modality = 'touch' | 'voice' | 'physical';

// ── Atom slots ──────────────────────────────────────────────────────────────

/**
 * Continuous-kind roles drive the primary control task: regulator (hold a
 * variable at a goal against disturbance), pursuit (track a moving target),
 * acquisition (drive a state from rest to a target and stabilise).
 *
 * Transactional roles drive the data-entry surface: target_select chooses
 * which setpoint to edit, value_entry produces the value, navigation positions
 * a selector without entering data (e.g. a joystick hat moving to a digit),
 * confirmation commits, mode_activation opens a sub-mode, dismiss cancels.
 */
export type Role =
  | 'regulation' | 'pursuit' | 'acquisition'
  | 'target_select' | 'value_entry' | 'navigation'
  | 'confirmation' | 'mode_activation' | 'dismiss';

export const CONTINUOUS_ROLES: ReadonlySet<Role> = new Set([
  'regulation', 'pursuit', 'acquisition',
] as const);

export type SignalStructure = 'discrete' | 'continuous';

/**
 * Mechanisms are NOT orthogonal to modality. The validator rejects
 * combinations not present in MECHANISMS_BY_MODALITY.
 */
export type Mechanism =
  // touch
  | 'tap' | 'double-tap' | 'long-press' | 'drag' | 'scroll-gesture' | 'pinch'
  // voice
  | 'wake-word' | 'command-utterance' | 'digit-utterance' | 'confirm-utterance'
  // physical
  | 'button-press' | 'hat-direction' | 'axis-displacement';

export const MECHANISMS_BY_MODALITY: Readonly<Record<Modality, ReadonlySet<Mechanism>>> = {
  touch: new Set<Mechanism>([
    'tap', 'double-tap', 'long-press', 'drag', 'scroll-gesture', 'pinch',
  ]),
  voice: new Set<Mechanism>([
    'wake-word', 'command-utterance', 'digit-utterance', 'confirm-utterance',
  ]),
  physical: new Set<Mechanism>([
    'button-press', 'hat-direction', 'axis-displacement',
  ]),
};

/** Continuous-control input scheme. Only meaningful when signal_structure = continuous. */
export type Mapping = 'absolute' | 'relative' | 'rate';

/** Symbolic / language input scheme. Distinct from mapping. */
export type Encoding =
  | 'symbolic' | 'numeric' | 'categorical' | 'natural_language' | 'constrained_language';

export type TemporalProfile = 'instant' | 'sustained' | 'hold-release' | 'wake-listen';

export type FeedbackChannel = 'visual' | 'auditory' | 'proprioceptive' | 'none';
export type FeedbackTiming = 'immediate' | 'on-completion' | 'continuous' | 'delayed';

export type ConfirmationStrategy =
  | 'implicit-by-effect' | 'implicit-by-feedback' | 'explicit-non-modal' | 'explicit-modal';

// ── Wickens 4D channel-load ─────────────────────────────────────────────────

export type Stage = 'perception' | 'cognition' | 'response';
export type Code = 'verbal' | 'spatial';
export type Sensory = 'visual' | 'auditory' | 'tactile' | 'proprioceptive';
export type VisualProcessing = 'focal' | 'ambient' | 'n/a';

export interface WickensDimension {
  stage: Stage;
  code: Code;
  sensory: Sensory;
  visual_processing: VisualProcessing;
}

export interface ChannelLoad {
  input: WickensDimension[];
  feedback: WickensDimension[];
}

// ── Atom ────────────────────────────────────────────────────────────────────

export interface Atom {
  modality: Modality;
  role: Role;
  signal_structure: SignalStructure;
  mechanism: Mechanism;
  mapping?: Mapping;
  encoding?: Encoding;
  temporal_profile: TemporalProfile;
  feedback: { channel: FeedbackChannel; timing: FeedbackTiming };
  confirmation_strategy: ConfirmationStrategy;
}

// ── Composition operators ───────────────────────────────────────────────────

export type CompositionNode =
  | AtomNode
  | SequenceNode
  | ChoiceNode
  | IterationNode
  | ParallelNode
  | FusionNode;

export interface AtomNode {
  kind: 'atom';
  atom: Atom;
  timing?: AtomTiming;
}

export interface SequenceNode {
  kind: 'sequence';
  /** Ordered, ≥ 1. Each child completes before the next begins. */
  children: CompositionNode[];
  timing?: SequenceTiming;
}

export interface ChoiceNode {
  kind: 'choice';
  /** Unordered, ≥ 2. Exactly one child fires. */
  children: CompositionNode[];
  timing?: NodeTiming;
}

export interface IterationNode {
  kind: 'iteration';
  child: CompositionNode;
  /** Required: distinct sub-tree that signals end of iteration. */
  terminator: CompositionNode;
  bounds: { min: number; max: number | 'infinity' };
  timing?: SequenceTiming;
}

export interface ParallelNode {
  kind: 'parallel';
  /** Unordered, ≥ 2. Concurrent, independent effects. */
  children: CompositionNode[];
  timing?: NodeTiming;
}

export interface FusionNode {
  kind: 'fusion';
  /** Unordered, ≥ 2. Concurrent; effects bind to a single semantic outcome. */
  children: CompositionNode[];
  /** Required for fusion: max spread between concurrent children, in ms. */
  fusion_window: number;
  timing?: NodeTiming;
}

// ── Timing constraint shapes ────────────────────────────────────────────────

export interface NodeTiming {
  // (reserved for future node-level timing constraints)
}

export interface SequenceTiming extends NodeTiming {}

export interface AtomTiming extends NodeTiming {
  /** Minimum hold time before the atom counts as fired (debounce). */
  dwell?: number;
}

// ── Pattern (Layer 3) ───────────────────────────────────────────────────────

export type PatternKind = 'continuous' | 'transactional';

/**
 * Per-pattern accumulator schema. Field shapes are pattern-specific; the
 * grammar specifies access conventions only. Accumulator state is never
 * persisted — only the committed value reaches the data-entry log.
 */
export interface AccumulatorSchema {
  /** Field-name → field-kind. Kind is descriptive; the interpreter trusts it. */
  fields: Record<string, AccumulatorFieldKind>;
  /** Mapping from atom role to which accumulator field it writes / reads. */
  write_rules: AccumulatorWriteRule[];
}

export type AccumulatorFieldKind = 'string' | 'number' | 'boolean' | 'list' | 'enum';

export interface AccumulatorWriteRule {
  role: Role;
  /** Field name; '<field>.append' for list-append semantics. */
  writes?: string;
  reads?: string[];
  /** 'commit' | 'discard' — only meaningful on confirmation/dismiss roles. */
  action?: 'commit' | 'discard';
}

export interface AbortPolicy {
  on_validation_failure: 'discard';
  on_dismiss: 'discard';
}

export interface Pattern {
  /** Three-level dotted ID: <channel>.<mechanism>[.<variant>] */
  id: string;
  display_name: string;
  kind: PatternKind;
  /** Derived from atoms; cached for query speed. Validator confirms. */
  modality_signature: Modality[];
  composition: CompositionNode;
  /** Pattern-level levers (disturbance preset, condition, target). */
  task_config?: Record<string, unknown>;
  /** Required when kind=transactional; forbidden when kind=continuous. */
  accumulator?: AccumulatorSchema;
  /** Required when kind=transactional; forbidden when kind=continuous. */
  abort?: AbortPolicy;
  /** Derived from atoms (union); cached for query speed. Validator confirms. */
  channel_load_summary: ChannelLoad;
}

// ── ID format ───────────────────────────────────────────────────────────────

/**
 * Three-level dotted hierarchy: <channel>.<mechanism>[.<variant>] where
 * variant may be a hyphen-joined compound (e.g. 'attitude-tracking').
 * Channel and mechanism are single lowercase words. Variant is optional.
 *
 * Accepts:  touch.keypad, voice.handsfree, touch.slider.multi,
 *           physical.joystick.regulator, physical.joystick.attitude-tracking
 * Rejects:  Touch.keypad (case), touch.slider-multi (hyphen between levels),
 *           touch.slider.multi.extra (4 levels), touch (1 level)
 */
export const PATTERN_ID_REGEX = /^[a-z]+\.[a-z]+(\.[a-z]+(-[a-z]+)*)?$/;
