import type { NasaTlxResponse } from '../../assessments/types';

/**
 * Mean of the six NASA-TLX subscales — the "raw TLX" workload aggregate.
 * Mirrors the helper in metricsExport.ts; duplicated here so the
 * participant summary module is self-contained and unit-testable without
 * pulling in the CSV export layer.
 */
export function nasaTlxOverall(response: NasaTlxResponse): number {
  const subscales = [
    response.mentalDemand, response.physicalDemand, response.temporalDemand,
    response.performance, response.effort, response.frustration,
  ];
  return subscales.reduce((sum, v) => sum + v, 0) / subscales.length;
}
