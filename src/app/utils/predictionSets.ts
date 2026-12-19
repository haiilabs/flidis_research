import { manhattanSteps, START_KEY } from './keypadLayout';
import { predictInterference } from './flidisPredictor';

/** Set 2 — procedural execution count (threaded-cognition proxy). Structural,
 *  load-invariant. Counts operator-initiated executions to enter one value.
 *  Joystick uses the shortest-path IDEAL (deterministic); real navigation
 *  exceeds this (measured efficiency, reported separately). ADR 0037. */
export function executionCount(secondaryId: string, digits: number[]): number {
  switch (secondaryId) {
    case 'voice.handsfree':
      // Grain rule (ADR 0038): one execution = one discrete operator-initiated
      // act — a press OR a spoken segment. The protocol enforces segmented
      // speech (≤500 ms gaps): wake + SET + <TARGET> + one utterance per digit
      // + CONFIRM. The optional "to" bridge is instructed omitted.
      return 1 /*wake*/ + 1 /*SET*/ + 1 /*target word*/ + digits.length + 1 /*confirm*/;
    case 'touch.keypad':
      return 1 /*target*/ + digits.length /*direct taps*/ + 1 /*confirm*/;
    case 'physical.joystick.keypad': {
      // activate(1) + per digit [hat-steps to key + select(1)] + hat-steps to ENT + confirm(1)
      let n = 1; // activate/focus
      let cursor = START_KEY;
      for (const d of digits) {
        const key = String(d);
        n += manhattanSteps(cursor, key) + 1; // navigate + select
        cursor = key;
      }
      n += manhattanSteps(cursor, 'ENT') + 1; // navigate to confirm + confirm
      return n;
    }
    default:
      throw new Error(`Set 2: unsupported modality ${secondaryId}`);
  }
}

// Frozen study callout targets → digit arrays. Provenance: data/flidis.sqlite
// `scenarios` table (ltsks*/htsks* = low/high task load per modality), 2026-07-02.
// The study counterbalanced DIFFERENT callout values across the three
// modalities, so each modality uses ITS OWN scenario values (touch's N
// depends only on digit count and voice's N is constant, but joystick's
// path depends on the exact digits).
export const STUDY_VALUES: Record<string, { low: number[][]; high: number[][] }> = {
  'touch.keypad': {            // scenarios ltsksA / htsksa
    low:  [[1, 8, 0], [1, 2, 0, 0, 0], [2, 7, 0]],   // IAS 180, ALT 12000, HDG 270
    high: [[1, 8, 4], [1, 2, 4, 7, 0], [2, 7, 4]],   // IAS 184, ALT 12470, HDG 274
  },
  'voice.handsfree': {         // scenarios ltsksB / htsksb  (N = digits.length + 4)
    low:  [[2, 2, 0], [1, 5, 0, 0, 0], [3, 0, 0]],   // IAS 220, ALT 15000, HDG 300
    high: [[2, 1, 7], [1, 5, 3, 3, 0], [2, 9, 3]],   // IAS 217, ALT 15330, HDG 293
  },
  'physical.joystick.keypad': {// scenarios ltsksc / htsksc
    low:  [[2, 5, 0], [1, 7, 0, 0, 0], [3, 3, 0]],   // IAS 250, ALT 17000, HDG 330
    high: [[2, 5, 3], [1, 6, 8, 5, 0], [3, 1, 7]],   // IAS 253, ALT 16850, HDG 317
  },
};

/** Mean N over a modality's own 6 frozen study values (low+high x IAS/ALT/HDG). */
export function predictProceduralCount(secondaryId: string): number {
  const sv = STUDY_VALUES[secondaryId];
  if (!sv) throw new Error(`Set 2: no study values for ${secondaryId}`);
  const all = [...sv.low, ...sv.high];
  const ns = all.map(digits => executionCount(secondaryId, digits));
  return ns.reduce((a, b) => a + b, 0) / ns.length;
}

// --- Set 3 — tonic occupancy (exposure-weighted) ---------------------------

const K = 0.2, M = 1.35;                       // KLM (Card, Moran & Newell 1980)
const SESSION_S = 180, CALLOUTS = 3;
/**
 * Structural voice duration (ADR 0038): a KLM composition using Card,
 * Moran & Newell's own R (system response) operator for the recogniser
 * waits. Single-task floor; NO dual-task scale factor. R ranges are the
 * instrument's interim characterisation (researcher-observed); bench
 * re-measurement from execution-log timestamps is the named follow-up.
 */
export const VOICE_OPERATORS = {
  sShort:   { min: 0.3, max: 0.5 }, // SET, CONFIRM, each digit (~150 wpm)
  sLong:    { min: 0.5, max: 0.8 }, // wake word, target word
  gap:      { min: 0.3, max: 0.8 }, // enforced inter-segment gap (protocol)
  rWake:    { min: 0.5, max: 2.0 }, // parser wake ack
  rPreview: { min: 1.5, max: 2.5 }, // STT preview renders
  rConfirm: { min: 0.5, max: 1.0 }, // parser acks the confirm
} as const;

