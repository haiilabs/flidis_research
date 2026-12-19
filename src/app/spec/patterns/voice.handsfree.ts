/**
 * voice.handsfree — wake-word arms the listener → command-style
 * utterance carries both target and value (e.g. "set altitude to ten
 * thousand") → spoken "confirm" or "cancel" commits/dismisses.
 *
 * CARE: Assignment (voice throughout). The recognised value is shown as
 * an on-screen transcript the operator reads to verify before a spoken
 * "confirm" / "reject" — a visual-focal verbal verification read (no TTS
 * readback; no focal *target acquisition*). It remains the catalog's
 * LEAST visually-loaded data-entry pattern — a verbal-coded read of one
 * value, no spatial keypad scan — but not zero (ADR 0032, rule P7). The
 * natural Wickens-MRT comparison anchor for "least visually loaded
 * additional demand on top of the regulator."
 */

import type { Pattern } from '../types';
import { deriveChannelLoadSummary, deriveModalitySignature } from '../derive';

const composition: Pattern['composition'] = {
  kind: 'sequence',
  children: [
    {
      kind: 'atom',
      atom: {
        modality: 'voice',
        role: 'mode_activation',
        signal_structure: 'discrete',
        mechanism: 'wake-word',
        temporal_profile: 'wake-listen',
        feedback: { channel: 'visual', timing: 'on-completion' },
        confirmation_strategy: 'implicit-by-feedback',
      },
    },
    {
      kind: 'atom',
      atom: {
        modality: 'voice',
        role: 'value_entry',
        signal_structure: 'discrete',
        // command-utterance carries target + value as one parsed phrase
        mechanism: 'command-utterance',
        encoding: 'natural_language',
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
            modality: 'voice',
            role: 'confirmation',
            signal_structure: 'discrete',
            mechanism: 'confirm-utterance',
            encoding: 'constrained_language',
            temporal_profile: 'instant',
            feedback: { channel: 'visual', timing: 'on-completion' },
            confirmation_strategy: 'explicit-non-modal',
          },
        },
        {
          kind: 'atom',
          atom: {
            // "cancel" — same mechanism (a constrained utterance), different role
            modality: 'voice',
            role: 'dismiss',
            signal_structure: 'discrete',
            mechanism: 'confirm-utterance',
            encoding: 'constrained_language',
            temporal_profile: 'instant',
            feedback: { channel: 'visual', timing: 'on-completion' },
            confirmation_strategy: 'explicit-non-modal',
          },
        },
      ],
    },
  ],
};

export const VOICE_HANDSFREE: Pattern = {
  id: 'voice.handsfree',
  display_name: 'Voice (Hands-Free)',
  kind: 'transactional',
  modality_signature: deriveModalitySignature(composition),
  composition,
  task_config: {
    wake_word: 'AIRCRAFT',
  },
  accumulator: {
    // 'target' is implicit from the command-utterance parser's meta;
    // confirmation reads only what the spec actually accumulates.
    fields: { value: 'number' },
    write_rules: [
      { role: 'value_entry',  writes: 'value' },
      { role: 'confirmation', reads: ['value'], action: 'commit' },
      { role: 'dismiss',      action: 'discard' },
    ],
  },
  abort: {
    on_validation_failure: 'discard',
    on_dismiss: 'discard',
  },
  channel_load_summary: deriveChannelLoadSummary(composition),
};
