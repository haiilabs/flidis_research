import { describe, expect, it } from 'vitest';
import {
  STUDY_MODALITIES, MODALITY_ORDER_SQUARE, modalityOrderFor,
  PARTICIPANTS_PER_PERMUTATION, permutationParticipantsLabel,
} from './latinSquare';

const T = 'touch.keypad';
const J = 'physical.joystick.keypad';
const V = 'voice.handsfree';

describe('latinSquare', () => {
  it('lists the three study modalities', () => {
    expect([...STUDY_MODALITIES].sort()).toEqual([J, T, V].sort());
  });

  it('is the protocol square TJV, TVJ, JTV, JVT, VTJ, VJT in order', () => {
    expect(MODALITY_ORDER_SQUARE).toEqual([
      [T, J, V], [T, V, J], [J, T, V], [J, V, T], [V, T, J], [V, J, T],
    ]);
  });

  it('assigns 4 participants per permutation (floor((p-1)/4) mod 6)', () => {
    expect(PARTICIPANTS_PER_PERMUTATION).toBe(4);
    expect(modalityOrderFor(1)).toEqual([T, J, V]);   // P01-04 -> TJV
    expect(modalityOrderFor(4)).toEqual([T, J, V]);
    expect(modalityOrderFor(5)).toEqual([T, V, J]);   // P05-08 -> TVJ
    expect(modalityOrderFor(24)).toEqual([V, J, T]);  // P21-24 -> VJT
    expect(modalityOrderFor(25)).toEqual([T, J, V]);  // wraps to row 0
  });

  it('returns a fresh array', () => {
    const a = modalityOrderFor(1);
    a.push('x');
    expect(modalityOrderFor(1)).toHaveLength(3);
  });

  it('throws on a non-positive-integer participant number', () => {
    expect(() => modalityOrderFor(0)).toThrow();
    expect(() => modalityOrderFor(1.5)).toThrow();
  });

  it('labels the participant group for each square row (first cycle)', () => {
    expect(permutationParticipantsLabel(0)).toBe('P01–04');
    expect(permutationParticipantsLabel(5)).toBe('P21–24');
  });
});
