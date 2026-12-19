/**
 * computeSusScore — standardised System Usability Scale formula.
 * Pure function; tests pin the exact arithmetic so a refactor of the
 * scoring helper can't silently shift study results.
 */

import { describe, expect, it } from 'vitest';
import {
  computeSusScore,
  FLIDIS_USABILITY_ITEMS,
  MRQ_ITEMS,
  MRQ_SCALE,
  NASA_TLX_SUBSCALES,
  SUS_QUESTIONS,
} from './types';

describe('computeSusScore', () => {
  it('returns 0 for the worst possible Likert pattern', () => {
    // Odd items (1,3,5,7,9 → 0-indexed 0,2,4,6,8) score (response - 1).
    // Even items (2,4,6,8,10 → 1,3,5,7,9) score (5 - response).
    // Worst score: odd items all 1, even items all 5.
    const responses = [1, 5, 1, 5, 1, 5, 1, 5, 1, 5];
    expect(computeSusScore(responses)).toBe(0);
  });

  it('returns 100 for the best possible Likert pattern', () => {
    // Best: odd items all 5, even items all 1.
    const responses = [5, 1, 5, 1, 5, 1, 5, 1, 5, 1];
    expect(computeSusScore(responses)).toBe(100);
  });

  it('returns 50 for an all-neutral response', () => {
    const responses = [3, 3, 3, 3, 3, 3, 3, 3, 3, 3];
    expect(computeSusScore(responses)).toBe(50);
  });
});

describe('NASA-TLX subscales', () => {
  it('contains the 6 standard subscales in canonical order', () => {
    expect(NASA_TLX_SUBSCALES.map(s => s.key)).toEqual([
      'mentalDemand', 'physicalDemand', 'temporalDemand',
      'performance', 'effort', 'frustration',
    ]);
  });
});

describe('SUS_QUESTIONS', () => {
  it('contains exactly 10 standardised statements', () => {
    expect(SUS_QUESTIONS.length).toBe(10);
  });
});

describe('FLIDIS usability assessment', () => {
  it('contains the five load-focused modality-usability Likert items', () => {
    expect(FLIDIS_USABILITY_ITEMS.map((item: { key: string }) => item.key)).toEqual([
      'overallEase',
      'confidence',
      'useWhileFlying',
      'errorRecovery',
      'perceivedSpeed',
    ]);
  });
});

describe('MRQ items', () => {
  it('contains the 7-item flight-deck subset in canonical order', () => {
    expect(MRQ_ITEMS.map(i => i.key)).toEqual([
      'visualLexical',
      'spatialPositional',
      'spatialAttentive',
      'shortTermMemory',
      'manual',
      'vocal',
      'auditoryLinguistic',
    ]);
  });

  it('tags every item with a resource class, a Wickens channel, and a definition', () => {
    for (const item of MRQ_ITEMS) {
      expect(['encoding', 'response']).toContain(item.resourceClass);
      expect(item.wickens.length).toBeGreaterThan(0);
      expect(item.definition.length).toBeGreaterThan(0);
    }
  });

  it('uses the canonical 0-4 MRQ usage scale', () => {
    expect(MRQ_SCALE.map(s => s.value)).toEqual([0, 1, 2, 3, 4]);
    expect(MRQ_SCALE.map(s => s.label)).toEqual([
      'no usage', 'light usage', 'moderate usage', 'heavy usage', 'extreme usage',
    ]);
  });
});

