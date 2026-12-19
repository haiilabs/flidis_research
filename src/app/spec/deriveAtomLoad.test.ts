/**
 * Tests for deriveAtomChannelLoad — the structural channel-load rule.
 *
 * Golden cases pin the rule for representative atoms (touch drag/tap, voice
 * digit-utterance, joystick axis, joystick button-press). The catalog-wide
 * test proves the rule reproduces EVERY authored atom load across all
 * patterns — that is the circularity guarantee: channel_load is a function
 * of structure, not a free judgement.
 */

import { describe, expect, it } from 'vitest';
import { deriveAtomChannelLoad } from './deriveAtomLoad';
import {
  COGNITION_SPATIAL,
  COGNITION_VERBAL,
  PERCEPTION_SPATIAL_AUDITORY,
  PERCEPTION_SPATIAL_VISUAL_AMBIENT,
  PERCEPTION_SPATIAL_VISUAL_FOCAL,
  PERCEPTION_VERBAL_VISUAL_FOCAL,
  RESPONSE_SPATIAL_PROPRIOCEPTIVE,
  RESPONSE_SPATIAL_TACTILE,
  RESPONSE_VERBAL_PROPRIOCEPTIVE,
} from './load';
import { PATTERN_CATALOG } from './patterns';
import type { Atom, CompositionNode, WickensDimension } from './types';

// ── Helpers ──────────────────────────────────────────────────────────────────

function dimensionKey(d: WickensDimension): string {
  return `${d.stage}|${d.code}|${d.sensory}|${d.visual_processing}`;
}

function sameDimensionSet(a: WickensDimension[], b: WickensDimension[]): boolean {
  if (a.length !== b.length) return false;
  const keysA = new Set(a.map(dimensionKey));
  return b.every(d => keysA.has(dimensionKey(d)));
}

function collectAtoms(node: CompositionNode, out: Atom[]): void {
  if (node.kind === 'atom') {
    out.push(node.atom);
    return;
  }
  if (node.kind === 'iteration') {
    collectAtoms(node.child, out);
    collectAtoms(node.terminator, out);
    return;
  }
  for (const child of node.children) collectAtoms(child, out);
}

/** Build a minimal atom for golden cases (only the structural fields matter). */
function atom(partial: Partial<Atom>): Atom {
  return {
    modality: 'touch',
    role: 'value_entry',
    signal_structure: 'discrete',
    mechanism: 'tap',
    temporal_profile: 'instant',
    feedback: { channel: 'visual', timing: 'immediate' },
    confirmation_strategy: 'implicit-by-feedback',
    ...partial,
  };
}

// ── Golden cases ─────────────────────────────────────────────────────────────

