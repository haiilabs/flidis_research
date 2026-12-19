/**
 * Validator tests. Each test targets one ValidationErrorCode so an
 * assertion regression points straight at the broken invariant. A
 * happy-path test confirms a fully-valid pattern passes without error.
 */

import { describe, expect, it } from 'vitest';
import { validate, validateOrThrow, type ValidationErrorCode } from './validate';
import { PATTERN_ID_REGEX, type Atom, type Pattern, type WickensDimension } from './types';
import { deriveChannelLoadSummary } from './derive';
import { TOUCH_SLIDER_SINGLE } from './patterns/touch.slider.single';

// ── Test fixtures ───────────────────────────────────────────────────────────

const focal_visual: WickensDimension = {
  stage: 'perception', code: 'spatial', sensory: 'visual', visual_processing: 'focal',
};

// Peripheral confirmation glance emitted as FEEDBACK by transactional atoms
// (ADR 0032 follow-up): the focal visual work is on the INPUT side, so the
// feedback is ambient, not focal.
const ambient_visual: WickensDimension = {
  stage: 'perception', code: 'spatial', sensory: 'visual', visual_processing: 'ambient',
};

const response_proprio: WickensDimension = {
  stage: 'response', code: 'spatial', sensory: 'proprioceptive', visual_processing: 'n/a',
};

const response_tactile: WickensDimension = {
  stage: 'response', code: 'spatial', sensory: 'tactile', visual_processing: 'n/a',
};

const spatial_auditory: WickensDimension = {
  stage: 'perception', code: 'spatial', sensory: 'auditory', visual_processing: 'n/a',
};

// Cognition-stage WM/encode load emitted by verbal-coded value_entry atoms
// (P5, ADR 0027). tapAtom carries encoding: 'numeric', so the value_entry
// atom in validTransactional() derives this dimension on its input.
const cognition_verbal: WickensDimension = {
  stage: 'cognition', code: 'verbal', sensory: 'auditory', visual_processing: 'n/a',
};

// Visuospatial WM / estimation load emitted by continuous-control and
// navigation atoms (P6, ADR 0030, 2026-06-15). regulatorAtom() is a
// regulation role, so validContinuous() derives this on its input.
const cognition_spatial: WickensDimension = {
  stage: 'cognition', code: 'spatial', sensory: 'visual', visual_processing: 'n/a',
};

/** Minimal valid touch-tap atom for use in test patterns. */
function tapAtom(role: Atom['role']): Atom {
  return {
    modality: 'touch',
    role,
    signal_structure: 'discrete',
    mechanism: 'tap',
    encoding: 'numeric',
    temporal_profile: 'instant',
    feedback: { channel: 'visual', timing: 'immediate' },
    confirmation_strategy: 'implicit-by-feedback',
  };
}

/** Minimal valid joystick-axis atom for continuous-kind tests. */
function regulatorAtom(): Atom {
  return {
    modality: 'physical',
    role: 'regulation',
    signal_structure: 'continuous',
    mechanism: 'axis-displacement',
    mapping: 'rate',
    temporal_profile: 'sustained',
    feedback: { channel: 'visual', timing: 'continuous' },
    confirmation_strategy: 'implicit-by-effect',
  };
}

/** Build a minimal valid transactional pattern (touch.keypad-like). */
function validTransactional(): Pattern {
  const ts = tapAtom('target_select');
  const ve = tapAtom('value_entry');
  const ok = tapAtom('confirmation');
  const cancel = tapAtom('dismiss');
  return {
    id: 'touch.keypad',
    display_name: 'Touch Keypad',
    kind: 'transactional',
    modality_signature: ['touch'],
    composition: {
      kind: 'sequence',
      children: [
        { kind: 'atom', atom: ts },
        { kind: 'atom', atom: ve },
        {
          kind: 'choice',
          children: [
            { kind: 'atom', atom: ok },
            { kind: 'atom', atom: cancel },
          ],
        },
      ],
    },
    accumulator: {
      fields: { target: 'enum', digits: 'list' },
      write_rules: [
        { role: 'target_select', writes: 'target' },
        { role: 'value_entry',   writes: 'digits.append' },
        { role: 'confirmation',  reads: ['target', 'digits'], action: 'commit' },
        { role: 'dismiss',       action: 'discard' },
      ],
    },
    abort: {
      on_validation_failure: 'discard',
      on_dismiss: 'discard',
    },
    channel_load_summary: {
      // Transactional atoms: focal visual is INPUT-side (target acquisition);
      // feedback is the ambient confirmation glance + the constant spatial-aud
      // chime (ADR 0032 follow-up).
      input:    [response_tactile, focal_visual, cognition_verbal],
      feedback: [ambient_visual, spatial_auditory],
    },
  };
}

