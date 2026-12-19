/**
 * Pattern validator — enforces the structural invariants from
 * v2.1 ADR 0012 §"Validator behaviour" plus the v2.2 extensions
 * recorded in [ADR 0004](../../../docs/adr/0004-adopt-structural-spec-language.md).
 *
 * Returns a list of errors (each with a node-path) rather than throwing,
 * so the eventual scenario builder can surface multiple problems inline.
 * For tests, `validateOrThrow(p)` is provided as a one-liner that throws
 * on the first error.
 */

import {
  type Pattern,
  type CompositionNode,
  type AtomNode,
  type IterationNode,
  type FusionNode,
  type Modality,
  type WickensDimension,
  CONTINUOUS_ROLES,
  MECHANISMS_BY_MODALITY,
  PATTERN_ID_REGEX,
} from './types';
import { deriveChannelLoadSummary, deriveModalitySignature } from './derive';

const MODALITY_CHANNELS: ReadonlySet<string> = new Set<Modality>(['touch', 'voice', 'physical']);

// ── Result shape ────────────────────────────────────────────────────────────

export interface ValidationError {
  /** Slash-separated traversal path from pattern root, e.g. 'composition/children[1]/terminator'. */
  path: string;
  /** Stable error code so test assertions don't depend on message wording. */
  code: ValidationErrorCode;
  /** Human-readable explanation. */
  message: string;
}

export type ValidationErrorCode =
  // ID format
  | 'invalid_id'
  // Pattern shape
  | 'invalid_modality_signature'
  | 'invalid_channel_load_summary'
  // Pattern kind invariants
  | 'continuous_must_be_single_atom'
  | 'continuous_role_invalid'
  | 'continuous_forbids_accumulator'
  | 'continuous_forbids_abort'
  | 'transactional_requires_accumulator'
  | 'transactional_requires_abort'
  // Composition shape
  | 'sequence_empty'
  | 'choice_too_few_children'
  | 'parallel_too_few_children'
  | 'fusion_too_few_children'
  | 'fusion_missing_window'
  | 'iteration_bounds_invalid'
  // Atom shape
  | 'mechanism_modality_incompatible'
  | 'mapping_requires_continuous'
  // Timing
  | 'timing_constraint_misplaced';

export type ValidationResult =
  | { ok: true; pattern: Pattern }
  | { ok: false; errors: ValidationError[] };

// ── Public API ──────────────────────────────────────────────────────────────

export function validate(pattern: Pattern): ValidationResult {
  const errors: ValidationError[] = [];

  validateId(pattern, errors);
  validateKindInvariants(pattern, errors);
  validateModalitySignature(pattern, errors);
  validateChannelLoadSummary(pattern, errors);
  validateNode(pattern.composition, 'composition', errors);

  return errors.length === 0
    ? { ok: true, pattern }
    : { ok: false, errors };
}

export function validateOrThrow(pattern: Pattern): Pattern {
  const result = validate(pattern);
  if (!result.ok) {
    const summary = result.errors
      .map(e => `[${e.code}] ${e.path}: ${e.message}`)
      .join('\n');
    throw new Error(`Pattern '${pattern.id}' failed validation:\n${summary}`);
  }
  return result.pattern;
}

// ── ID format ───────────────────────────────────────────────────────────────

function validateId(pattern: Pattern, errors: ValidationError[]): void {
  if (!PATTERN_ID_REGEX.test(pattern.id)) {
    errors.push({
      path: 'id',
      code: 'invalid_id',
      message:
        `'${pattern.id}' is not a valid pattern ID. Use the dotted hierarchy ` +
        `<channel>.<mechanism>[.<variant>] with hyphens only inside a level ` +
        `(e.g. 'physical.joystick.attitude-tracking'). All lowercase.`,
    });
    return;
  }

  const channel = getIdChannel(pattern.id);
  if (!isModality(channel)) {
    errors.push({
      path: 'id',
      code: 'invalid_id',
      message:
        `'${pattern.id}' starts with unknown modality channel '${channel}'. ` +
        `Use one of [${[...MODALITY_CHANNELS].join(', ')}].`,
    });
  }
}

