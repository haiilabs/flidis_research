/**
 * touch.keypad — tap target → tap digits via on-screen keypad → tap commit.
 *
 * Foley-quantify entry over a touchscreen, single-modality (CARE: Assignment).
 * Highest visual-focal demand among the secondary catalog because every
 * digit tap is a precise pointing act.
 */

import type { Atom, Pattern, Role } from '../types';
import { deriveChannelLoadSummary, deriveModalitySignature } from '../derive';

function tap(role: Role): Atom {
  return {
    modality: 'touch',
    role,
    signal_structure: 'discrete',
    mechanism: 'tap',
    encoding: 'numeric',
    temporal_profile: 'instant',
    feedback: { channel: 'visual', timing: 'immediate' },
    confirmation_strategy: 'implicit-by-feedback',
  };
}

const composition: Pattern['composition'] = {
  kind: 'sequence',
  children: [
    { kind: 'atom', atom: tap('target_select') },
    {
      kind: 'iteration',
      bounds: { min: 1, max: 6 },
      child: { kind: 'atom', atom: tap('value_entry') },
      // Per ADR 0012: tapping confirm or cancel ends the digit-entry loop.
      // The matched atom is consumed by iteration; the parent sequence's
      // trailing `choice` (next) routes on the same input. Routing is the
      // interpreter's job (Sprint 002).
      terminator: {
        kind: 'choice',
        children: [
          { kind: 'atom', atom: tap('confirmation') },
          { kind: 'atom', atom: tap('dismiss') },
        ],
      },
    },
    {
      kind: 'choice',
      children: [
        { kind: 'atom', atom: tap('confirmation') },
        { kind: 'atom', atom: tap('dismiss') },
      ],
    },
  ],
};

export const TOUCH_KEYPAD: Pattern = {
  id: 'touch.keypad',
  display_name: 'Touch Keypad',
  kind: 'transactional',
  modality_signature: deriveModalitySignature(composition),
  composition,
  accumulator: {
    fields: { target: 'enum', digits: 'list' },
    write_rules: [
      { role: 'target_select', writes: 'target' },
      { role: 'value_entry',   writes: 'digits.append' },
      { role: 'confirmation',  reads: ['target', 'digits'], action: 'commit' },
      { role: 'dismiss',       action: 'discard' },
    ],
  },
  abort: {
    on_validation_failure: 'discard',
    on_dismiss: 'discard',
  },
  channel_load_summary: deriveChannelLoadSummary(composition),
};
