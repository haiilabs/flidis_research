/**
 * Canonical participant identifier: `FLIDIS` + a zero-padded number, e.g.
 * `FLIDIS001`. The numeric part drives counterbalancing (latinSquare / parity);
 * the formatted string is the stored `participantId` on the run + all sessions.
 */

export const PARTICIPANT_ID_PREFIX = 'FLIDIS';
export const PARTICIPANT_ID_PAD = 3;

export function formatParticipantId(n: number): string {
  if (!Number.isInteger(n) || n < 1) {
    throw new Error(`participant number must be a positive integer, got ${n}`);
  }
  return PARTICIPANT_ID_PREFIX + String(n).padStart(PARTICIPANT_ID_PAD, '0');
}

export function participantNumberFromId(id: string): number | null {
  const match = new RegExp(`^${PARTICIPANT_ID_PREFIX}(\\d+)$`).exec(id);
  if (!match) return null;
  const n = Number(match[1]);
  return Number.isInteger(n) && n >= 1 ? n : null;
}
