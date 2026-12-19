/**
 * touch.slider.multi — drag a dedicated 2-D slider per setpoint (one
 * slider per IAS / ALT / HDG / VS) → release commits.
 *
 * No target_select: each setpoint has its own slider, so selecting the
 * slider IS selecting the target. The release-to-commit is modelled as
 * a separate confirmation atom (mechanism: tap = the finger-up event)
 * to match v2.1 ADR 0012's worked example. The run's `task_duration`
 * bounds the entry (no per-pattern timeout); if a drag is abandoned
 * mid-motion, the task boundary closes it.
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

export const TOUCH_SLIDER_MULTI: Pattern = {
  id: 'touch.slider.multi',
  display_name: 'Touch Slider (Multi)',
  kind: 'transactional',
  modality_signature: deriveModalitySignature(composition),
  composition,
  accumulator: {
    // 'target' is implicit from which slider was touched and handled by
    // the modality plugin's component state; the spec only accumulates
    // the dragged value. The plugin pairs value + its own target before
    // calling host.setTarget on commit.
    fields: { value: 'number' },
    write_rules: [
      { role: 'value_entry',  writes: 'value' },
      { role: 'confirmation', reads: ['value'], action: 'commit' },
    ],
  },
  abort: {
    on_validation_failure: 'discard',
    on_dismiss: 'discard',
  },
  channel_load_summary: deriveChannelLoadSummary(composition),
};
