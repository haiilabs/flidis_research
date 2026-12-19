/**
 * voice.ptt — push-to-talk on a touchscreen mic button.
 *
 * Touchscreen tap selects target → touchscreen tap on the mic arms the
 * recogniser → voice digit utterance carries the value → touchscreen
 * tap commits or dismisses. CARE: Complementarity (touch scaffolds,
 * voice carries the value).
 *
 * Naming note: v2.1's catalog used `voice.ptt` for joystick-button-
 * scaffolded PTT and reserved `voice.ptt.touch-scaffold` for this
 * variant. v2.2 has no joystick-scaffolded PTT in scope, so we collapse
 * the namespace — see ADR 0004 for the rationale.
 *
 * Target-select note: the leading touch.tap target_select reflects the
 * actual UI flow — participant taps an IAS/ALT/HDG/VS mode button before
 * tapping the mic. v2.1's draft pattern omitted this step, conflating
 * the mode selection with the recogniser-arming tap; v2.2 separates them
 * so post-hoc analysis sees the participant's mode choice explicitly.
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
        role: 'mode_activation',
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
        modality: 'voice',
        role: 'value_entry',
        signal_structure: 'discrete',
        mechanism: 'digit-utterance',
        encoding: 'numeric',
        temporal_profile: 'instant',
        feedback: { channel: 'visual', timing: 'on-completion' },
        confirmation_strategy: 'implicit-by-feedback',
      },
    },
    {
      kind: 'choice',
      children: [
        {
          kind: 'atom',
          atom: {
            modality: 'touch',
            role: 'confirmation',
            signal_structure: 'discrete',
            mechanism: 'tap',
            temporal_profile: 'instant',
            feedback: { channel: 'visual', timing: 'immediate' },
            confirmation_strategy: 'explicit-non-modal',
          },
        },
        {
          kind: 'atom',
          atom: {
            modality: 'touch',
            role: 'dismiss',
            signal_structure: 'discrete',
            mechanism: 'tap',
            temporal_profile: 'instant',
            feedback: { channel: 'visual', timing: 'immediate' },
            confirmation_strategy: 'explicit-non-modal',
          },
        },
      ],
    },
  ],
};

export const VOICE_PTT: Pattern = {
  id: 'voice.ptt',
  display_name: 'Voice (Push-to-Talk)',
  kind: 'transactional',
  modality_signature: deriveModalitySignature(composition),
  composition,
  accumulator: {
    fields: { target: 'enum', value: 'number' },
    write_rules: [
      { role: 'target_select', writes: 'target' },
      { role: 'value_entry',   writes: 'value' },
      { role: 'confirmation',  reads: ['target', 'value'], action: 'commit' },
      { role: 'dismiss',       action: 'discard' },
    ],
  },
  abort: {
    on_validation_failure: 'discard',
    on_dismiss: 'discard',
  },
  channel_load_summary: deriveChannelLoadSummary(composition),
};
