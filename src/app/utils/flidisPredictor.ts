/**
 * Wickens-MRT canonical predictor.
 *
 * Computes a predicted-interference score for any pair of patterns
 * using FLIDIS's conflict-coefficient matrix. Demand
 * vectors come from each pattern's `channel_load_summary.input`
 * (the dedup'd union of `WickensDimension` across its atoms — Sprint
 * 001 encoded this when the spec language was authored).
 *
 * Each atom's channel-load is now DERIVED from structure (ADR 0027),
 * so these demand vectors are a frozen function of designed structure,
 * not author intuition. This summary is the TIME-COLLAPSED union used
 * for the ordinal pattern-pair score; the per-atom trajectory (interference
 * read against each atom's load over the execution sequence) supersedes it
 * for the where/when locus analysis (RQ2).
 *
 * FLIDIS owns this single same/cross parameterisation (FLIDIS_CONFLICT,
 * ADR 0030, 0031); there is no longer a matrix knob.
 *
 * Scope of the MRT score — cognition stage included (ADR 0030).
 * `value_entry` and tracking atoms carry a cognition-stage
 * (working-memory / spatial or verbal) input dimension (deriveAtomLoad.ts
 * P5, ADR 0027), and `getPatternInputDimensions` now returns ALL input
 * dimensions including `stage === 'cognition'`. Inapplicable-axis rule
 * (ADR 0031): when a resource axis is undefined for either dimension, the
 * same/cross comparison is meaningless, so that axis contributes the
 * AVERAGE of its same/cross coefficients. Two axes can be inapplicable:
 *   - `sensory` — Wickens models cognition as amodal (no auditory/visual
 *     modality), so any pair involving a cognition dimension averages the
 *     sensory coefficients.
 *   - `visual_processing` — focal/ambient is a nested sub-channel of the
 *     visual modality only, so any pair involving a non-visual (`n/a`) atom
 *     averages the visual_processing coefficients rather than charging the
 *     0.7 SAME term for a channel neither atom occupies.
 * (see `pairwiseConflict` / `axisTerm`). The threaded-cognition /
 * interruption analysis (Altmann & Trafton; Lu/Riggs) reads the same
 * cognition load post-hoc for the where/when locus.
 *
 * Sources:
 *   - Wickens, C. D. (2008). Multiple resources and mental workload.
 *     Human Factors 50(3), 449–455.
 *   - Wickens, C. D. (2002). Multiple resources and performance
 *     prediction. Theoretical Issues in Ergonomics Science 3(2),
 *     159–177.
 *
 * See [ADR 0031](../../../docs/adr/0031-predictor-inapplicable-axis-averaging.md)
 * for the design and the algorithm rationale.
 */

import { getPattern } from '../spec/patterns';
import type { WickensDimension } from '../spec/types';
import type { AttributionLink } from './metrics';

// ── Public types ────────────────────────────────────────────────────────────

/**
 * One same/cross pair per Wickens resource dimension. Same is the
 * conflict coefficient when both tasks demand the same pole on a
 * dimension (e.g. both visual); cross is when they demand different
 * poles (e.g. one visual, one auditory). Coefficients are non-negative;
 * higher numbers = stronger interference.
 */
export interface FlidisConflictMatrix {
  stage:             { same: number; cross: number };
  code:              { same: number; cross: number };
  sensory:           { same: number; cross: number };
  visual_processing: { same: number; cross: number };
}

export interface AnnotatedAttributionLink extends AttributionLink {
  /** Wickens-predicted interference score for this link's modality pair. */
  predictedInterference: number;
  /** `${primaryPatternId} | ${secondaryPatternId}` — stable key for cross-link aggregation. */
  modalityPairKey:       string;
}

// ── FLIDIS conflict matrix ──────────────────────────────────────────────────