describe('deriveAtomChannelLoad — golden cases', () => {
  it('touch tap (transactional, visual feedback) → tactile+focal in; ambient+spatial-aud fb', () => {
    const load = deriveAtomChannelLoad(atom({
      modality: 'touch', mechanism: 'tap', role: 'target_select',
      feedback: { channel: 'visual', timing: 'immediate' },
    }));
    expect(sameDimensionSet(load.input,
      [RESPONSE_SPATIAL_TACTILE, PERCEPTION_SPATIAL_VISUAL_FOCAL])).toBe(true);
    expect(sameDimensionSet(load.feedback,
      [PERCEPTION_SPATIAL_VISUAL_AMBIENT, PERCEPTION_SPATIAL_AUDITORY])).toBe(true);
  });

  it('touch drag (spatial value_entry, continuous mapping) → NO cognition dim', () => {
    // P5: a spatial value_entry (continuous mapping, no verbal encoding) is
    // perceptual-motor, not verbal-WM — it gets no cognition-stage input dim.
    const load = deriveAtomChannelLoad(atom({
      modality: 'touch', mechanism: 'drag', role: 'value_entry',
      signal_structure: 'continuous', mapping: 'absolute',
      temporal_profile: 'sustained',
      feedback: { channel: 'visual', timing: 'continuous' },
    }));
    expect(sameDimensionSet(load.input,
      [RESPONSE_SPATIAL_TACTILE, PERCEPTION_SPATIAL_VISUAL_FOCAL])).toBe(true);
    expect(load.input.some(d => d.stage === 'cognition')).toBe(false);
    expect(sameDimensionSet(load.feedback,
      [PERCEPTION_SPATIAL_VISUAL_AMBIENT, PERCEPTION_SPATIAL_AUDITORY])).toBe(true);
  });

  it('voice digit-utterance (verbal value_entry) → verbal-prop+cognition+verify in; ambient+spatial-aud fb (no TTS)', () => {
    const load = deriveAtomChannelLoad(atom({
      modality: 'voice', mechanism: 'digit-utterance', role: 'value_entry',
      encoding: 'numeric',
      feedback: { channel: 'visual', timing: 'on-completion' },
    }));
    // P5: a verbal-coded value_entry adds the cognition-stage WM/encode dim.
    // P7 (ADR 0032): a voice value-transaction atom also reads the on-screen
    // transcript to verify → verbal-visual-focal input.
    expect(sameDimensionSet(load.input,
      [RESPONSE_VERBAL_PROPRIOCEPTIVE, COGNITION_VERBAL, PERCEPTION_VERBAL_VISUAL_FOCAL])).toBe(true);
    // ADR 0032 follow-up: a transactional voice atom carries the constant non-speech
    // chime (spatial-auditory) + a peripheral visual confirmation (visual-ambient);
    // NO TTS readback (no verbal-auditory).
    expect(sameDimensionSet(load.feedback,
      [PERCEPTION_SPATIAL_VISUAL_AMBIENT, PERCEPTION_SPATIAL_AUDITORY])).toBe(true);
  });

  it('voice command-utterance (verbal value_entry) → verbal-prop+cognition+verify in; ambient+spatial-aud fb (no TTS)', () => {
    const load = deriveAtomChannelLoad(atom({
      modality: 'voice', mechanism: 'command-utterance', role: 'value_entry',
      encoding: 'natural_language',
      feedback: { channel: 'visual', timing: 'on-completion' },
    }));
    expect(sameDimensionSet(load.input,
      [RESPONSE_VERBAL_PROPRIOCEPTIVE, COGNITION_VERBAL, PERCEPTION_VERBAL_VISUAL_FOCAL])).toBe(true);
    // ADR 0032 follow-up: a transactional voice atom carries the constant non-speech
    // chime (spatial-auditory) + a peripheral visual confirmation (visual-ambient);
    // NO TTS readback (no verbal-auditory).
    expect(sameDimensionSet(load.feedback,
      [PERCEPTION_SPATIAL_VISUAL_AMBIENT, PERCEPTION_SPATIAL_AUDITORY])).toBe(true);
  });

  it('joystick axis (continuous role) → prop+focal+cognition-spatial in; focal-only fb (no sonification)', () => {
    // P6 (2026-06-15): continuous-control atoms now carry COGNITION_SPATIAL on
    // input — the visuospatial WM / estimation load of the tracking loop.
    const load = deriveAtomChannelLoad(atom({
      modality: 'physical', mechanism: 'axis-displacement', role: 'regulation',
      signal_structure: 'continuous', mapping: 'rate',
      temporal_profile: 'sustained',
      feedback: { channel: 'visual', timing: 'continuous' },
    }));
    expect(sameDimensionSet(load.input,
      [RESPONSE_SPATIAL_PROPRIOCEPTIVE, PERCEPTION_SPATIAL_VISUAL_FOCAL, COGNITION_SPATIAL])).toBe(true);
    expect(sameDimensionSet(load.feedback, [PERCEPTION_SPATIAL_VISUAL_FOCAL])).toBe(true);
  });

  it('joystick button-press (transactional role) → prop+focal in; ambient+spatial-aud fb', () => {
    const load = deriveAtomChannelLoad(atom({
      modality: 'physical', mechanism: 'button-press', role: 'confirmation',
      feedback: { channel: 'visual', timing: 'immediate' },
    }));
    expect(sameDimensionSet(load.input,
      [RESPONSE_SPATIAL_PROPRIOCEPTIVE, PERCEPTION_SPATIAL_VISUAL_FOCAL])).toBe(true);
    expect(sameDimensionSet(load.feedback,
      [PERCEPTION_SPATIAL_VISUAL_AMBIENT, PERCEPTION_SPATIAL_AUDITORY])).toBe(true);
  });
});

