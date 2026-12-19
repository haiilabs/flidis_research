import { describe, expect, it } from 'vitest';
import { klmDuration, tonicOccupancy, voiceDuration } from './predictionSets';

describe('Set 3 — tonic occupancy', () => {
  it('manual KLM duration = N*K + 2*M (K=0.2, M=1.35)', () => {
    // touch [2,5,0]: N=5 -> 5*0.2 + 2*1.35 = 3.7 s
    expect(klmDuration('touch.keypad', [2,5,0])).toBeCloseTo(3.7, 6);
  });

  it('voice duration composes the KLM operators (closed forms)', () => {
    expect(voiceDuration([2,5,0]).min).toBeCloseTo(7.1 + 0.6 * 3, 6);   // 8.9
    expect(voiceDuration([2,5,0]).max).toBeCloseTo(11.6 + 1.3 * 3, 6);  // 15.5
    expect(voiceDuration([1,5,0,0,0]).min).toBeCloseTo(10.1, 6);
    expect(voiceDuration([1,5,0,0,0]).max).toBeCloseTo(18.1, 6);
  });
  it('voice tonic occupancy is the structural band', () => {
    const v = tonicOccupancy('physical.joystick.regulator', 'voice.handsfree');
    expect(v.low).toBeCloseTo(0.254889, 5);
    expect(v.high).toBeCloseTo(0.448568, 5);
  });
  it('Set 3 ranking is robust across the whole voice band', () => {
    const v = tonicOccupancy('physical.joystick.regulator', 'voice.handsfree');
    const j = tonicOccupancy('physical.joystick.regulator', 'physical.joystick.keypad');
    const t = tonicOccupancy('physical.joystick.regulator', 'touch.keypad');
    expect(v.low).toBeGreaterThan(j.high);   // even the band MINIMUM beats joystick
    expect(j.high).toBeGreaterThan(t.high);
  });

  it('golden-pin: touch.keypad tonic occupancy ~0.12778', () => {
    const t = tonicOccupancy('physical.joystick.regulator', 'touch.keypad');
    expect(t.low).toBeCloseTo(0.12778, 5);
    expect(t.high).toBeCloseTo(0.12778, 5);
  });

  it('golden-pin: physical.joystick.keypad tonic occupancy ~0.18208', () => {
    const j = tonicOccupancy('physical.joystick.regulator', 'physical.joystick.keypad');
    expect(j.low).toBeCloseTo(0.18208, 5);
    expect(j.high).toBeCloseTo(0.18208, 5);
  });
});
