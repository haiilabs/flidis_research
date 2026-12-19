/**
 * touch.gesture.tape — tap on PFD tape → drag/scroll to scrub value →
 * release commits.
 *
 * Structurally equivalent to touch.slider.single (same role sequence,
 * same channel-load profile); the only differences are mechanism
 * (scroll-gesture vs drag) and mapping (relative vs absolute). The
 * grammar makes this equivalence formal — if a study finds them
 * indistinguishable in metrics, that's a signal that the taxonomy
 * classifies them correctly.
 */

import type { Pattern } from '../types';
import { deriveChannelLoadSummary, deriveModalitySignature } from '../derive';

const composition: Pattern['composition'] = {
  kind: 'sequence',
  children: [
    {
      kind: 'atom',
      atom: {
        modality: 'touch',
        role: 'target_select',
        signal_structure: 'discrete',
        mechanism: 'tap',
        temporal_profile: 'instant',
        feedback: { channel: 'visual', timing: 'immediate' },
        confirmation_strategy: 'implicit-by-feedback',
      },
    },
    {
      kind: 'atom',
      atom: {
        modality: 'touch',
        role: 'value_entry',
        signal_structure: 'continuous',
        mechanism: 'scroll-gesture',
        mapping: 'relative',
        temporal_profile: 'sustained',
        feedback: { channel: 'visual', timing: 'continuous' },
        confirmation_strategy: 'implicit-by-effect',
      },
    },
    {
      kind: 'atom',
      atom: {
        modality: 'touch',
        role: 'confirmation',
        signal_structure: 'discrete',
        mechanism: 'tap',
        temporal_profile: 'instant',
        feedback: { channel: 'visual', timing: 'immediate' },
        confirmation_strategy: 'implicit-by-effect',
      },
    },
  ],
};

export const TOUCH_GESTURE_TAPE: Pattern = {
  id: 'touch.gesture.tape',
  display_name: 'Touch Tape Gesture',
  kind: 'transactional',
  modality_signature: deriveModalitySignature(composition),
  composition,
  accumulator: {
    fields: { target: 'enum', value: 'number' },
    write_rules: [
      { role: 'target_select', writes: 'target' },
      { role: 'value_entry',   writes: 'value' },
      { role: 'confirmation',  reads: ['target', 'value'], action: 'commit' },
    ],
  },
  abort: {
    on_validation_failure: 'discard',
    on_dismiss: 'discard',
  },
  channel_load_summary: deriveChannelLoadSummary(composition),
};
