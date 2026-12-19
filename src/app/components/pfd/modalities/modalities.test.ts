/**
 * MODALITY_REGISTRY contract tests.
 *
 * The registry is the single source of truth for the sidebar, the home
 * page cards, and the /pfd/:id route. These tests fail loudly if a
 * modality is registered with missing or duplicate fields, or if its
 * declared id drifts from the bound pattern's id.
 */

import { describe, expect, it } from 'vitest';
import { MODALITY_REGISTRY, VISIBLE_MODALITIES, getModality } from './index';
import { getPattern } from '../../../spec/patterns';
import type { InteractionStyle } from '../../../utils/db';

const EXPECTED_IDS: readonly string[] = [
  'touch.slider.multi',
  'touch.slider.single',
  'touch.keypad',
  'voice.ptt',
  'voice.handsfree',
  'touch.gesture.tape',
  'physical.joystick.keypad',
];

describe('MODALITY_REGISTRY', () => {
  it('contains exactly the seven Sprint 001 transactional modalities', () => {
    const ids = MODALITY_REGISTRY.map(m => m.id).sort();
    expect(ids).toEqual([...EXPECTED_IDS].sort());
  });

  it('every entry has the required fields populated', () => {
    for (const m of MODALITY_REGISTRY) {
      expect(m.id, `${m.id}: id is non-empty`).toBeTruthy();
      expect(m.spec, `${m.id}: spec is attached`).toBeTruthy();
      expect(m.label, `${m.id}: label is non-empty`).toBeTruthy();
      expect(m.description, `${m.id}: description is non-empty`).toBeTruthy();
      expect(typeof m.Controls, `${m.id}: Controls is a function`).toBe('function');
      expect(typeof m.icon, `${m.id}: icon is a renderable component`).toBe('object');
      expect(m.accent, `${m.id}: accent is set`).toBeTruthy();
      expect(m.interactionStyle, `${m.id}: interactionStyle is set`).toBeTruthy();
    }
  });

  it('ids are unique', () => {
    const ids = MODALITY_REGISTRY.map(m => m.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('every entry\'s id equals its spec.id', () => {
    for (const m of MODALITY_REGISTRY) {
      expect(m.spec.id, `${m.id}: spec.id must match id`).toBe(m.id);
    }
  });

  it('every spec is resolvable through getPattern', () => {
    for (const m of MODALITY_REGISTRY) {
      const fromCatalog = getPattern(m.id);
      expect(fromCatalog, `${m.id}: must resolve in the pattern catalog`).toBe(m.spec);
    }
  });

  it('every registered pattern is transactional (continuous patterns are not in the registry)', () => {
    for (const m of MODALITY_REGISTRY) {
      expect(m.spec.kind, `${m.id}: only transactional patterns belong in the modality registry`).toBe('transactional');
    }
  });

  it('interactionStyle values are valid DB enums', () => {
    const valid: InteractionStyle[] = [
      'multi-slider', 'single-slider', 'keypad', 'speech', 'hands-free', 'direct', 'physical-keypad',
    ];
    for (const m of MODALITY_REGISTRY) {
      expect(valid).toContain(m.interactionStyle);
    }
  });
});

describe('VISIBLE_MODALITIES (study-run picker visibility)', () => {
  // The FLIDIS study run exercises only three modalities; the other four are
  // flagged `hidden` so they drop out of participant-facing listings (Home
  // cards, sidebar nav) WITHOUT being deleted from the platform.
  const STUDY_VISIBLE_IDS: readonly string[] = [
    'touch.keypad',
    'physical.joystick.keypad',
    'voice.handsfree',
  ];
  const STUDY_HIDDEN_IDS: readonly string[] = [
    'touch.slider.multi',
    'touch.slider.single',
    'touch.gesture.tape',
    'voice.ptt',
  ];

  it('lists exactly the three study modalities, hiding the other four', () => {
    expect(VISIBLE_MODALITIES.map(m => m.id).sort()).toEqual([...STUDY_VISIBLE_IDS].sort());
  });

  it('is a subset of the full registry (visibility filter, not a separate list)', () => {
    for (const m of VISIBLE_MODALITIES) {
      expect(MODALITY_REGISTRY).toContain(m);
    }
  });

  it('hidden modalities still resolve by id (capability intact, only the picker is filtered)', () => {
    for (const id of STUDY_HIDDEN_IDS) {
      const m = getModality(id);
      expect(m, `${id}: must still resolve via getModality`).not.toBeNull();
      expect(m?.hidden, `${id}: is flagged hidden`).toBe(true);
      expect(VISIBLE_MODALITIES.some(v => v.id === id), `${id}: must be absent from the picker`).toBe(false);
    }
  });
});

describe('getModality', () => {
  it('returns the registered modality for a known id', () => {
    const m = getModality('touch.keypad');
    expect(m).not.toBeNull();
    expect(m?.id).toBe('touch.keypad');
    expect(m?.interactionStyle).toBe('keypad');
    expect(m?.spec.id).toBe('touch.keypad');
  });

  it('returns null for an unknown id', () => {
    expect(getModality('does.not.exist')).toBeNull();
  });

  it('returns null for legacy unscoped ids', () => {
    // Sprint 0 used bare 'slider' / 'keypad' / etc. Sprint 001 renames
    // them; the legacy bare forms should not resolve.
    expect(getModality('slider')).toBeNull();
    expect(getModality('keypad')).toBeNull();
    expect(getModality('speech')).toBeNull();
  });

  it('returns null when the id is undefined', () => {
    expect(getModality(undefined)).toBeNull();
  });
});
