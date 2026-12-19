import { describe, expect, it } from 'vitest';
import { sessionModality } from './sessionModality';

describe('sessionModality', () => {
  it('returns null for a baseline session (modality-agnostic)', () => {
    expect(sessionModality({ sessionType: 'baseline', interactionStyle: 'keypad' })).toBeNull();
  });

  it('returns the interactionStyle for non-baseline sessions', () => {
    expect(sessionModality({ sessionType: 'experiment', interactionStyle: 'keypad' })).toBe('keypad');
    expect(sessionModality({ sessionType: 'practice', interactionStyle: 'hands-free' })).toBe('hands-free');
  });
});
