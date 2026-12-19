/**
 * Participant identity helpers shared between `/results` and
 * `/results/participants/:pid`. The participant id lives on the session
 * row as `params.participantId`; we trim it and fall back to a sentinel
 * for the "no id" case so grouping is total.
 */

import type { SessionRow } from './db';

export const UNASSIGNED_PARTICIPANT = '__unassigned_participant__';

export function participantKey(session: SessionRow): string {
  const participantId = session.params.participantId?.trim();
  return participantId ? participantId : UNASSIGNED_PARTICIPANT;
}

export function participantLabel(key: string): string {
  return key === UNASSIGNED_PARTICIPANT ? 'Unassigned' : key;
}
