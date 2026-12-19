import type { ScenarioAssignment, TrialSlot, TrialLoad } from './experimentRun';

export type LoadOrder = 'low-first' | 'high-first';

/**
 * 8-slot block (experimental-protocol.md §5.1): both baselines first, then each
 * modality block, every pair ordered by `loadOrder`. `loadOrder` comes from
 * participant parity (odd -> 'low-first', even -> 'high-first'); the caller
 * derives it. Pure.
 */
export function buildTrialSequence(
  modalityOrder: string[],
  assignment: ScenarioAssignment,
  loadOrder: LoadOrder = 'low-first',
): TrialSlot[] {
  const loads: [TrialLoad, TrialLoad] = loadOrder === 'low-first' ? ['low', 'high'] : ['high', 'low'];

  const baselineId = (load: TrialLoad) => (load === 'low' ? assignment.baselineLow : assignment.baselineHigh);
  const slots: TrialSlot[] = loads.map((load, i) => ({
    trialIndex: i, modalityId: null, scenarioId: baselineId(load), scenarioType: 'baseline', load,
  }));

  for (const modalityId of modalityOrder) {
    const pair = assignment.perModality[modalityId];
    if (!pair) throw new Error(`no scenario assignment for modality "${modalityId}"`);
    for (const load of loads) {
      slots.push({
        trialIndex: slots.length, modalityId,
        scenarioId: load === 'low' ? pair.low : pair.high,
        scenarioType: 'experiment', load,
      });
    }
  }

  return slots;
}