// ── Pattern-kind invariants ─────────────────────────────────────────────────

function validateKindInvariants(pattern: Pattern, errors: ValidationError[]): void {
  if (pattern.kind === 'continuous') {
    if (pattern.composition.kind !== 'atom') {
      errors.push({
        path: 'composition',
        code: 'continuous_must_be_single_atom',
        message:
          `Continuous-kind patterns must be a single atom node, got '${pattern.composition.kind}'.`,
      });
    } else {
      const atom = pattern.composition.atom;
      if (!CONTINUOUS_ROLES.has(atom.role)) {
        errors.push({
          path: 'composition/atom/role',
          code: 'continuous_role_invalid',
          message:
            `Continuous-kind patterns require role ∈ { regulation, pursuit, acquisition }, ` +
            `got '${atom.role}'.`,
        });
      }
    }
    if (pattern.accumulator !== undefined) {
      errors.push({
        path: 'accumulator',
        code: 'continuous_forbids_accumulator',
        message:
          'Continuous-kind patterns must not declare an accumulator (live state lives in the tracking stream, not in a per-execution accumulator).',
      });
    }
    if (pattern.abort !== undefined) {
      errors.push({
        path: 'abort',
        code: 'continuous_forbids_abort',
        message:
          'Continuous-kind patterns must not declare an abort policy (termination is the running window).',
      });
    }
  } else {
    if (pattern.accumulator === undefined) {
      errors.push({
        path: 'accumulator',
        code: 'transactional_requires_accumulator',
        message: 'Transactional patterns must declare an accumulator schema.',
      });
    }
    if (pattern.abort === undefined) {
      errors.push({
        path: 'abort',
        code: 'transactional_requires_abort',
        message: 'Transactional patterns must declare an abort policy.',
      });
    }
  }
}

// ── Modality signature ──────────────────────────────────────────────────────

function validateModalitySignature(pattern: Pattern, errors: ValidationError[]): void {
  const declared = new Set<Modality>(pattern.modality_signature);
  const observed = new Set<Modality>(deriveModalitySignature(pattern.composition));

  const sameSize = declared.size === observed.size;
  const sameMembers = [...observed].every(m => declared.has(m));

  if (!sameSize || !sameMembers) {
    errors.push({
      path: 'modality_signature',
      code: 'invalid_modality_signature',
      message:
        `Declared modality_signature [${[...declared].sort().join(', ')}] does not ` +
        `match the union of atom modalities [${[...observed].sort().join(', ')}].`,
    });
  }

  const idChannel = getIdChannel(pattern.id);
  if (isModality(idChannel) && !declared.has(idChannel)) {
    errors.push({
      path: 'modality_signature',
      code: 'invalid_modality_signature',
      message:
        `Pattern id '${pattern.id}' declares channel '${idChannel}', but ` +
        `modality_signature is [${[...declared].sort().join(', ')}]. ` +
        `The id channel must be present in the transitive atom modality set.`,
    });
  }
}

function getIdChannel(id: string): string {
  return id.split('.')[0] ?? '';
}

function isModality(value: string): value is Modality {
  return MODALITY_CHANNELS.has(value);
}

// ── Channel-load summary ────────────────────────────────────────────────────

function validateChannelLoadSummary(pattern: Pattern, errors: ValidationError[]): void {
  const expected = deriveChannelLoadSummary(pattern.composition);
  const actual = pattern.channel_load_summary;

  if (!sameDimensionSet(expected.input, actual.input) ||
      !sameDimensionSet(expected.feedback, actual.feedback)) {
    errors.push({
      path: 'channel_load_summary',
      code: 'invalid_channel_load_summary',
      message:
        'channel_load_summary does not match the union of atom channel-loads. ' +
        'Re-run deriveChannelLoadSummary(composition) or fix the literal.',
    });
  }
}

function dimensionKey(d: WickensDimension): string {
  return `${d.stage}|${d.code}|${d.sensory}|${d.visual_processing}`;
}

function sameDimensionSet(a: WickensDimension[], b: WickensDimension[]): boolean {
  if (a.length !== b.length) return false;
  const keysA = new Set(a.map(dimensionKey));
  return b.every(d => keysA.has(dimensionKey(d)));
}

