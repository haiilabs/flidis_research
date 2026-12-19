/**
 * useResearcherBroadcast — Sprint 00 stub.
 *
 * v1 pushed live session state to a Flask coordination endpoint at 0.5 Hz so
 * the researcher monitoring panel could mirror the participant's run. The
 * new backend's coordination story is unwritten, so this is a no-op.
 *
 * The call site (PFDHost) wires up exactly as it did in v1; when we want
 * live monitoring back, only this file needs to change.
 */

import type React from 'react';

export interface BroadcastState {
  isPlaying:    boolean;
  timeElapsed:  number;
  rmseRef:      React.MutableRefObject<number>;
  ecsRef:       React.MutableRefObject<number>;
  calloutText:  string | null;
  scenarioName: string | null;
  sessionIdRef: React.MutableRefObject<string | null>;
}

export function useResearcherBroadcast(_state: BroadcastState): void {
  /* no-op until coordination backend lands */
}
