/**
 * Drift guard for docs/reports/predictor_table.json — the generated artifact
 * the Python report pipeline consumes instead of hand-maintaining theoretical
 * constants in two languages (2026-06-11 review, P2).
 *
 * If this test fails after a catalog / derivation-rule / predictor change,
 * the TypeScript side has moved: update predictor_table.json to the values
 * this test computes (printed in the failure diff) — the repo's golden-pinning
 * procedure — and re-run the Python cross-check (docs/reports/test_report_gating.py).
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getPattern } from '../spec/patterns';
import {
  predictInterference,
  predictInterferenceWithFeedback,
  FLIDIS_CONFLICT,
  predictProceduralCount,
  predictTonicOccupancy,
} from './flidisPredictor';
import { predictAttentionRanks } from './predictionSets';
import { SCENARIO_TYPES } from '../scenarios/types';

// vitest runs with cwd = repo root; import.meta.url is not a file: URL under
// the jsdom transform, so resolve from cwd instead.
const TABLE_PATH = join(process.cwd(), 'docs', 'reports', 'predictor_table.json');

interface TableDim extends Array<string> {}
interface TableModality {
  label: string;
  patternId: string;
  inputDims: TableDim[];
  predicted: number;
  feedbackDims: TableDim[];
  predictedInputFeedback: number;
}
interface PredictorTable {
  matrix: Record<string, [number, number]>;
  primary: { patternId: string; inputDims: TableDim[] };
  scenarioTypes: string[];
  modalityOrder: string[];
  modalities: Record<string, TableModality>;
  predictionSets: {
    set2: Record<string, number>;
    set3: Record<string, { low: number; high: number }>;
    set4?: {
      tracking: Array<{ region: string; ev: number }>;
      callout: Record<string, Array<{ region: string; ev: number }>>;
    };
  };
}

const table: PredictorTable = JSON.parse(readFileSync(TABLE_PATH, 'utf-8'));

/** Input dims of a catalog pattern, as sortable strings. */
function scoredDims(patternId: string): string[] {
  const pattern = getPattern(patternId);
  expect(pattern, `pattern ${patternId} missing from catalog`).toBeDefined();
  return pattern!.channel_load_summary.input
    .map(d => [d.stage, d.code, d.sensory, d.visual_processing].join('|'))
    .sort();
}

/** Feedback dims of a catalog pattern, as sortable strings. */
function feedbackDimsOf(patternId: string): string[] {
  const pattern = getPattern(patternId);
  expect(pattern, `pattern ${patternId} missing from catalog`).toBeDefined();
  return pattern!.channel_load_summary.feedback
    .map(d => [d.stage, d.code, d.sensory, d.visual_processing].join('|'))
    .sort();
}

const tableDims = (dims: TableDim[]): string[] => dims.map(d => d.join('|')).sort();

describe('predictor_table.json matches the TypeScript source of truth', () => {
  it('matrix matches FLIDIS_CONFLICT', () => {
    for (const key of ['stage', 'code', 'sensory', 'visual_processing'] as const) {
      expect(table.matrix[key]).toEqual([
        FLIDIS_CONFLICT[key].same,
        FLIDIS_CONFLICT[key].cross,
      ]);
    }
  });

  it('primary demand vector matches the regulator pattern', () => {
    expect(tableDims(table.primary.inputDims)).toEqual(scoredDims(table.primary.patternId));
  });

  it('every modality entry matches its pattern dims and predicted score', () => {
    for (const [style, entry] of Object.entries(table.modalities)) {
      expect(tableDims(entry.inputDims), `${style} dims`).toEqual(scoredDims(entry.patternId));
      const computed = predictInterference(table.primary.patternId, entry.patternId);
      expect(computed, `${style} predicted score`).toBeCloseTo(entry.predicted, 9);
      // Set 1 input+feedback variant (additive; input-only above is unchanged).
      expect(tableDims(entry.feedbackDims), `${style} feedback dims`).toEqual(feedbackDimsOf(entry.patternId));
      const computedFb = predictInterferenceWithFeedback(table.primary.patternId, entry.patternId);
      expect(computedFb, `${style} predicted input+feedback score`).toBeCloseTo(entry.predictedInputFeedback, 9);
    }
  });

  it('scenarioTypes matches the ScenarioType vocabulary', () => {
    // The Python report pipeline reads this list instead of hardcoding the
    // scenario-type literals; keep it pinned to the TS source of truth.
    expect(table.scenarioTypes).toEqual([...SCENARIO_TYPES]);
  });

  it('modalityOrder is sorted by predicted score, high to low', () => {
    const scores = table.modalityOrder.map(s => table.modalities[s].predicted);
    const sorted = [...scores].sort((a, b) => b - a);
    expect(scores).toEqual(sorted);
  });

  it('predictionSets (Set 2 / Set 3 / Set 4) match the TypeScript predictors', () => {
    // The Python report lens bank reads these instead of recomputing the keypad
    // geometry / KLM durations / SEEV attention in a second language; keep them
    // golden-pinned to the TS source of truth (predictProceduralCount /
    // predictTonicOccupancy / predictAttentionRanks).
    const ps = table.predictionSets;
    for (const [style, entry] of Object.entries(table.modalities)) {
      expect(predictProceduralCount(entry.patternId), `${style} set2`)
        .toBeCloseTo(ps.set2[style], 9);
      const e = predictTonicOccupancy(table.primary.patternId, entry.patternId);
      expect(e.low, `${style} set3 low`).toBeCloseTo(ps.set3[style].low, 9);
      expect(e.high, `${style} set3 high`).toBeCloseTo(ps.set3[style].high, 9);
    }
    // Set 4 — SEEV attention ranks (ADR 0039)
    expect(ps.set4, 'set4 exists').toBeDefined();
    const s4 = ps.set4!;
    for (const [style, entry] of Object.entries(table.modalities)) {
      expect(predictAttentionRanks('callout', entry.patternId), `${style} set4 callout`).toEqual(
        s4.callout[style]
      );
    }
    expect(predictAttentionRanks('tracking', 'touch.keypad'), 'set4 tracking').toEqual(s4.tracking);
  });
});