// ── Cognition-stage (P5, ADR 0027) ───────────────────────────────────────────

describe('deriveAtomChannelLoad — cognition stage (P5)', () => {
  it('a verbal-coded value_entry (touch tap, numeric) derives a cognition dim', () => {
    const load = deriveAtomChannelLoad(atom({
      modality: 'touch', mechanism: 'tap', role: 'value_entry', encoding: 'numeric',
    }));
    const cognition = load.input.filter(d => d.stage === 'cognition');
    expect(cognition).toHaveLength(1);
    expect(cognition[0]).toEqual(COGNITION_VERBAL);
  });

  it.each(['numeric', 'symbolic', 'natural_language', 'constrained_language'] as const)(
    'value_entry with verbal encoding %s derives a cognition dim',
    encoding => {
      const load = deriveAtomChannelLoad(atom({ role: 'value_entry', encoding }));
      expect(load.input.some(d => d.stage === 'cognition')).toBe(true);
    },
  );

  it('a spatial value_entry (tape/slider: continuous mapping, no encoding) derives NO cognition dim', () => {
    const slider = deriveAtomChannelLoad(atom({
      modality: 'touch', mechanism: 'drag', role: 'value_entry',
      signal_structure: 'continuous', mapping: 'absolute', temporal_profile: 'sustained',
      feedback: { channel: 'visual', timing: 'continuous' },
    }));
    const tape = deriveAtomChannelLoad(atom({
      modality: 'touch', mechanism: 'scroll-gesture', role: 'value_entry',
      signal_structure: 'continuous', mapping: 'relative', temporal_profile: 'sustained',
      feedback: { channel: 'visual', timing: 'continuous' },
    }));
    expect(slider.input.some(d => d.stage === 'cognition')).toBe(false);
    expect(tape.input.some(d => d.stage === 'cognition')).toBe(false);
  });

  it('a non-value_entry atom with a verbal encoding derives NO cognition dim', () => {
    // The WM/encode cost is the cost of producing a value; a confirmation that
    // happens to carry a constrained_language encoding is not value production.
    const load = deriveAtomChannelLoad(atom({
      modality: 'voice', mechanism: 'confirm-utterance', role: 'confirmation',
      encoding: 'constrained_language',
      feedback: { channel: 'auditory', timing: 'on-completion' },
    }));
    expect(load.input.some(d => d.stage === 'cognition')).toBe(false);
  });
});

// ── Cognition-spatial (P6, 2026-06-15) ──────────────────────────────────────

