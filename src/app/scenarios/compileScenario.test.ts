import { describe, expect, it } from 'vitest';
import { compileScenario } from './compileScenario';
import type { CallOut, GeneratedScenario } from './types';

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
    disturbance: { preset: 'low', startTime: 0, trialDurationS: 60 },
    sensitivity: 3,
    autoSolverEnabled: false,
    autoSolverWindows: [],
    callOuts: [],
    assessments: [],
    events: [],
    ...overrides,
  };
}

function callOut(overrides: Partial<CallOut> = {}): CallOut {
  return {
    id: 'co-1',
    time: 10,
    duration: 20,
    text: 'SET ALT: 5000',
    audio: 'voice',
    param: 'ALT',
    value: 5000,
    ...overrides,
  };
}

describe('compileScenario', () => {
  it('emits t=0 tracking setup for every scenario', () => {
    const events = compileScenario(baseScenario());
    const t0 = events.filter(event => event.time === 0).map(event => event.action);

    expect(t0).toContain('show');
    expect(t0).toContain('start');
    expect(t0).toContain('set_sensitivity');
    expect(t0).toContain('set_disturbance');
  });

  it('does not emit terminal stop/hide events because task_duration owns completion', () => {
    const events = compileScenario(baseScenario({ task_duration: 45 }));

    expect(events.some(event => event.time === 45 && event.action === 'stop')).toBe(false);
    expect(events.some(event => event.time === 45 && event.action === 'hide')).toBe(false);
  });

  it('gates disturbance when the start time is delayed', () => {
    const events = compileScenario(baseScenario({
      disturbance: { preset: 'high', startTime: 5, trialDurationS: 60 },
    }));
    const disturbance = events.filter(event => event.action === 'set_disturbance');

    expect(disturbance).toHaveLength(2);
    expect(disturbance[0]).toMatchObject({ time: 0, value: false });
    expect(disturbance[1]).toMatchObject({ time: 5, value: 'high' });
  });

  it('emits auto-solver windows only when enabled', () => {
    expect(compileScenario(baseScenario()).find(event => event.action === 'set_auto')).toBeUndefined();

    const events = compileScenario(baseScenario({
      autoSolverEnabled: true,
      autoSolverWindows: [{ startTime: 10, endTime: 20 }, { startTime: 40, endTime: 50 }],
    }));

    expect(events.filter(event => event.action === 'set_auto').map(event => event.time)).toEqual([10, 40]);
    expect(events.filter(event => event.action === 'set_manual').map(event => event.time)).toEqual([20, 50]);
  });

  it('emits instruction open and clear pairs for callouts', () => {
    const events = compileScenario(baseScenario({
      callOuts: [
        callOut({ id: 'a', time: 10, duration: 20, text: 'SET ALT: 5000' }),
        callOut({ id: 'b', time: 30, duration: 10, text: 'SET IAS: 250', audio: 'chime', param: 'IAS' }),
      ],
    }));

    const instructions = events.filter(event => event.action === 'set_instruction');
    expect(instructions).toHaveLength(4);
    expect(instructions[0]).toMatchObject({
      time: 10,
      value: { calloutId: 'a', text: 'SET ALT: 5000', audio: 'voice', param: 'ALT', expectedValue: 5000 },
    });
    expect(instructions[1]).toMatchObject({ time: 30, value: null });
    expect(instructions[2]).toMatchObject({ time: 30, value: { calloutId: 'b' } });
    expect(instructions[3]).toMatchObject({ time: 40, value: null });
  });

  it('keeps emitted events sorted by time', () => {
    const events = compileScenario(baseScenario({
      autoSolverEnabled: true,
      autoSolverWindows: [{ startTime: 30, endTime: 40 }],
      callOuts: [callOut({ time: 10, duration: 5 })],
    }));

    for (let index = 1; index < events.length; index += 1) {
      expect(events[index].time).toBeGreaterThanOrEqual(events[index - 1].time);
    }
  });
});
