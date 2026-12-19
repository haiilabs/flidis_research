/**
 * Counterbalancing of modality-block order (experimental-protocol.md §5.1).
 * Six permutations in protocol order (TJV, TVJ, JTV, JVT, VTJ, VJT), assigned
 * 4 participants per permutation → N = 24 fully balanced for first-order order.
 * The dialog shows the whole square and lets the researcher override.
 */

const TOUCH = 'touch.keypad';   // T
const JOY   = 'physical.joystick.keypad'; // J
const VOICE = 'voice.handsfree'; // V

export const STUDY_MODALITIES = [TOUCH, VOICE, JOY] as const;

export const PARTICIPANTS_PER_PERMUTATION = 4;

/** Protocol permutations in order: TJV, TVJ, JTV, JVT, VTJ, VJT. */
export const MODALITY_ORDER_SQUARE: readonly string[][] = [
  [TOUCH, JOY,   VOICE], // TJV
  [TOUCH, VOICE, JOY],   // TVJ
  [JOY,   TOUCH, VOICE], // JTV
  [JOY,   VOICE, TOUCH], // JVT
  [VOICE, TOUCH, JOY],   // VTJ
  [VOICE, JOY,   TOUCH], // VJT
];

/**
 * Modality order for a participant (1-indexed). Block order is assigned in
 * groups of `PARTICIPANTS_PER_PERMUTATION`: P01-04 -> row 0, P05-08 -> row 1, …,
 * wrapping mod 6. Returns a fresh array.
 */
export function modalityOrderFor(participantNumber: number): string[] {
  if (!Number.isInteger(participantNumber) || participantNumber < 1) {
    throw new Error(`participantNumber must be a positive integer, got ${participantNumber}`);
  }
  const rowIndex =
    Math.floor((participantNumber - 1) / PARTICIPANTS_PER_PERMUTATION) % MODALITY_ORDER_SQUARE.length;
  return [...MODALITY_ORDER_SQUARE[rowIndex]];
}

/** First-cycle participant range for a square row, e.g. row 0 -> "P01–04". */
export function permutationParticipantsLabel(rowIndex: number): string {
  const start = rowIndex * PARTICIPANTS_PER_PERMUTATION + 1;
  const end = start + PARTICIPANTS_PER_PERMUTATION - 1;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `P${pad(start)}–${pad(end)}`;
}
