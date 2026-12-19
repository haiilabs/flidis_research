/**
 * Bench recognizer telemetry flag. Off by default — recognizer events are
 * only captured when a researcher has explicitly opted in via localStorage
 * (there is no UI toggle; this is a bench-only diagnostic switch). Read once
 * on mount, mirroring `readParticipantMode`'s pattern including the
 * localStorage try/catch (storage can be disabled/unavailable — treat that
 * as "off", never throw).
 */
import { useState } from 'react';
import { readParticipantMode } from './useParticipantMode';

const STORAGE_KEY = 'flidis.benchTelemetry';

/** Read the persisted flag; false when absent, any other value, or storage is unavailable. */
export function readBenchTelemetry(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const on = window.localStorage.getItem(STORAGE_KEY) === 'on';
    // Belt-and-braces for a stale bench flag: recording during a PARTICIPANT
    // session is scientifically inert (isolated recognizer_events table) but
    // unintended — surface it loudly in the console alongside the BENCH REC
    // pill. Bench runs are researcher-mode, so this should never fire.
    if (on && readParticipantMode()) {
      console.warn(
        'flidis.benchTelemetry is ON while participant mode is active — ' +
        'did you forget to clear the bench flag after a bench run? ' +
        `Run localStorage.removeItem('${STORAGE_KEY}') to turn it off.`,
      );
    }
    return on;
  } catch { return false; }
}

export function useBenchTelemetry(): { benchTelemetryOn: boolean } {
  const [benchTelemetryOn] = useState<boolean>(readBenchTelemetry);
  return { benchTelemetryOn };
}
