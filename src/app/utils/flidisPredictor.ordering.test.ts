import { describe, expect, it } from 'vitest';
import { predictInterference } from './flidisPredictor';

const PRIMARY  = 'physical.joystick.regulator';
const JOYSTICK = 'physical.joystick.keypad';
const TOUCH    = 'touch.keypad';
const VOICE    = 'voice.handsfree';

// The matrix and aggregation sensitivity knobs were removed (ADR 0031): FLIDIS
// owns a single parameterisation and a single mean-over-pairs aggregator, so the
// only thing to pin here is the headline ordering itself. The remaining knobs
// (demand-side input vs input+feedback; weighting Set 1 vs Set 2) are FLIDIS-
// internal and not yet implemented.
describe('FLIDIS predictor headline ordering', () => {
  it('orders joystick > touch > voice (the pre-registered falsifiable anchor)', () => {
    const joystick = predictInterference(PRIMARY, JOYSTICK);
    const touch    = predictInterference(PRIMARY, TOUCH);
    const voice    = predictInterference(PRIMARY, VOICE);
    expect(joystick).toBeGreaterThan(touch);
    expect(touch).toBeGreaterThan(voice);
  });

  it('preserves the robust partial order {joystick, touch} > voice', () => {
    const joystick = predictInterference(PRIMARY, JOYSTICK);
    const touch    = predictInterference(PRIMARY, TOUCH);
    const voice    = predictInterference(PRIMARY, VOICE);
    expect(joystick).toBeGreaterThan(voice);
    expect(touch).toBeGreaterThan(voice);
  });
});
