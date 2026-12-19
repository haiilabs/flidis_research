import { describe, expect, it } from 'vitest';
import { buildScenarioAssignment } from './scenarioAssignment';
import type { GeneratedScenario } from '../scenarios/types';

function expScn(id: string, name: string, preset: 'low' | 'high'): GeneratedScenario {
  return { id, name, scenarioType: 'experiment', task_duration: 180, events: [], disturbance: { preset } } as unknown as GeneratedScenario;
}
function baseScn(id: string, preset: 'low' | 'high'): GeneratedScenario {
  return { id, name: `Baseline ${preset}`, scenarioType: 'baseline', task_duration: 180, events: [], disturbance: { preset } } as unknown as GeneratedScenario;
}

// Names carry the SET label and load — NEVER a modality id.
const COMPLETE = [
  baseScn('b-low', 'low'), baseScn('b-high', 'high'),
  expScn('aL', 'Low Task Load Set A', 'low'),   expScn('aH', 'High Task Load Set A', 'high'),
  expScn('bL', 'Low Task Load Set B', 'low'),   expScn('bH', 'High Task Load Set B', 'high'),
  expScn('cL', 'Low Task Load Set C', 'low'),   expScn('cH', 'High Task Load Set C', 'high'),
];

describe('buildScenarioAssignment', () => {
  it('builds a complete assignment from set-labelled scenarios with NO modality id in any name', () => {
    const { assignment, problems } = buildScenarioAssignment(COMPLETE);
    expect(problems).toEqual([]);
    expect(assignment).not.toBeNull();
    expect(assignment!.baselineLow).toBe('b-low');
    expect(assignment!.baselineHigh).toBe('b-high');
    // fixed bijection: sorted set labels (A,B,C) -> STUDY_MODALITIES order (touch, voice, joystick)
    expect(assignment!.perModality['touch.keypad']).toEqual({ low: 'aL', high: 'aH' });
    expect(assignment!.perModality['voice.handsfree']).toEqual({ low: 'bL', high: 'bH' });
    expect(assignment!.perModality['physical.joystick.keypad']).toEqual({ low: 'cL', high: 'cH' });
  });

  it('flags a set that has a low but no high', () => {
    const missing = COMPLETE.filter(s => s.id !== 'cH');
    const { assignment, problems } = buildScenarioAssignment(missing);
    expect(assignment).toBeNull();
    expect(problems.join(' ')).toMatch(/set c/i);
  });

  it('flags when there are not exactly 3 set-labelled experiment pairs', () => {
    const onlyTwoSets = COMPLETE.filter(s => !['cL', 'cH'].includes(s.id));
    const { assignment, problems } = buildScenarioAssignment(onlyTwoSets);
    expect(assignment).toBeNull();
    expect(problems.length).toBeGreaterThan(0);
  });

  it('flags missing baselines', () => {
    const noBase = COMPLETE.filter(s => s.scenarioType !== 'baseline');
    const { assignment, problems } = buildScenarioAssignment(noBase);
    expect(assignment).toBeNull();
    expect(problems.join(' ')).toMatch(/baseline/i);
  });
});