/** Build a minimal valid continuous pattern (joystick.regulator-like). */
function validContinuous(): Pattern {
  return {
    id: 'physical.joystick.regulator',
    display_name: 'Joystick Regulator',
    kind: 'continuous',
    modality_signature: ['physical'],
    composition: { kind: 'atom', atom: regulatorAtom() },
    channel_load_summary: {
      // P6 (2026-06-15): regulation atom now carries cognition_spatial
      // (visuospatial WM / estimation load of the tracking loop).
      input:    [response_proprio, focal_visual, cognition_spatial],
      feedback: [focal_visual],
    },
  };
}

// ── Helpers ─────────────────────────────────────────────────────────────────

function expectValid(pattern: Pattern): void {
  const result = validate(pattern);
  if (!result.ok) {
    throw new Error(
      `Expected pattern to validate, got errors:\n` +
      result.errors.map(e => `  [${e.code}] ${e.path}: ${e.message}`).join('\n'),
    );
  }
}

function expectError(pattern: Pattern, code: ValidationErrorCode): void {
  const result = validate(pattern);
  if (result.ok) {
    throw new Error(`Expected error '${code}' but pattern validated.`);
  }
  const codes = result.errors.map(e => e.code);
  expect(codes).toContain(code);
}

// ── Happy paths ─────────────────────────────────────────────────────────────

describe('validate — happy paths', () => {
  it('accepts a minimal valid transactional pattern', () => {
    expectValid(validTransactional());
  });

  it('accepts a minimal valid continuous pattern', () => {
    expectValid(validContinuous());
  });

  it('validateOrThrow returns the pattern unchanged on success', () => {
    const p = validTransactional();
    expect(validateOrThrow(p)).toBe(p);
  });

  it('validateOrThrow throws on failure with the error codes embedded', () => {
    const p = validTransactional();
    p.id = 'invalid id';
    expect(() => validateOrThrow(p)).toThrow(/invalid_id/);
  });
});

// ── ID format ───────────────────────────────────────────────────────────────

describe('PATTERN_ID_REGEX', () => {
  it('accepts the documented forms', () => {
    const accepted = [
      'touch.keypad',
      'voice.handsfree',
      'voice.ptt',
      'touch.slider.multi',
      'touch.slider.single',
      'touch.gesture.tape',
      'physical.joystick.regulator',
      'physical.joystick.attitude-tracking',
      'physical.joystick.precision-acquisition',
      'physical.joystick.keypad',
    ];
    for (const id of accepted) {
      expect(PATTERN_ID_REGEX.test(id)).toBe(true);
    }
  });

  it('rejects malformed IDs', () => {
    const rejected = [
      'Touch.keypad',                   // uppercase
      'touch.slider-multi',             // hyphen between mechanism and variant
      'touch',                          // single level
      'touch.slider.multi.extra',       // four levels
      'touch.keypad-',                  // trailing hyphen
      'touch.keypad-multi-',            // trailing hyphen on compound
      '',                               // empty
    ];
    for (const id of rejected) {
      expect(PATTERN_ID_REGEX.test(id)).toBe(false);
    }
  });
});

describe('validate — invalid_id', () => {
  it('flags an id that fails the format regex', () => {
    const p = validTransactional();
    p.id = 'Touch.Keypad';
    expectError(p, 'invalid_id');
  });

  it('flags an id whose first segment is not a known modality channel', () => {
    const p = validTransactional();
    p.id = 'mouse.keypad';
    expectError(p, 'invalid_id');
  });
});

