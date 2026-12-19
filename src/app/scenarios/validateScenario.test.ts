import { describe, expect, it } from 'vitest';
import { prepareScenarioForPersistence, validateScenarioEvents } from './validateScenario';
import type { GeneratedScenario } from './types';

function baseScenario(overrides: Partial<GeneratedScenario> = {}): GeneratedScenario {
  return {
    id: 'sc-1',
    name: 'Test',
    scenarioType: 'practice',
    task_duration: 60,
    requireParticipantId: false,
    primaryTask: {
      kind: 'regulator',
      targetPitch: 0,
      targetRoll: 0,
      disturbancePreset: 'low',
      disturbanceSeed: 1,
      disturbanceOnsetS: 4,
    },
    disturbance: { preset: 'low', startTime: 0 },
    sensitivity: 3,
    autoSolverEnabled: false,
    autoSolverWindows: [],
    callOuts: [],
    assessments: [],
    events: [],
    ...overrides,
  };
}

describe('scenario validation', () => {
  it('rejects unsupported event targets', () => {
    const issues = validateScenarioEvents([
      { time: 0, target: 'pfd', action: 'show' },
    ]);

    expect(issues).toEqual([
      { path: 'events[0].target', message: "unsupported target 'pfd'" },
    ]);
  });

  it('rejects unsupported actions for a supported target', () => {
    const issues = validateScenarioEvents([
      { time: 0, target: 'tracking', action: 'pause' },
    ]);

    expect(issues).toEqual([
      { path: 'events[0].action', message: "unsupported tracking action 'pause'" },
    ]);
  });

  it('persists the compiled canonical event timeline', () => {
    const prepared = prepareScenarioForPersistence(baseScenario({
      events: [{ time: 0, target: 'tracking', action: 'show' }],
    }), [{ time: 0, target: 'tracking', action: 'show' }]);

    expect(prepared.events.map(event => event.action)).toEqual([
      'show',
      'start',
      'set_sensitivity',
      'set_disturbance',
    ]);
  });

  it('reports shape and authored-event validation errors together', () => {
    expect(() => prepareScenarioForPersistence(
      baseScenario({ id: '', task_duration: 0 }),
      [{ time: 0, target: 'tracking', action: 'pause' }],
    )).toThrow("id: id is required; task_duration: task_duration must be > 0; events[0].action: unsupported tracking action 'pause'");
  });

  it('rejects redundant duration fields when they disagree', () => {
    expect(() => prepareScenarioForPersistence(baseScenario({
      task_duration: 60,
      disturbance: { preset: 'low', startTime: 0, trialDurationS: 45 },
    }))).toThrow('disturbance.trialDurationS: disturbance.trialDurationS must match canonical task_duration');
  });

  it('rejects regulator disturbance preset conflicts', () => {
    expect(() => prepareScenarioForPersistence(baseScenario({
      primaryTask: {
        kind: 'regulator',
        targetPitch: 0,
        targetRoll: 0,
        disturbancePreset: 'high',
        disturbanceSeed: 1,
        disturbanceOnsetS: 4,
      },
      disturbance: { preset: 'low', startTime: 0 },
    }))).toThrow('disturbance.preset: disturbance.preset must match primaryTask.disturbancePreset for regulator scenarios');
  });
});
