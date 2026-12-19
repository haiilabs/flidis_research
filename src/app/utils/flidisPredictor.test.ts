/**
 * Tests for the Wickens-MRT canonical predictor.
 *
 * Numeric expectations are derived by hand from the published matrix
 * and the catalog's `channel_load_summary.input` for each pattern;
 * see the inline comments on each test for the derivation.
 */

import { describe, expect, it } from 'vitest';
import {
  FLIDIS_CONFLICT,
  predictInterference,
  annotateLinks,
} from './flidisPredictor';
import type { AttributionLink } from './metrics';
import { getPattern } from '../spec/patterns';

describe('FLIDIS_CONFLICT', () => {
  it('encodes the FLIDIS-owned same/cross coefficients (ADR 0030)', () => {
    expect(FLIDIS_CONFLICT).toEqual({
      stage:             { same: 0.7, cross: 0.2 },
      code:              { same: 0.7, cross: 0.1 },
      sensory:           { same: 0.9, cross: 0.5 },
      visual_processing: { same: 0.7, cross: 0.2 },
    });
  });
});

describe('predictInterference', () => {
  it('self-pairing dominates other pairings of the SAME pattern (per-pattern upper bound)', () => {
    // A pattern's demand vector against itself scores every dimension at its
    // same-pole coefficient, so it dominates any pairing of that SAME pattern
    // against a different secondary. (Amodal cognition averaging means this is
    // only guaranteed within a fixed primary, not across patterns with
    // different dimension counts — see the cross-pattern note below.)
    const selfKeypad   = predictInterference('touch.keypad',                'touch.keypad');
    const selfReg      = predictInterference('physical.joystick.regulator', 'physical.joystick.regulator');
    const keypadVoice  = predictInterference('touch.keypad',                'voice.ptt');
    const regKeypad    = predictInterference('physical.joystick.regulator', 'touch.keypad');

    // touch.keypad's self-pair dominates touch.keypad × anything-else.
    expect(selfKeypad).toBeGreaterThanOrEqual(keypadVoice);
    // regulator's self-pair dominates regulator × anything-else.
    expect(selfReg).toBeGreaterThanOrEqual(regKeypad);

    // NOTE (amodal): the self-pair is NOT a universal cross-pattern upper
    // bound. touch.keypad's self-pair (3 dims, one a cognition dim averaged on
    // the sensory axis) is below regulator × touch.keypad, because cognition
    // dims only contribute the averaged sensory term. This is expected.
    expect(selfKeypad).toBeLessThan(regKeypad);
  });

  it('predicts higher conflict for primary × keypad than primary × voice (the headline MRT claim for FLIDIS)', () => {
    const regulatorKeypad = predictInterference('physical.joystick.regulator', 'touch.keypad');
    const regulatorPTT    = predictInterference('physical.joystick.regulator', 'voice.ptt');
    const regulatorHF     = predictInterference('physical.joystick.regulator', 'voice.handsfree');

    // visual + spatial + manual primary against an equally visual+spatial+manual secondary →
    // should be substantially higher than the same primary against a verbal/auditory secondary.
    expect(regulatorKeypad).toBeGreaterThan(regulatorPTT);
    expect(regulatorKeypad).toBeGreaterThan(regulatorHF);
  });

  it('produces scores in the expected band ([~0.6, ~3.0]) for catalog patterns', () => {
    const pairs: [string, string][] = [
      ['physical.joystick.regulator',             'touch.keypad'],
      ['physical.joystick.regulator',             'voice.ptt'],
      ['physical.joystick.regulator',             'voice.handsfree'],
      ['physical.joystick.attitude-tracking',     'touch.slider.multi'],
      ['physical.joystick.precision-acquisition', 'physical.joystick.keypad'],
    ];
    for (const [a, b] of pairs) {
      const score = predictInterference(a, b);
      expect(score).toBeGreaterThan(0.6);
      expect(score).toBeLessThanOrEqual(3.0);
    }
  });

  it('returns 0 for unknown patternIds (defensive against historical / removed patterns)', () => {
    expect(predictInterference('made.up.id', 'touch.keypad')).toBe(0);
    expect(predictInterference('touch.keypad', 'also.made.up')).toBe(0);
  });

  it('is symmetric in its arguments (Wickens conflict is undirected)', () => {
    const ab = predictInterference('physical.joystick.regulator', 'touch.keypad');
    const ba = predictInterference('touch.keypad', 'physical.joystick.regulator');
    expect(ab).toBeCloseTo(ba);
  });

  // ── Cognition-stage exclusion (P5, ADR 0027) ───────────────────────────────

  it('the formal prediction matrix includes the cognition stage with inapplicable-axis averaging (2.0875 / 2.00 / 1.6444)', () => {
    // The cognition-stage dimensions are included in the MRT score. Inapplicable
    // axes average their same/cross coefficients (ADR 0031): sensory for any
    // cognition dim, visual_processing for any non-visual (`n/a`) dim.
    // FLIDIS_CONFLICT values; voice re-frozen 1.6167 -> 1.6444 after ADR 0032
    // (P7 voice verification-read input dim). Touch/joystick unchanged.
    expect(predictInterference('physical.joystick.regulator', 'physical.joystick.keypad'))
      .toBeCloseTo(2.0875, 2);
    expect(predictInterference('physical.joystick.regulator', 'touch.keypad'))
      .toBeCloseTo(2.0, 2);
    expect(predictInterference('physical.joystick.regulator', 'voice.handsfree'))
      .toBeCloseTo(1.6444444444444444, 2);
  });

  it('inapplicable-axis averaging: ordering joystick > touch > voice holds', () => {
    // Cognition dims average the sensory axis; non-visual (`n/a`) dims average
    // the visual_processing axis (ADR 0031). Ordering must hold.
    const j = predictInterference('physical.joystick.regulator', 'physical.joystick.keypad');
    const t = predictInterference('physical.joystick.regulator', 'touch.keypad');
    const v = predictInterference('physical.joystick.regulator', 'voice.handsfree');
    expect(j).toBeGreaterThan(t);
    expect(t).toBeGreaterThan(v);
  });

  it('a verbal-coded secondary carries a cognition dim in its channel-load and it IS scored', () => {
    // touch.keypad and voice.handsfree both have verbal-coded value_entry
    // atoms, so their channel_load_summary.input now includes a cognition
    // dimension. The predictor evaluates it as part of the total score.
    for (const id of ['touch.keypad', 'voice.handsfree', 'voice.ptt']) {
      const p = getPattern(id);
      expect(p).not.toBeNull();
      expect(p?.channel_load_summary.input.some(d => d.stage === 'cognition'),
        `${id} should record a cognition dim in its channel-load`).toBe(true);
    }
  });

  it('the spatial-entry secondaries carry NO cognition dim (tape/slider)', () => {
    // touch.slider.* and touch.gesture.tape enter their value by continuous
    // mapping (drag/scroll), not verbal encoding — no cognition dim recorded.
    for (const id of ['touch.slider.single', 'touch.slider.multi', 'touch.gesture.tape']) {
      const p = getPattern(id);
      expect(p).not.toBeNull();
      expect(p?.channel_load_summary.input.some(d => d.stage === 'cognition'),
        `${id} should NOT record a cognition dim`).toBe(false);
    }
  });
});

