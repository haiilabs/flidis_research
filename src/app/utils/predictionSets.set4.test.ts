import { describe, expect, it } from 'vitest';
import { predictAttentionRanks, SEEV_EV } from './predictionSets';

describe('Set 4 — SEEV ordinal-EV attention ranks', () => {
  it('tracking state is identical for all three modalities (built-in null D1)', () => {
    const ids = ['touch.keypad', 'physical.joystick.keypad', 'voice.handsfree'];
    const expected = [
      { region: 'Attitude', ev: 9 }, { region: 'Tapes', ev: 1 },
      { region: 'Callout banner', ev: 0 }, { region: 'Control panel', ev: 0 },
    ];
    for (const id of ids) expect(predictAttentionRanks('tracking', id)).toEqual(expected);
  });
  it('callout state: manual modalities share one table (D2b lives in Set 2, not here)', () => {
    const expected = [
      { region: 'Attitude', ev: 9 }, { region: 'Control panel', ev: 6 },
      { region: 'Callout banner', ev: 4 }, { region: 'Tapes', ev: 1 },
    ];
    expect(predictAttentionRanks('callout', 'touch.keypad')).toEqual(expected);
    expect(predictAttentionRanks('callout', 'physical.joystick.keypad')).toEqual(expected);
  });
  it('callout state: voice — banner/transcript tie at 4, stable table order', () => {
    expect(predictAttentionRanks('callout', 'voice.handsfree')).toEqual([
      { region: 'Attitude', ev: 9 }, { region: 'Callout banner', ev: 4 },
      { region: 'Control panel', ev: 4 }, { region: 'Tapes', ev: 1 },
    ]);
  });
  it('D2a/D3 orderings hold structurally', () => {
    const panel = (id: string) => predictAttentionRanks('callout', id).find(r => r.region === 'Control panel')!.ev;
    expect(panel('touch.keypad')).toBeGreaterThan(panel('voice.handsfree'));          // D2a
    const att = (id: string) => predictAttentionRanks('callout', id)[0];
    expect(att('voice.handsfree')).toEqual({ region: 'Attitude', ev: 9 });            // D3 base: attitude tops voice
  });
  it('throws on unknown modality or state', () => {
    expect(() => predictAttentionRanks('callout', 'nope')).toThrow();
  });
});