// ── Pattern-kind invariants ─────────────────────────────────────────────────

describe('validate — kind invariants', () => {
  it('continuous_must_be_single_atom — composition is not an atom', () => {
    const p = validContinuous();
    p.composition = { kind: 'sequence', children: [{ kind: 'atom', atom: regulatorAtom() }] };
    expectError(p, 'continuous_must_be_single_atom');
  });

  it('continuous_role_invalid — atom role is not regulation/pursuit/acquisition', () => {
    const p = validContinuous();
    p.composition = { kind: 'atom', atom: { ...regulatorAtom(), role: 'value_entry' } };
    expectError(p, 'continuous_role_invalid');
  });

  it('continuous_forbids_accumulator', () => {
    const p = validContinuous();
    p.accumulator = { fields: {}, write_rules: [] };
    expectError(p, 'continuous_forbids_accumulator');
  });

  it('continuous_forbids_abort', () => {
    const p = validContinuous();
    p.abort = { on_validation_failure: 'discard', on_dismiss: 'discard' };
    expectError(p, 'continuous_forbids_abort');
  });

  it('transactional_requires_accumulator', () => {
    const p = validTransactional();
    delete p.accumulator;
    expectError(p, 'transactional_requires_accumulator');
  });

  it('transactional_requires_abort', () => {
    const p = validTransactional();
    delete p.abort;
    expectError(p, 'transactional_requires_abort');
  });
});

// ── Modality signature ──────────────────────────────────────────────────────

describe('validate — modality_signature', () => {
  it('flags a mismatch between declared and observed modality set', () => {
    const p = validTransactional();
    p.modality_signature = ['touch', 'voice']; // voice is never used in the composition
    expectError(p, 'invalid_modality_signature');
  });

  it('flags a transitive atom modality that is missing from the declared signature', () => {
    const p = validTransactional();
    const seq = p.composition;
    if (seq.kind !== 'sequence') throw new Error('test fixture changed');
    const choice = seq.children[2];
    if (choice.kind !== 'choice') throw new Error('test fixture changed');
    choice.children[0] = {
      kind: 'atom',
      atom: {
        ...tapAtom('confirmation'),
        modality: 'voice',
        mechanism: 'confirm-utterance',
        encoding: 'constrained_language',
      },
    };

    expectError(p, 'invalid_modality_signature');
  });

  it('flags a pattern id channel that is absent from the declared signature', () => {
    const p = validTransactional();
    p.id = 'voice.keypad';
    expectError(p, 'invalid_modality_signature');
  });

  it('passes when declared signature matches the union of atom modalities', () => {
    const p = validTransactional();
    expectValid(p);
  });
});

// ── Channel-load summary ────────────────────────────────────────────────────

describe('validate — channel_load_summary', () => {
  it('flags a summary that drops a dimension present in atoms', () => {
    const p = validTransactional();
    p.channel_load_summary = { input: [], feedback: [focal_visual] };
    expectError(p, 'invalid_channel_load_summary');
  });
});

// ── Composition shape ───────────────────────────────────────────────────────