/**
 * FLIDIS conflict coefficients (ADR 0030). FLIDIS owns this same/cross
 * parameterisation; it is informed by Wickens' MRT but is not a literal
 * reproduction of any single published table. The ordering rationale:
 *
 *   - sensory hardest (0.9 / 0.5): two tasks cannot co-occupy a single
 *     sensory channel, so a same-modality clash is the most costly; even a
 *     cross-modal pairing carries a residual integration cost, hence the
 *     high 0.5 floor.
 *   - code most separable (0.7 / 0.1): verbal vs spatial codes draw on the
 *     most distinct resources, so a cross-code pairing is the cheapest term.
 *   - stage (0.7 / 0.2) and visual_processing (0.7 / 0.2): intermediate.
 *
 * | Dimension          | Same | Cross |
 * |--------------------|------|-------|
 * | stage              | 0.7  | 0.2   |
 * | code               | 0.7  | 0.1   |
 * | sensory            | 0.9  | 0.5   |
 * | visual_processing  | 0.7  | 0.2   |
 */
export const FLIDIS_CONFLICT: FlidisConflictMatrix = {
  stage:             { same: 0.7, cross: 0.2 },
  code:              { same: 0.7, cross: 0.1 },
  sensory:           { same: 0.9, cross: 0.5 },
  visual_processing: { same: 0.7, cross: 0.2 },
};

const MATRIX = FLIDIS_CONFLICT;

// ── Predictor ───────────────────────────────────────────────────────────────

/**
 * Predict the Wickens-MRT interference between two patterns. Returns
 * 0 when either pattern is missing from the catalog or carries no
 * input dimensions (e.g. a malformed pattern slipped past validation —
 * defensive, shouldn't happen at runtime).
 *
 * Score interpretation: higher = more predicted interference. The
 * scale is determined by the matrix; with `FLIDIS_CONFLICT` every
 * dimension pair costs between 1.0 (all-cross: 0.2+0.1+0.5+0.2) and 3.0
 * (all-same: 0.7+0.7+0.9+0.7), so pattern-pair means lie in roughly
 * `[1.0, 3.0]` (the exact bounds shifted slightly once inapplicable axes
 * began contributing their averaged 0.45/0.7 terms; 0 only for the
 * defensive missing-pattern case). See
 * docs/platform/reference/flidis-predictor.md.
 */
export function predictInterference(
  primaryPatternId:   string,
  secondaryPatternId: string,
): number {
  const primaryDims   = getPatternInputDimensions(primaryPatternId);
  const secondaryDims = getPatternInputDimensions(secondaryPatternId);
  if (primaryDims.length === 0 || secondaryDims.length === 0) return 0;

  let total = 0;
  for (const a of primaryDims) {
    for (const b of secondaryDims) {
      total += pairwiseConflict(a, b);
    }
  }
  return total / (primaryDims.length * secondaryDims.length);
}

/**
 * Set 1 input+feedback VARIANT: mean pairwise conflict over the input ∪ feedback
 * demand vectors of both patterns. Companion to `predictInterference` (input-only,
 * the canonical Set 1). Scoring the secondary's response-paced feedback channel
 * (the confirmation flash + tone) is the alternative the input-only commitment
 * rules out; the reference §4.5 table and the report's structural-fit comparison
 * use both to test which better tracks observed cost. Additive — the canonical
 * input-only score is unchanged.
 */
export function predictInterferenceWithFeedback(
  primaryPatternId:   string,
  secondaryPatternId: string,
): number {
  const primaryDims   = getPatternInputPlusFeedbackDimensions(primaryPatternId);
  const secondaryDims = getPatternInputPlusFeedbackDimensions(secondaryPatternId);
  if (primaryDims.length === 0 || secondaryDims.length === 0) return 0;

  let total = 0;
  for (const a of primaryDims) {
    for (const b of secondaryDims) {
      total += pairwiseConflict(a, b);
    }
  }
  return total / (primaryDims.length * secondaryDims.length);
}