// ── Composition-node validation ─────────────────────────────────────────────

function validateNode(
  node: CompositionNode,
  path: string,
  errors: ValidationError[],
): void {
  switch (node.kind) {
    case 'atom':
      validateAtomNode(node, path, errors);
      return;

    case 'sequence':
      if (node.children.length < 1) {
        errors.push({
          path, code: 'sequence_empty',
          message: 'sequence must have at least one child.',
        });
      }
      node.children.forEach((c, i) => validateNode(c, `${path}/children[${i}]`, errors));
      return;

    case 'choice':
      if (node.children.length < 2) {
        errors.push({
          path, code: 'choice_too_few_children',
          message: 'choice must have at least two children (it represents an alternation).',
        });
      }
      node.children.forEach((c, i) => validateNode(c, `${path}/children[${i}]`, errors));
      return;

    case 'parallel':
      if (node.children.length < 2) {
        errors.push({
          path, code: 'parallel_too_few_children',
          message: 'parallel must have at least two children.',
        });
      }
      node.children.forEach((c, i) => validateNode(c, `${path}/children[${i}]`, errors));
      return;

    case 'fusion':
      validateFusionNode(node, path, errors);
      return;

    case 'iteration':
      validateIterationNode(node, path, errors);
      return;
  }
}

function validateAtomNode(
  node: AtomNode,
  path: string,
  errors: ValidationError[],
): void {
  const atom = node.atom;

  // Mechanism × modality compatibility
  const allowed = MECHANISMS_BY_MODALITY[atom.modality];
  if (!allowed.has(atom.mechanism)) {
    errors.push({
      path: `${path}/atom`,
      code: 'mechanism_modality_incompatible',
      message:
        `mechanism '${atom.mechanism}' is not valid for modality '${atom.modality}'. ` +
        `Valid: [${[...allowed].join(', ')}].`,
    });
  }

  // mapping requires continuous signal
  if (atom.mapping !== undefined && atom.signal_structure !== 'continuous') {
    errors.push({
      path: `${path}/atom`,
      code: 'mapping_requires_continuous',
      message:
        `mapping is only meaningful when signal_structure='continuous' ` +
        `(got '${atom.signal_structure}'). For symbolic input use 'encoding' instead.`,
    });
  }

  // Channel-load is no longer authored per atom: it is derived from the
  // atom's structure via deriveAtomChannelLoad (ADR 0027). There is thus no
  // authored literal to check for emptiness or drift here. The pattern-level
  // channel_load_summary is still validated against the derived union (see
  // validateChannelLoadSummary).
}

function validateFusionNode(
  node: FusionNode,
  path: string,
  errors: ValidationError[],
): void {
  if (node.children.length < 2) {
    errors.push({
      path, code: 'fusion_too_few_children',
      message: 'fusion must have at least two children (it binds concurrent inputs).',
    });
  }
  if (typeof node.fusion_window !== 'number' || node.fusion_window <= 0) {
    errors.push({
      path, code: 'fusion_missing_window',
      message: 'fusion requires a positive fusion_window (ms).',
    });
  }
  node.children.forEach((c, i) => validateNode(c, `${path}/children[${i}]`, errors));
}

function validateIterationNode(
  node: IterationNode,
  path: string,
  errors: ValidationError[],
): void {
  const { min, max } = node.bounds;
  const maxIsFinite = typeof max === 'number';

  if (min < 0 || (maxIsFinite && (max as number) < min)) {
    errors.push({
      path: `${path}/bounds`,
      code: 'iteration_bounds_invalid',
      message: `bounds invalid: { min: ${min}, max: ${String(max)} }. Require min ≥ 0 and max ≥ min.`,
    });
  }

  // The terminator is structurally required (it's a TS field, not optional),
  // so iteration always has a structural way out. Per-node timing has been
  // removed; the task-boundary `incomplete` close is the universal exit.

  validateNode(node.child, `${path}/child`, errors);
  validateNode(node.terminator, `${path}/terminator`, errors);
}