/**
 * min(D) = 7.1 + 0.6D ; max(D) = 11.6 + 1.3D — see ADR 0038 for derivation.
 * Gap count is (D+1), not (D+3): of the D+3 inter-token boundaries in
 * wake·SET·target·d₁…d_D·confirm, wake→SET is R_wake and d_D→confirm is
 * R_preview(+M); only the D+1 boundaries INSIDE the command utterance are
 * protocol-enforced G gaps. Every boundary priced exactly once (ADR 0038
 * "Boundary accounting").
 */
export function voiceDuration(digits: number[]): { min: number; max: number } {
  const D = digits.length;
  const o = VOICE_OPERATORS;
  const bound = (b: 'min' | 'max') =>
    2 * o.sLong[b] + (2 + D) * o.sShort[b] + (D + 1) * o.gap[b] +
    o.rWake[b] + o.rPreview[b] + o.rConfirm[b] + 2 * M;
  return { min: bound('min'), max: bound('max') };
}

/** Single-task KLM floor for MANUAL modalities: every execution ~K, plus
 *  2 mental operators (decide + verify). Voice has no literature index → not here. */
export function klmDuration(secondaryId: string, digits: number[]): number {
  if (secondaryId === 'voice.handsfree') throw new Error('voice duration is the empirical band, not KLM');
  return executionCount(secondaryId, digits) * K + 2 * M;
}

/** Set 3 — tonic occupancy = Set1 intensity × time-fraction f. Load-invariant.
 *  Manual: f from the KLM floor (a-priori), meaned over the modality's own study
 *  values. Voice: f from the structural KLM voice-duration band (ADR 0038),
 *  meaned over the modality's own study values. No dual-task scale factor —
 *  inflation is a reported finding, not baked into the estimate. ADR 0037/0038. */
export function tonicOccupancy(primaryId: string, secondaryId: string): { low: number; high: number } {
  const score = predictInterference(primaryId, secondaryId);
  const fFrom = (durS: number) => (CALLOUTS * durS) / SESSION_S;
  if (secondaryId === 'voice.handsfree') {
    const sv = STUDY_VALUES[secondaryId];
    const durs = [...sv.low, ...sv.high].map(d => voiceDuration(d));
    const meanMin = durs.reduce((a, d) => a + d.min, 0) / durs.length;
    const meanMax = durs.reduce((a, d) => a + d.max, 0) / durs.length;
    return { low: score * fFrom(meanMin), high: score * fFrom(meanMax) };
  }
  const sv = STUDY_VALUES[secondaryId];
  if (!sv) throw new Error(`Set 3: no study values for ${secondaryId}`);
  const durs = [...sv.low, ...sv.high].map(d => klmDuration(secondaryId, d));
  const meanDur = durs.reduce((a, b) => a + b, 0) / durs.length;
  const e = score * fFrom(meanDur);
  return { low: e, high: e };
}

// --- Set 4 — SEEV attention allocation -------------------------------------

export type SeevState  = 'tracking' | 'callout';
export type SeevRegion = 'Attitude' | 'Tapes' | 'Callout banner' | 'Control panel';

/**
 * Set 4 — SEEV attention allocation (ordinal EV reduction, ADR 0039).
 * P(attend region) ∝ Expectancy × Value, lowest-ordinal integer ranks fixed
 * from structure (event rates from the scenario design; value from the
 * briefed priority: tracking primary). Salience dropped (top-down trained
 * scanning); Effort dropped from the PREDICTION and measured as a finding
 * (transition rates). Load-invariant. Arrays are in frozen table order —
 * ties (voice banner/transcript at 4) deliberately keep this order.
 * NOTE: touch and joystick share one table by design; the joystick>touch
 * panel-dwell claim (D2b) is a cross-layer import from Set 2, not EV.
 */
export const SEEV_EV: {
  tracking: Array<{ region: SeevRegion; ev: number }>;
  callout: Record<string, Array<{ region: SeevRegion; ev: number }>>;
} = {
  tracking: [
    { region: 'Attitude', ev: 9 }, { region: 'Tapes', ev: 1 },
    { region: 'Callout banner', ev: 0 }, { region: 'Control panel', ev: 0 },
  ],
  callout: {
    'touch.keypad': [
      { region: 'Attitude', ev: 9 }, { region: 'Control panel', ev: 6 },
      { region: 'Callout banner', ev: 4 }, { region: 'Tapes', ev: 1 },
    ],
    'physical.joystick.keypad': [
      { region: 'Attitude', ev: 9 }, { region: 'Control panel', ev: 6 },
      { region: 'Callout banner', ev: 4 }, { region: 'Tapes', ev: 1 },
    ],
    'voice.handsfree': [
      { region: 'Attitude', ev: 9 }, { region: 'Callout banner', ev: 4 },
      { region: 'Control panel', ev: 4 }, { region: 'Tapes', ev: 1 },
    ],
  },
};

export function predictAttentionRanks(state: SeevState, secondaryId: string): Array<{ region: SeevRegion; ev: number }> {
  if (state === 'tracking') {
    if (!(secondaryId in SEEV_EV.callout)) throw new Error(`Set 4: unsupported modality ${secondaryId}`);
    return [...SEEV_EV.tracking];
  }
  const table = SEEV_EV.callout[secondaryId];
  if (!table) throw new Error(`Set 4: unsupported modality ${secondaryId}`);
  return [...table];
}