describe('validate — composition shape', () => {
  it('sequence_empty', () => {
    const p = validTransactional();
    p.composition = { kind: 'sequence', children: [] };
    expectError(p, 'sequence_empty');
  });

  it('choice_too_few_children', () => {
    const p = validTransactional();
    p.composition = {
      kind: 'choice',
      children: [{ kind: 'atom', atom: tapAtom('confirmation') }],
    };
    expectError(p, 'choice_too_few_children');
  });

  it('parallel_too_few_children', () => {
    const p = validTransactional();
    p.composition = {
      kind: 'parallel',
      children: [{ kind: 'atom', atom: tapAtom('confirmation') }],
    };
    expectError(p, 'parallel_too_few_children');
  });

  it('fusion_too_few_children', () => {
    const p = validTransactional();
    p.composition = {
      kind: 'fusion',
      fusion_window: 500,
      children: [{ kind: 'atom', atom: tapAtom('confirmation') }],
    };
    expectError(p, 'fusion_too_few_children');
  });

  it('fusion_missing_window — fusion_window absent', () => {
    const p = validTransactional();
    // @ts-expect-error - intentionally constructing an invalid node for the test
    p.composition = {
      kind: 'fusion',
      children: [
        { kind: 'atom', atom: tapAtom('value_entry') },
        { kind: 'atom', atom: tapAtom('confirmation') },
      ],
    };
    expectError(p, 'fusion_missing_window');
  });

  it('fusion_missing_window — fusion_window non-positive', () => {
    const p = validTransactional();
    p.composition = {
      kind: 'fusion',
      fusion_window: 0,
      children: [
        { kind: 'atom', atom: tapAtom('value_entry') },
        { kind: 'atom', atom: tapAtom('confirmation') },
      ],
    };
    expectError(p, 'fusion_missing_window');
  });

  it('iteration_bounds_invalid — max < min', () => {
    const p = validTransactional();
    p.composition = {
      kind: 'iteration',
      bounds: { min: 3, max: 1 },
      child: { kind: 'atom', atom: tapAtom('value_entry') },
      terminator: { kind: 'atom', atom: tapAtom('confirmation') },
    };
    expectError(p, 'iteration_bounds_invalid');
  });

  it('iteration_bounds_invalid — negative min', () => {
    const p = validTransactional();
    p.composition = {
      kind: 'iteration',
      bounds: { min: -1, max: 5 },
      child: { kind: 'atom', atom: tapAtom('value_entry') },
      terminator: { kind: 'atom', atom: tapAtom('confirmation') },
    };
    expectError(p, 'iteration_bounds_invalid');
  });
});

// ── Atom shape ──────────────────────────────────────────────────────────────

describe('validate — atom shape', () => {
  it('mechanism_modality_incompatible — voice + tap', () => {
    const p = validTransactional();
    const bad: Atom = { ...tapAtom('value_entry'), modality: 'voice' };
    p.composition = { kind: 'atom', atom: bad };
    p.modality_signature = ['voice'];
    p.channel_load_summary = deriveChannelLoadSummary(p.composition);
    expectError(p, 'mechanism_modality_incompatible');
  });

  it('mechanism_modality_incompatible — touch + axis-displacement', () => {
    const p = validContinuous();
    const bad: Atom = { ...regulatorAtom(), modality: 'touch' };
    p.composition = { kind: 'atom', atom: bad };
    p.modality_signature = ['touch'];
    p.channel_load_summary = deriveChannelLoadSummary(p.composition);
    expectError(p, 'mechanism_modality_incompatible');
  });

  it('mapping_requires_continuous — discrete atom carries a mapping', () => {
    const p = validTransactional();
    const bad: Atom = { ...tapAtom('value_entry'), mapping: 'absolute' };
    p.composition = { kind: 'atom', atom: bad };
    p.channel_load_summary = deriveChannelLoadSummary(p.composition);
    expectError(p, 'mapping_requires_continuous');
  });
});

// ── Transactional exit-path (task boundary is the universal exit) ──────────

describe('validate — transactional task-boundary exit', () => {
  // task-boundary close is the universal exit
  it('accepts a transactional pattern without a timeout (task boundary closes it)', () => {
    const result = validate(TOUCH_SLIDER_SINGLE);
    expect(result.ok).toBe(true);
  });
});

// ── Multiple errors collected ──────────────────────────────────────────────

describe('validate — error aggregation', () => {
  it('returns multiple errors at once when several invariants fail', () => {
    const p = validTransactional();
    p.id = 'BAD';
    delete p.abort;
    p.modality_signature = ['voice']; // wrong

    const result = validate(p);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const codes = result.errors.map(e => e.code);
    expect(codes).toContain('invalid_id');
    expect(codes).toContain('transactional_requires_abort');
    expect(codes).toContain('invalid_modality_signature');
  });

  it('error paths point at the offending node', () => {
    const p = validTransactional();
    const seq = p.composition;
    if (seq.kind !== 'sequence') throw new Error('test fixture changed');
    seq.children = []; // empty sequence

    const result = validate(p);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const seqError = result.errors.find(e => e.code === 'sequence_empty');
    expect(seqError?.path).toBe('composition');
  });
});
