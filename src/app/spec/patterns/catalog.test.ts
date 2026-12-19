/**
 * Pattern catalog tests. Lock the catalog's contents and shape so a
 * regression in any individual spec file or in the registry list shows
 * up immediately. Importing PATTERN_CATALOG runs validateOrThrow on
 * every entry — so test boot is the catalog's first gate.
 */

import { describe, expect, it } from 'vitest';
import { PATTERN_CATALOG, getPattern } from './index';
import { validate } from '../validate';
import { deriveChannelLoadSummary, deriveModalitySignature } from '../derive';
import { createExecution, UnsupportedPatternKindError } from '../interpreter/execution';
import type { Pattern } from '../types';

const EXPECTED_IDS: readonly string[] = [
  // continuous
  'physical.joystick.regulator',
  'physical.joystick.attitude-tracking',
  'physical.joystick.precision-acquisition',
  // transactional
  'touch.keypad',
  'touch.slider.multi',
  'touch.slider.single',
  'touch.gesture.tape',
  'voice.ptt',
  'voice.handsfree',
  'physical.joystick.keypad',
];

describe('PATTERN_CATALOG — completeness', () => {
  it('contains exactly the ten Sprint 001 patterns', () => {
    const ids = PATTERN_CATALOG.map(p => p.id).sort();
    expect(ids).toEqual([...EXPECTED_IDS].sort());
  });

  it('IDs are unique', () => {
    const ids = PATTERN_CATALOG.map(p => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('split is 3 continuous + 7 transactional', () => {
    const continuous = PATTERN_CATALOG.filter(p => p.kind === 'continuous');
    const transactional = PATTERN_CATALOG.filter(p => p.kind === 'transactional');
    expect(continuous).toHaveLength(3);
    expect(transactional).toHaveLength(7);
  });

  it('every continuous pattern uses the joystick mechanism (physical.joystick.*)', () => {
    const continuous = PATTERN_CATALOG.filter(p => p.kind === 'continuous');
    for (const p of continuous) {
      expect(p.id.startsWith('physical.joystick.')).toBe(true);
    }
  });
});

describe('PATTERN_CATALOG — every pattern validates', () => {
  // Importing PATTERN_CATALOG runs validateOrThrow at module load, so this
  // suite primarily catches bypass paths (e.g., a future test fixture that
  // hand-rolls a Pattern). Re-running validate per-pattern also lets us
  // surface the offending error code in the failure message if something
  // regresses.
  for (const pattern of PATTERN_CATALOG) {
    it(`'${pattern.id}' passes validate()`, () => {
      const result = validate(pattern);
      if (!result.ok) {
        const summary = result.errors
          .map(e => `  [${e.code}] ${e.path}: ${e.message}`)
          .join('\n');
        throw new Error(
          `Expected '${pattern.id}' to validate, got errors:\n${summary}`,
        );
      }
    });
  }
});

describe('PATTERN_CATALOG — interpreter executability matches kind', () => {
  // ADR 0005: only transactional patterns are interpreter-driven; continuous
  // patterns are simulator-driven and must be rejected by createExecution.
  // A pattern mistagged as 'transactional' would otherwise slip through and
  // be executed with unpredictable results.
  for (const pattern of PATTERN_CATALOG) {
    if (pattern.kind === 'continuous') {
      it(`'${pattern.id}' (continuous) is rejected by createExecution`, () => {
        expect(() => createExecution(pattern)).toThrow(UnsupportedPatternKindError);
      });
    } else {
      it(`'${pattern.id}' (transactional) is accepted by createExecution`, () => {
        expect(() => createExecution(pattern)).not.toThrow();
      });
    }
  }
});

describe('PATTERN_CATALOG — derived fields are consistent', () => {
  for (const pattern of PATTERN_CATALOG) {
    it(`'${pattern.id}' modality_signature equals derived`, () => {
      const expected = deriveModalitySignature(pattern.composition);
      expect([...pattern.modality_signature].sort()).toEqual([...expected].sort());
    });

    it(`'${pattern.id}' channel_load_summary equals derived`, () => {
      const expected = deriveChannelLoadSummary(pattern.composition);
      expect(pattern.channel_load_summary.input.length).toBe(expected.input.length);
      expect(pattern.channel_load_summary.feedback.length).toBe(expected.feedback.length);
    });
  }
});

describe('PATTERN_CATALOG — channel_load_summary invariant (strip safety net)', () => {
  // Phase 2 (ADR 0027) removed the authored per-atom channel_load literals;
  // channel_load is now wholly derived from structure. This is the invariant
  // that proves the strip moved no summary: every pattern's stored
  // channel_load_summary must deep-equal the union freshly derived from its
  // composition (order-insensitive, matching how deriveChannelLoadSummary
  // dedupes). If a strip had changed any atom's derived load, a summary would
  // shift and this fails.
  function dimensionKey(d: { stage: string; code: string; sensory: string; visual_processing: string }): string {
    return `${d.stage}|${d.code}|${d.sensory}|${d.visual_processing}`;
  }

  for (const pattern of PATTERN_CATALOG) {
    it(`'${pattern.id}' stored summary deep-equals derived union`, () => {
      const derived = deriveChannelLoadSummary(pattern.composition);
      const stored = pattern.channel_load_summary;
      expect([...stored.input].map(dimensionKey).sort())
        .toEqual([...derived.input].map(dimensionKey).sort());
      expect([...stored.feedback].map(dimensionKey).sort())
        .toEqual([...derived.feedback].map(dimensionKey).sort());
    });
  }
});

describe('PATTERN_CATALOG — kind-specific shape', () => {
  it('continuous patterns omit accumulator and abort', () => {
    const continuous = PATTERN_CATALOG.filter(p => p.kind === 'continuous');
    for (const p of continuous) {
      expect(p.accumulator, `${p.id} should not declare accumulator`).toBeUndefined();
      expect(p.abort,       `${p.id} should not declare abort`).toBeUndefined();
    }
  });

  it('transactional patterns declare both accumulator and abort', () => {
    const transactional = PATTERN_CATALOG.filter(p => p.kind === 'transactional');
    for (const p of transactional) {
      expect(p.accumulator, `${p.id} must declare accumulator`).toBeDefined();
      expect(p.abort,       `${p.id} must declare abort`).toBeDefined();
    }
  });

  it('continuous patterns are a single regulation/pursuit/acquisition atom', () => {
    const continuous = PATTERN_CATALOG.filter(p => p.kind === 'continuous');
    for (const p of continuous) {
      expect(p.composition.kind).toBe('atom');
      if (p.composition.kind !== 'atom') continue;
      const role = p.composition.atom.role;
      expect(['regulation', 'pursuit', 'acquisition']).toContain(role);
    }
  });
});

describe('PATTERN_CATALOG — channel-load distinguishability', () => {
  // Sanity check the paper's claim that voice.handsfree loads visual-focal less
  // than the touch-modality data-entry patterns. We don't measure load magnitude
  // — the distinguishing structural fact is the CODE of the visual-focal load on
  // the SCORED (input) side. Voice's only visual-focal INPUT is the verbal-coded
  // verification read (reading the on-screen transcript, P7/ADR 0032); it carries
  // NO spatial visual-focal input (no focal pointing / target acquisition). Every
  // touch.* pattern, by contrast, carries a SPATIAL visual-focal input (focal
  // pointing on the surface). (Voice's transcript READ is the input — verbal-visual-
  // focal, P7; its visual FEEDBACK is the AMBIENT confirmation cue every interaction
  // carries — unscored — so the scored distinguishability is the input-side code.)

  function hasSpatialVisualFocalInput(p: Pattern): boolean {
    return p.channel_load_summary.input.some(d =>
      d.code === 'spatial' && d.sensory === 'visual' && d.visual_processing === 'focal');
  }

  function hasAuditoryFeedback(p: Pattern): boolean {
    return p.channel_load_summary.feedback.some(d => d.sensory === 'auditory');
  }

  it('voice.handsfree has no SPATIAL visual-focal INPUT (its sole visual-focal input is the verbal verification read)', () => {
    const p = getPattern('voice.handsfree');
    expect(p).not.toBeNull();
    if (!p) return;
    expect(hasSpatialVisualFocalInput(p)).toBe(false);
    // The one visual-focal INPUT dimension is verbal-coded (the transcript read, P7).
    const visualFocalInput = p.channel_load_summary.input.filter(
      d => d.sensory === 'visual' && d.visual_processing === 'focal');
    expect(visualFocalInput.length).toBe(1);
    expect(visualFocalInput[0].code).toBe('verbal');
  });

  it('every touch.* pattern loads spatial visual-focal input', () => {
    const touchPatterns = PATTERN_CATALOG.filter(p => p.id.startsWith('touch.'));
    for (const p of touchPatterns) {
      expect(hasSpatialVisualFocalInput(p), `${p.id} should load spatial visual-focal input`).toBe(true);
    }
  });

  it('sonified transactional patterns declare auditory feedback load (ADR 0018)', () => {
    const sonifiedPatternIds = [
      'touch.keypad',
      'touch.slider.multi',
      'touch.slider.single',
      'touch.gesture.tape',
      'physical.joystick.keypad',
      'voice.handsfree',
      'voice.ptt',
    ];

    for (const id of sonifiedPatternIds) {
      const p = getPattern(id);
      expect(p).not.toBeNull();
      if (!p) continue;
      expect(hasAuditoryFeedback(p), `${id} should load auditory feedback`).toBe(true);
    }
  });

  it('voice.handsfree carries the constant non-speech auditory chime but NO verbal-auditory TTS readback (ADR 0032)', () => {
    const p = getPattern('voice.handsfree');
    expect(p).not.toBeNull();
    if (!p) return;
    const aud = p.channel_load_summary.feedback.filter(d => d.sensory === 'auditory');
    expect(aud.length).toBeGreaterThan(0);                       // has the constant chime
    expect(aud.every(d => d.code === 'spatial')).toBe(true);     // spatial (non-speech), never verbal/TTS
  });

  it('discrete interactions carry visual-AMBIENT feedback; the continuous regulator is visual-focal (ADR 0032 follow-up)', () => {
    const hasVisAmbientFb = (p: Pattern) => p.channel_load_summary.feedback.some(
      d => d.sensory === 'visual' && d.visual_processing === 'ambient');
    for (const id of ['touch.keypad', 'physical.joystick.keypad', 'voice.handsfree']) {
      const p = getPattern(id);
      expect(p).not.toBeNull(); if (!p) continue;
      expect(hasVisAmbientFb(p), `${id} should have visual-ambient feedback`).toBe(true);
    }
    const reg = getPattern('physical.joystick.regulator');
    expect(reg).not.toBeNull();
    if (reg) expect(reg.channel_load_summary.feedback.some(
      d => d.sensory === 'visual' && d.visual_processing === 'focal')).toBe(true);
  });
});

describe('physical.joystick.keypad — corrected grammar channel load', () => {
  it('physical.joystick.keypad validates and carries cognition verbal + spatial', () => {
    const p = getPattern('physical.joystick.keypad')!;
    expect(validate(p).ok).toBe(true);
    const keys = p.channel_load_summary.input.map(d => `${d.stage}|${d.code}`);
    expect(keys).toContain('cognition|verbal');
    expect(keys).toContain('cognition|spatial');
  });
});

describe('getPattern', () => {
  it('returns a registered pattern by id', () => {
    const p = getPattern('touch.keypad');
    expect(p).not.toBeNull();
    expect(p?.kind).toBe('transactional');
  });

  it('returns null for an unknown id', () => {
    expect(getPattern('does.not.exist')).toBeNull();
  });

  it('returns null for undefined', () => {
    expect(getPattern(undefined)).toBeNull();
  });
});
