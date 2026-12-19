import { describe, expect, it } from 'vitest';
import { formatParticipantId, participantNumberFromId } from './participantId';

describe('participantId', () => {
  it('formats a participant number as FLIDIS + 3-digit zero-pad', () => {
    expect(formatParticipantId(1)).toBe('FLIDIS001');
    expect(formatParticipantId(24)).toBe('FLIDIS024');
    expect(formatParticipantId(7)).toBe('FLIDIS007');
  });

  it('does not truncate numbers beyond 3 digits', () => {
    expect(formatParticipantId(1000)).toBe('FLIDIS1000');
  });

  it('throws on a non-positive-integer participant number', () => {
    expect(() => formatParticipantId(0)).toThrow();
    expect(() => formatParticipantId(1.5)).toThrow();
  });

  it('round-trips the numeric part back out of an id', () => {
    expect(participantNumberFromId('FLIDIS007')).toBe(7);
    expect(participantNumberFromId('FLIDIS024')).toBe(24);
    expect(participantNumberFromId(formatParticipantId(13))).toBe(13);
  });

  it('returns null for ids that do not match the prefix+digits pattern', () => {
    expect(participantNumberFromId('1')).toBeNull();
    expect(participantNumberFromId('FLIDIS')).toBeNull();
    expect(participantNumberFromId('FLIDISABC')).toBeNull();
    expect(participantNumberFromId('P001')).toBeNull();
  });
});
