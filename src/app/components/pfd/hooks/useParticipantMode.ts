/**
 * Dev ↔ participant view toggle for the single PFD window. Persisted in
 * localStorage so a mid-session reload never flashes dev panels (execution log,
 * tracking HUD, gaze webcam preview) back to the participant. Replaces the old
 * separate-window `window.name === 'flidis-participant'` mechanism.
 */
import { useCallback, useState } from 'react';

const STORAGE_KEY = 'flidis.participantMode';

/** Read the persisted flag; false when absent or storage is unavailable. */
export function readParticipantMode(): boolean {
  if (typeof window === 'undefined') return false;
  try { return window.localStorage.getItem(STORAGE_KEY) === 'true'; } catch { return false; }
}

/** `[participantMode, toggle]`. Defaults to dev mode (false) on first load. */
export function useParticipantMode(): [boolean, () => void] {
  const [participantMode, setParticipantMode] = useState<boolean>(readParticipantMode);
  const toggle = useCallback(() => {
    setParticipantMode(prev => {
      const next = !prev;
      if (typeof window !== 'undefined') {
        try { window.localStorage.setItem(STORAGE_KEY, String(next)); } catch { /* storage off — keep in-memory */ }
      }
      return next;
    });
  }, []);
  return [participantMode, toggle];
}