describe('annotateLinks', () => {
  function link(opts: {
    primary:   string;
    secondary: string;
    overlapMs?: number;
  }): AttributionLink {
    return {
      primaryExecutionId:   `${opts.primary}-pe`,
      primaryPatternId:     opts.primary,
      secondaryExecutionId: `${opts.secondary}-se`,
      secondaryPatternId:   opts.secondary,
      overlapStartedAt:     0,
      overlapEndedAt:       1,
      overlapMs:            opts.overlapMs ?? 1000,
    };
  }

  it('attaches predictedInterference + modalityPairKey to every link', () => {
    const annotated = annotateLinks([
      link({ primary: 'physical.joystick.regulator', secondary: 'touch.keypad' }),
    ]);
    expect(annotated).toHaveLength(1);
    expect(annotated[0].modalityPairKey).toBe('physical.joystick.regulator | touch.keypad');
    expect(annotated[0].predictedInterference).toBeGreaterThan(0);
  });

  it('caches the predictor result per modality pair (same key = same score, computed once)', () => {
    const links = [
      link({ primary: 'physical.joystick.regulator', secondary: 'touch.keypad', overlapMs: 1000 }),
      link({ primary: 'physical.joystick.regulator', secondary: 'touch.keypad', overlapMs: 2000 }),
      link({ primary: 'physical.joystick.regulator', secondary: 'voice.ptt',    overlapMs: 500 }),
    ];
    const annotated = annotateLinks(links);
    expect(annotated[0].predictedInterference).toBe(annotated[1].predictedInterference);
    expect(annotated[0].predictedInterference).not.toBe(annotated[2].predictedInterference);
  });

  it('preserves the original AttributionLink fields unchanged', () => {
    const original = link({ primary: 'physical.joystick.regulator', secondary: 'touch.keypad', overlapMs: 1234 });
    const [annotated] = annotateLinks([original]);
    expect(annotated.primaryExecutionId).toBe(original.primaryExecutionId);
    expect(annotated.secondaryExecutionId).toBe(original.secondaryExecutionId);
    expect(annotated.overlapMs).toBe(1234);
  });

  it('returns an empty array for empty input', () => {
    expect(annotateLinks([])).toEqual([]);
  });
});
