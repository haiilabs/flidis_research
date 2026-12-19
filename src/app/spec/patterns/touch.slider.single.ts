/**
 * touch.slider.single — tap target to select mode → drag the single
 * shared 2-D slider → release commits.
 *
 * Same atom-shape as touch.slider.multi but with a leading target_select
 * atom because one slider serves all setpoints. Per ADR 0011 §Catalog
 * observation, this pattern is structurally equivalent to touch.gesture.tape
 * (same role sequence, same channel-load profile) — the grammar makes
 * that equivalence explicit.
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
        mechanism: 'drag',
        mapping: 'absolute',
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

export const TOUCH_SLIDER_SINGLE: Pattern = {
  id: 'touch.slider.single',
  display_name: 'Touch Slider (Single)',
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