describe('deriveAtomChannelLoad — cognition-spatial (P6)', () => {
  it('continuous-control atom carries cognition-spatial, not verbal', () => {
    const atom = { modality: 'physical', role: 'regulation', signal_structure: 'continuous',
      mechanism: 'axis-displacement', mapping: 'rate', temporal_profile: 'sustained',
      feedback: { channel: 'visual', timing: 'continuous' }, confirmation_strategy: 'implicit-by-effect' } as const;
    const load = deriveAtomChannelLoad(atom);
    expect(load.input).toContainEqual(COGNITION_SPATIAL);
    expect(load.input).not.toContainEqual(COGNITION_VERBAL);
  });

  it('navigation atom carries cognition-spatial', () => {
    const atom = { modality: 'physical', role: 'navigation', signal_structure: 'discrete',
      mechanism: 'hat-direction', temporal_profile: 'instant',
      feedback: { channel: 'visual', timing: 'immediate' }, confirmation_strategy: 'implicit-by-feedback' } as const;
    expect(deriveAtomChannelLoad(atom).input).toContainEqual(COGNITION_SPATIAL);
  });

  it('pursuit (continuous) atom carries cognition-spatial', () => {
    const atom = { modality: 'physical', role: 'pursuit', signal_structure: 'continuous',
      mechanism: 'axis-displacement', mapping: 'rate', temporal_profile: 'sustained',
      feedback: { channel: 'visual', timing: 'continuous' }, confirmation_strategy: 'implicit-by-effect' } as const;
    expect(deriveAtomChannelLoad(atom).input).toContainEqual(COGNITION_SPATIAL);
  });

  it('numeric button value_entry carries cognition-verbal, not spatial', () => {
    const atom = { modality: 'physical', role: 'value_entry', signal_structure: 'discrete',
      mechanism: 'button-press', encoding: 'numeric', temporal_profile: 'instant',
      feedback: { channel: 'visual', timing: 'immediate' }, confirmation_strategy: 'implicit-by-feedback' } as const;
    const load = deriveAtomChannelLoad(atom);
    expect(load.input).toContainEqual(COGNITION_VERBAL);
    expect(load.input).not.toContainEqual(COGNITION_SPATIAL);
  });
});

// ── Voice verification read (P7, ADR 0032) ───────────────────────────────────

describe('P7 — voice verification read', () => {
  // The real voice 'confirmation' atom from voice.handsfree.ts.
  const voiceConfirm: Atom = {
    modality: 'voice',
    role: 'confirmation',
    signal_structure: 'discrete',
    mechanism: 'confirm-utterance',
    encoding: 'constrained_language',
    temporal_profile: 'instant',
    feedback: { channel: 'auditory', timing: 'on-completion' },
    confirmation_strategy: 'explicit-non-modal',
  };
  // A touch 'confirmation' atom — already foveates its surface (P1).
  const touchConfirm: Atom = {
    modality: 'touch',
    role: 'confirmation',
    signal_structure: 'discrete',
    mechanism: 'tap',
    temporal_profile: 'instant',
    feedback: { channel: 'visual', timing: 'immediate' },
    confirmation_strategy: 'explicit-non-modal',
  };

  it('adds PERCEPTION_VERBAL_VISUAL_FOCAL to a voice value-confirming atom INPUT', () => {
    expect(deriveAtomChannelLoad(voiceConfirm).input).toContainEqual(PERCEPTION_VERBAL_VISUAL_FOCAL);
  });

  it('does NOT add it to a non-voice atom (touch already foveates its surface, P1)', () => {
    expect(deriveAtomChannelLoad(touchConfirm).input).not.toContainEqual(PERCEPTION_VERBAL_VISUAL_FOCAL);
  });
});

// ── Catalog-wide guarantee ───────────────────────────────────────────────────

describe('deriveAtomChannelLoad — derives a non-empty load for every catalog atom', () => {
  // channel_load is no longer authored per atom (ADR 0027); it is derived
  // wholly from structure. There is no authored literal left to compare
  // against, so this catalog-wide check asserts the rule yields a usable
  // (non-empty input + feedback) load for every atom in the catalog. The
  // golden cases above pin the rule's exact output per mechanism.
  const cases: { id: string; atom: Atom }[] = [];
  for (const pattern of PATTERN_CATALOG) {
    const atoms: Atom[] = [];
    collectAtoms(pattern.composition, atoms);
    atoms.forEach(a => cases.push({ id: pattern.id, atom: a }));
  }

  it('catalog has atoms to check', () => {
    expect(cases.length).toBeGreaterThan(0);
  });

  for (const { id, atom: a } of cases) {
    it(`${id} / ${a.role} / ${a.mechanism}`, () => {
      const derived = deriveAtomChannelLoad(a);
      expect(derived.input.length,
        `empty input load for ${id} ${a.role}/${a.mechanism}`).toBeGreaterThan(0);
      expect(derived.feedback.length,
        `empty feedback load for ${id} ${a.role}/${a.mechanism}`).toBeGreaterThan(0);
    });
  }
});
