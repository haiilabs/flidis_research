/**
 * physical.joystick.keypad — joystick hat + action button drive
 * mode/digit selection. The longest pattern in the catalog.
 *
 * Grammar (corrected, ADR mrt-predictor-revision):
 *   button-1 (action button) carries every discrete ACTION role:
 *     mode_activation, target_select, value_entry, confirmation, dismiss.
 *   the hat switch is PURE navigation — it only moves a selector
 *     (role: 'navigation', mechanism: 'hat-direction', dwell 200 ms);
 *     it never enters a value or commits.
 *
 *   button-1: mode_activation  (open mode selector)
 *   hat → navigate            (dwell 200 ms)
 *   button-1: target_select    (pick mode / setpoint → accumulator.target)
 *   iteration (N digits, 1..6):
 *     hat → navigate          (dwell 200 ms)
 *     button-1: value_entry    (encoding numeric → accumulator.digits.append)
 *   terminator: button-1 confirmation OR button-1 dismiss
 *   choice: button-1 confirmation (commit) OR button-1 dismiss (discard)
 *
 * The hat is pure navigation; button-1 carries every action role AND the
 * loop terminator/commit. The move-into-the-confirm-zone is UI-only: the
 * Controls track the hat's zone but do NOT emit a navigation atom for it.
 * That is exactly what lets the BUTTON terminator fire — if the terminator
 * were itself a hatNav (as in the prior buggy grammar), it would carry the
 * same (modality, role, mechanism) signature as the iteration child's
 * leading hatNav, the interpreter's "current top matches first" check
 * (execution.ts maybeTransitionToTerminator) would always route a hat to
 * the child, and the loop could never exit → the transaction was
 * uncommittable. Making the terminator a button (distinct signature)
 * mirrors the proven touch.keypad structure and restores commit.
 *
 * This fixes the prior bug where the hat was mislabelled `value_entry`
 * and the per-digit button collided with the final commit under one
 * `confirmation` role. Now value_entry is verbal-coded (encoding
 * numeric) so the predictor sees the working-memory cost of the digit
 * string, and navigation carries the cognition-spatial selector-hold
 * load — both distinct from confirmation/target_select.
 *
 * CARE: Assignment (physical throughout). Tree-position atom count:
 * prefix (mode_activation + nav + target_select) = 3; iteration child
 * (nav + value_entry) fired N times = 2·N; the commit is the single
 * button press that fires the iteration terminator (which routes to the
 * trailing choice — see touch.keypad's terminator-routing dual-match) = 1.
 * So 3 + 2·N + 1 = 2·N + 4 input events for N digits, vs. touch.keypad's
 * 1 + N + 1 — roughly 2× the input events, all on the same physical
 * channel, with the per-digit hat navigation being the extra spatial cost.
 * The terminator is a BUTTON, not a hat: emitting a confirm-zone nav atom
 * would re-enter the digit loop (identical signature to the child's leading
 * hatNav), so the confirm-zone move stays UI-only. This is a quantitative
 * claim that flows from the grammar.
 *
 * Spec ships in Sprint 001 (Ticket 02). JoystickKeypadControls is real and
 * wired: it maps physical input → roles by CONTEXT (the same hat / button-1
 * fires different roles depending on the interpreter's position in the
 * grammar). The hat moves DOM focus only (cursor state); atoms are emitted
 * via the keypad atom strategy when button-1 is pressed.
 */

import type { Pattern, Atom } from '../types';
import { deriveChannelLoadSummary, deriveModalitySignature } from '../derive';

function buttonPress(role: Atom['role'], encoding?: Atom['encoding']): Atom {
  return {
    modality: 'physical', role, signal_structure: 'discrete', mechanism: 'button-press',
    ...(encoding ? { encoding } : {}),
    temporal_profile: 'instant',
    feedback: { channel: 'visual', timing: 'immediate' },
    confirmation_strategy: 'implicit-by-feedback',
  };
}

function hatNav(): Atom {
  return {
    modality: 'physical', role: 'navigation', signal_structure: 'discrete',
    mechanism: 'hat-direction', temporal_profile: 'instant',
    feedback: { channel: 'visual', timing: 'immediate' },
    confirmation_strategy: 'implicit-by-feedback',
  };
}

const composition: Pattern['composition'] = {
  kind: 'sequence',
  children: [
    { kind: 'atom', atom: buttonPress('mode_activation') },
    { kind: 'atom', timing: { dwell: 200 }, atom: hatNav() },
    { kind: 'atom', atom: buttonPress('target_select') },
    {
      kind: 'iteration',
      bounds: { min: 1, max: 6 },
      child: {
        kind: 'sequence',
        children: [
          { kind: 'atom', timing: { dwell: 200 }, atom: hatNav() },
          { kind: 'atom', atom: buttonPress('value_entry', 'numeric') },
        ],
      },
      terminator: {
        kind: 'choice',
        children: [
          { kind: 'atom', atom: buttonPress('confirmation') },
          { kind: 'atom', atom: buttonPress('dismiss') },
        ],
      },
    },
    {
      kind: 'choice',
      children: [
        { kind: 'atom', atom: buttonPress('confirmation') },
        { kind: 'atom', atom: buttonPress('dismiss') },
      ],
    },
  ],
};

export const PHYSICAL_JOYSTICK_KEYPAD: Pattern = {
  id: 'physical.joystick.keypad',
  display_name: 'Joystick Keypad',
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
