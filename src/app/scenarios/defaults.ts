/**
 * Scenario authoring defaults — the canonical task duration and the
 * default callout-slot layout the editor uses when a researcher adds
 * callouts. Independent of any per-participant counterbalancing logic
 * (which was removed when block generation went away).
 */

// PI decision 2026-06-10: 180 s sessions (revised from 240 s — demonstration
// framing, not powered), callouts at 30 / 80 / 130 s.
// Cadence revised 2026-06-15: 45 s response windows with a 5 s REST GAP
// between each window's expiry and the next onset (windows are no longer
// contiguous). Onsets stay 30 / 80 / 130; windows close at 75 / 125 / 175.
// The final window closes at 175 s, 5 s before task_duration (180 s).
export const DEFAULT_MEASUREMENT_DURATION_S = 180;

export const DEFAULT_CALLOUT_SLOTS = [
  { onsetS: 30,  responseWindowS: 45, latestCommitS: 75 },
  { onsetS: 80,  responseWindowS: 45, latestCommitS: 125 },
  { onsetS: 130, responseWindowS: 45, latestCommitS: 175 },
] as const;
