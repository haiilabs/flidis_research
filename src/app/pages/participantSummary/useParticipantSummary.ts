/**
 * Loads everything one /results/participants/:pid page needs in a single
 * effect: sessions for the participant, their pattern_log_entries, and
 * their assessment_results. Returns the derived `ParticipantSummaryData`
 * (or null while loading / on error). All queries are local IndexedDB
 * reads.
 */

import { useEffect, useState } from 'react';
import { DB } from '../../utils/db';
import { participantLabel, UNASSIGNED_PARTICIPANT, participantKey as keyOf } from '../../utils/participant';
import { deriveParticipantSummary, countSessionExecutions } from './participantSummary';
import type { ParticipantSummaryData, PerSessionInputs } from './types';

export interface UseParticipantSummaryResult {
  data:    ParticipantSummaryData | null;
  loading: boolean;
  error:   string | null;
}

export function useParticipantSummary(pid: string | undefined): UseParticipantSummaryResult {
  const [data,    setData]    = useState<ParticipantSummaryData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error,   setError]   = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setData(null);

    if (!pid) {
      setError('Missing participant id');
      setLoading(false);
      return () => { cancelled = true; };
    }

    const key = decodeURIComponent(pid);

    (async () => {
      try {
        const allSessions = await DB.listSessions();
        const sessions = allSessions.filter(s => keyOf(s) === key);
        const perSession = await Promise.all(sessions.map(async (session): Promise<PerSessionInputs> => {
          const [rows, assessments] = await Promise.all([
            DB.queryLogEntries({ sessionId: session.id }),
            DB.getAssessmentResults(session.id),
          ]);
          return { session, counts: countSessionExecutions(rows), assessments };
        }));
        if (cancelled) return;
        const derived = deriveParticipantSummary({
          participantKey: key,
          label: participantLabel(key === '' ? UNASSIGNED_PARTICIPANT : key),
          inputs: perSession,
        });
        setData(derived);
        setLoading(false);
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
        setLoading(false);
      }
    })();

    return () => { cancelled = true; };
  }, [pid]);

  return { data, loading, error };
}
