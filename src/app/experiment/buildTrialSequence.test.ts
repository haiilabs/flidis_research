import { describe, expect, it } from 'vitest';
import { buildTrialSequence } from './buildTrialSequence';
import type { ScenarioAssignment } from './experimentRun';

const ASSIGNMENT: ScenarioAssignment = {
  baselineLow: 'base-low', baselineHigh: 'base-high',
  perModality: {
    'touch.keypad':             { low: 't-low', high: 't-high' },
    'voice.handsfree':          { low: 'v-low', high: 'v-high' },
    'physical.joystick.keypad': { low: 'j-low', high: 'j-high' },
  },
};
const ORDER = ['touch.keypad', 'voice.handsfree', 'physical.joystick.keypad'];

describe('buildTrialSequence', () => {
  it('low-first: baselines [low,high] then each block [low,high]', () => {
    const seq = buildTrialSequence(ORDER, ASSIGNMENT, 'low-first');
    expect(seq.map(s => s.trialIndex)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(seq[0]).toMatchObject({ scenarioType: 'baseline', load: 'low',  scenarioId: 'base-low',  modalityId: null });
    expect(seq[1]).toMatchObject({ scenarioType: 'baseline', load: 'high', scenarioId: 'base-high', modalityId: null });
    expect(seq[2]).toMatchObject({ modalityId: 'touch.keypad', load: 'low',  scenarioId: 't-low'  });
    expect(seq[3]).toMatchObject({ modalityId: 'touch.keypad', load: 'high', scenarioId: 't-high' });
  });

  it('high-first: baselines [high,low] then each block [high,low]', () => {
    const seq = buildTrialSequence(ORDER, ASSIGNMENT, 'high-first');
    expect(seq[0]).toMatchObject({ scenarioType: 'baseline', load: 'high', scenarioId: 'base-high', modalityId: null });
    expect(seq[1]).toMatchObject({ scenarioType: 'baseline', load: 'low',  scenarioId: 'base-low',  modalityId: null });
    expect(seq[2]).toMatchObject({ modalityId: 'touch.keypad', load: 'high', scenarioId: 't-high' });
    expect(seq[3]).toMatchObject({ modalityId: 'touch.keypad', load: 'low',  scenarioId: 't-low'  });
    // every modality block is high-then-low
    expect(seq[4]).toMatchObject({ modalityId: 'voice.handsfree', load: 'high' });
    expect(seq[6]).toMatchObject({ modalityId: 'physical.joystick.keypad', load: 'high' });
  });

  it('orders modality blocks per modalityOrder, 8 slots total', () => {
    const seq = buildTrialSequence(['voice.handsfree', 'physical.joystick.keypad', 'touch.keypad'], ASSIGNMENT, 'low-first');
    expect(seq).toHaveLength(8);
    expect(seq[2].modalityId).toBe('voice.handsfree');
    expect(seq[4].modalityId).toBe('physical.joystick.keypad');
    expect(seq[6].modalityId).toBe('touch.keypad');
  });

  it('throws if a modality in the order has no assignment', () => {
    expect(() => buildTrialSequence(['unknown'], ASSIGNMENT, 'low-first')).toThrow();
  });
});
