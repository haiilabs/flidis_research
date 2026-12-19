/**
 * useParticipantAutoStart
 *
 * Reads `?scenario=...&session=...&pid=...` URL params and seeds the
 * participant window's session state once scenarios are loaded.
 *
 * Sprint 007 (ADR 0011, revised mid-T01): no auto-start. The
 * participant always clicks Start explicitly. The URL just pre-picks
 * scenario/session metadata; the play sequence is gated on the start
 * button.
 */

import { useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router';
import type React from 'react';
import type { Scenario } from '../scenarios';
import type { SessionConfig } from '../components/pfd/SessionBar';

interface Options {
  scenarios:        Scenario[];
  sessionIdRef:     React.MutableRefObject<string | null>;
  setSessionConfig: (config: SessionConfig) => void;
}

export function useParticipantAutoStart({
  scenarios,
  sessionIdRef,
  setSessionConfig,
}: Options): void {
  const [searchParams] = useSearchParams();
  const scenarioParam  = searchParams.get('scenario');
  const sessionParam   = searchParams.get('session');
  const pidParam       = searchParams.get('pid')?.trim() || null;
  const firedRef       = useRef(false);

  useEffect(() => {
    if (firedRef.current || !scenarioParam || scenarios.length === 0) return;
    firedRef.current = true;

    setSessionConfig({
      scenarioId: scenarioParam,
      ...(pidParam ? { participantId: pidParam } : {}),
    });
    if (sessionParam) sessionIdRef.current = sessionParam;
  }, [scenarios.length, scenarioParam, sessionParam, pidParam, sessionIdRef, setSessionConfig]);
}