/**
 * Attach predicted-interference scores to every attribution link.
 * Per ADR 0010, the chart aggregates over `modalityPairKey`, so this
 * helper exists mostly to attach the key cheaply alongside the score.
 */
export function annotateLinks(
  links: AttributionLink[],
): AnnotatedAttributionLink[] {
  const cache = new Map<string, number>();
  const out: AnnotatedAttributionLink[] = [];
  for (const link of links) {
    const key = `${link.primaryPatternId} | ${link.secondaryPatternId}`;
    let score = cache.get(key);
    if (score === undefined) {
      score = predictInterference(link.primaryPatternId, link.secondaryPatternId);
      cache.set(key, score);
    }
    out.push({ ...link, predictedInterference: score, modalityPairKey: key });
  }
  return out;
}

// ── Internals ───────────────────────────────────────────────────────────────

function getPatternInputDimensions(patternId: string): WickensDimension[] {
  const pattern = getPattern(patternId);
  if (!pattern) return [];
  // Cognition-stage (working-memory / encode) dimensions are recorded in the
  // channel-load (P5, ADR 0027). They are included in the predictor score here,
  // while post-hoc analysis can isolate them to observe Threaded Cognition micro-delays.
  return pattern.channel_load_summary.input;
}

/**
 * Input ∪ feedback demand vector (deduped on the axis-tuple key). The Set 1
 * input+feedback variant scores this instead of input-only. `feedback` is
 * already deduped by derive.ts; here we union it with `input` and re-dedupe so
 * a feedback dim already present as an input dim is not double-counted.
 */
function getPatternInputPlusFeedbackDimensions(patternId: string): WickensDimension[] {
  const pattern = getPattern(patternId);
  if (!pattern) return [];
  const seen = new Set<string>();
  const out: WickensDimension[] = [];
  for (const d of [...pattern.channel_load_summary.input, ...pattern.channel_load_summary.feedback]) {
    const key = `${d.stage}|${d.code}|${d.sensory}|${d.visual_processing}`;
    if (!seen.has(key)) { seen.add(key); out.push(d); }
  }
  return out;
}

/**
 * Score one resource axis for a dimension pair. When the axis is INAPPLICABLE to
 * either dimension the same/cross comparison is undefined, so the axis contributes
 * the AVERAGE of its same/cross coefficients (ADR 0031). Two axes can be
 * inapplicable:
 *   - `sensory` — a cognition-stage dim is amodal (Wickens: cognition has no
 *     auditory/visual modality).
 *   - `visual_processing` — a non-visual dim is `n/a` (focal/ambient is a nested
 *     sub-channel of the visual modality only; a response/auditory atom has no pole).
 * `stage` and `code` are defined for every atom, so they are always literal same/cross.
 */
function axisTerm(
  entry:        { same: number; cross: number },
  inapplicable: boolean,
  isSame:       boolean,
): number {
  if (inapplicable) return (entry.same + entry.cross) / 2;
  return isSame ? entry.same : entry.cross;
}

function pairwiseConflict(a: WickensDimension, b: WickensDimension): number {
  const cognitionInvolved = a.stage === 'cognition' || b.stage === 'cognition';
  const vpInapplicable    = a.visual_processing === 'n/a' || b.visual_processing === 'n/a';
  return (
    axisTerm(MATRIX.stage,             false,             a.stage             === b.stage)
  + axisTerm(MATRIX.code,              false,             a.code              === b.code)
  + axisTerm(MATRIX.sensory,           cognitionInvolved, a.sensory           === b.sensory)
  + axisTerm(MATRIX.visual_processing, vpInapplicable,    a.visual_processing === b.visual_processing)
  );
}

// Note: this creates a module cycle with ./predictionSets (which imports predictInterference
// from this file). It's runtime-safe: predictionSets only calls predictInterference inside
// function bodies, never at module-init time, and this re-export is a lazy live binding.
export { predictProceduralCount, tonicOccupancy as predictTonicOccupancy, predictAttentionRanks as predictAttentionAllocation } from './predictionSets';
