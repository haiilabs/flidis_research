/**
 * Scenario-assignment builder — set-based (interface-agnostic scenarios).
 *
 * Scenarios do NOT carry a modality (modality is a runtime/route condition).
 * Experiment scenarios carry a value-SET label in their name ("… Set A/B/C")
 * plus a load (disturbance.preset). We group them into 3 matched low/high pairs
 * by set label, then assign pairs to modalities by a FIXED bijection: sorted set
 * labels (A,B,C) zipped to STUDY_MODALITIES order
 * (touch.keypad, voice.handsfree, physical.joystick.keypad). All sets are
 * difficulty-matched, so the bijection is arbitrary but deterministic.
 * (Interface-agnostic scenario design; see ADR 0034.)
 */

import type { Scenario, GeneratedScenario } from '../scenarios/types';
import type { ScenarioAssignment } from './experimentRun';
import { STUDY_MODALITIES } from './latinSquare';

function disturbancePreset(scenario: Scenario): 'low' | 'high' | undefined {
  return (scenario as GeneratedScenario).disturbance?.preset;
}

/** The set label is the token after "set " in the name (case-insensitive), uppercased. */
function setLabel(name: string): string | null {
  const m = /\bset\s+([a-z0-9]+)/i.exec(name);
  return m ? m[1].toUpperCase() : null;
}

export interface ScenarioAssignmentResult {
  assignment: ScenarioAssignment | null;
  problems: string[];
}

export function buildScenarioAssignment(scenarios: Scenario[]): ScenarioAssignmentResult {
  const problems: string[] = [];

  // 1. Baselines
  const baselines = scenarios.filter(s => s.scenarioType === 'baseline');
  const baseLow  = baselines.filter(s => disturbancePreset(s) === 'low');
  const baseHigh = baselines.filter(s => disturbancePreset(s) === 'high');
  if (baseLow.length !== 1)  problems.push(`Expected exactly 1 low baseline, found ${baseLow.length}.`);
  if (baseHigh.length !== 1) problems.push(`Expected exactly 1 high baseline, found ${baseHigh.length}.`);

  // 2. Experiment scenarios -> group into low/high pairs by SET label
  const experiment = scenarios.filter(s => s.scenarioType === 'experiment');
  const sets: Record<string, { low?: Scenario; high?: Scenario }> = {};
  for (const s of experiment) {
    const label = setLabel(s.name);
    if (!label) {
      problems.push(`Experiment scenario "${s.name}" (${s.id}) has no "Set X" label in its name.`);
      continue;
    }
    const preset = disturbancePreset(s);
    if (preset !== 'low' && preset !== 'high') {
      problems.push(`Experiment scenario "${s.name}" (${s.id}) has no low/high disturbance preset.`);
      continue;
    }
    sets[label] ??= {};
    if (sets[label][preset]) {
      problems.push(`Set ${label} has more than one ${preset} scenario (ambiguous).`);
    } else {
      sets[label][preset] = s;
    }
  }

  const labels = Object.keys(sets).sort();
  if (labels.length !== STUDY_MODALITIES.length) {
    problems.push(`Expected ${STUDY_MODALITIES.length} experiment value-sets (one per modality), found ${labels.length}: ${labels.join(', ') || '(none)'}.`);
  }
  for (const label of labels) {
    if (!sets[label].low)  problems.push(`Set ${label} is missing its low-load scenario.`);
    if (!sets[label].high) problems.push(`Set ${label} is missing its high-load scenario.`);
  }

  if (problems.length > 0) return { assignment: null, problems };

  // 3. Fixed bijection: sorted labels (A,B,C) -> STUDY_MODALITIES order.
  const perModality: Record<string, { low: string; high: string }> = {};
  labels.forEach((label, i) => {
    const modalityId = STUDY_MODALITIES[i];
    perModality[modalityId] = { low: sets[label].low!.id, high: sets[label].high!.id };
  });

  return {
    assignment: { baselineLow: baseLow[0].id, baselineHigh: baseHigh[0].id, perModality },
    problems: [],
  };
}
