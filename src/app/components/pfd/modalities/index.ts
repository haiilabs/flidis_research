/**
 * Modality registry.
 *
 * Each registry entry binds one Pattern spec from `src/app/spec/patterns/`
 * to a Controls component. The pattern is the structural source of truth
 * for the modality (channel, role sequence, channel-load, accumulator);
 * the registry entry adds UI metadata (label, icon, accent, panelWidth)
 * needed by the Home page sidebar and PFDHost.
 *
 * Adding a new modality:
 *   1. Add the pattern spec to `src/app/spec/patterns/` and register it in
 *      `spec/patterns/index.ts` (Ticket 02 catalog).
 *   2. Implement a `<Name>Controls.tsx` component (React.FC<ModalityProps>).
 *   3. Append an entry to MODALITY_REGISTRY below — `id` must equal
 *      `spec.id`; `modalities.test.ts` enforces this.
 *
 * The Home page, sidebar, and `/pfd/:modalityId` route pick up new entries
 * automatically.
 */

import React from 'react';
import {
  SlidersHorizontal,
  Calculator,
  Mic,
  SpeechIcon,
  Hand,
  Gamepad2,
  type LucideIcon,
} from 'lucide-react';

import type { InteractionStyle } from '../../../utils/db';
import type { Pattern } from '../../../spec/types';
import type { ModalityProps } from '../PFDHost';

import {
  TOUCH_KEYPAD,
  TOUCH_SLIDER_MULTI,
  TOUCH_SLIDER_SINGLE,
  TOUCH_GESTURE_TAPE,
  VOICE_PTT,
  VOICE_HANDSFREE,
  PHYSICAL_JOYSTICK_KEYPAD,
} from '../../../spec/patterns';

import { SliderMultiControls, SliderSingleControls } from './SliderControls';
import { KeypadControls }              from './KeypadControls';
import { SpeechControls }              from './SpeechControls';
import { HandsFreeControls }           from './HandsFreeControls';
import { DirectControls }              from './DirectControls';
import { JoystickKeypadControls }      from './JoystickKeypadControls';

export interface ModalityDef {
  /**
   * Pattern ID — equal to `spec.id` by convention. Used as the URL slug
   * (`/pfd/touch.keypad`) and the Map key for `getModality`.
   */
  id:          string;
  /** Structural pattern spec from the Sprint 001 catalog. */
  spec:        Pattern;
  /** Home-page card title + sidebar label. Kept stable across Sprint 0 → 001. */
  label:       string;
  /** Lucide icon for sidebar and Home card. */
  icon:        LucideIcon;
  /** Sidebar accent token (cyan / emerald / amber / red / purple / slate). */
  accent:      string;
  /** One-line summary used on the Home page card. */
  description: string;
  /** Mapped to DB.createSession's `interaction_style` column. */
  interactionStyle: InteractionStyle;
  /** Component rendered inside PFDHost's left control panel. */
  Controls:    React.FC<ModalityProps>;
  /**
   * Study-run visibility flag — NOT a deletion. When `true`, the modality is
   * omitted from participant-facing listings (Home cards, sidebar nav) for the
   * current FLIDIS study configuration, which exercises only three modalities.
   * The entry stays fully registered: `getModality`/`BY_ID` still resolve it by
   * id/URL, so its pattern, metrics, persistence, and tests are unaffected.
   * Flip back to `false` (or delete the flag) to re-expose it for the broader
   * platform. Defaults to visible when unset.
   */
  hidden?: boolean;
}

export const MODALITY_REGISTRY: ModalityDef[] = [
  {
    id:               TOUCH_SLIDER_MULTI.id,
    spec:             TOUCH_SLIDER_MULTI,
    label:            'Slider (Multi)',
    icon:             SlidersHorizontal,
    accent:           'cyan',
    description:      'Continuous touch input via one dedicated slider per setpoint.',
    interactionStyle: 'multi-slider',
    Controls:         SliderMultiControls,
    hidden:           true, // not used in the FLIDIS study run; hidden from the picker, not deleted
  },
  {
    id:               TOUCH_SLIDER_SINGLE.id,
    spec:             TOUCH_SLIDER_SINGLE,
    label:            'Slider (Single)',
    icon:             SlidersHorizontal,
    accent:           'cyan',
    description:      'Continuous touch input via a single shared slider with target_select.',
    interactionStyle: 'single-slider',
    Controls:         SliderSingleControls,
    hidden:           true, // not used in the FLIDIS study run; hidden from the picker, not deleted
  },
  {
    id:               TOUCH_KEYPAD.id,
    spec:             TOUCH_KEYPAD,
    label:            'Keypad',
    icon:             Calculator,
    accent:           'emerald',
    description:      'Discrete touch entry through an on-screen numeric keypad.',
    interactionStyle: 'keypad',
    Controls:         KeypadControls,
  },
  {
    id:               VOICE_PTT.id,
    spec:             VOICE_PTT,
    label:            'Speech-to-text',
    icon:             Mic,
    accent:           'amber',
    description:      'Touch-gated push-to-talk; speak the value, confirm by tapping.',
    interactionStyle: 'speech',
    Controls:         SpeechControls,
    hidden:           true, // not used in the FLIDIS study run; hidden from the picker, not deleted
  },
  {
    id:               VOICE_HANDSFREE.id,
    spec:             VOICE_HANDSFREE,
    label:            'Hands-Free',
    icon:             SpeechIcon,
    accent:           'red',
    description:      'Wake-word voice control — no buttons, ATC-style commands.',
    interactionStyle: 'hands-free',
    Controls:         HandsFreeControls,
  },
  {
    id:               TOUCH_GESTURE_TAPE.id,
    spec:             TOUCH_GESTURE_TAPE,
    label:            'Direct Touch',
    icon:             Hand,
    accent:           'purple',
    description:      'Tap a PFD tape to select; drag to scrub; tap again to confirm.',
    interactionStyle: 'direct',
    Controls:         DirectControls,
    hidden:           true, // not used in the FLIDIS study run; hidden from the picker, not deleted
  },
  {
    id:               PHYSICAL_JOYSTICK_KEYPAD.id,
    spec:             PHYSICAL_JOYSTICK_KEYPAD,
    // UI label is the participant-facing name; the spec/pattern id stays
    // 'physical.joystick.keypad' for the metrics/persistence layer.
    label:            'Joystick',
    icon:             Gamepad2,
    accent:           'slate',
    description:      'Joystick + hat-switch drive cursor navigation across the same keypad interface as touch.',
    interactionStyle: 'physical-keypad',
    Controls:         JoystickKeypadControls,
  },
];

const BY_ID = new Map(MODALITY_REGISTRY.map(m => [m.id, m]));

/**
 * Participant-facing listing of modalities — Home cards and the sidebar nav
 * render from this, NOT from the full registry, so `hidden` entries drop out
 * of the picker. Everything else (route resolution, metrics, persistence,
 * tests) goes through the full `MODALITY_REGISTRY` / `getModality`, which
 * still see all entries. Flip an entry's `hidden` flag to re-expose it here.
 */
export const VISIBLE_MODALITIES: ModalityDef[] = MODALITY_REGISTRY.filter(m => !m.hidden);

export function getModality(id: string | undefined): ModalityDef | null {
  if (!id) return null;
  return BY_ID.get(id) ?? null;
}

/**
 * Participant-facing modality names shown on the usability questionnaire and
 * the cross-modality ranking screen (per 2026-06-30 session feedback — the
 * short sidebar `label` was ambiguous to participants). These are deliberately
 * the full study names; any modality outside the 3-modality study set falls
 * back to its registry `label`.
 */
const STUDY_MODALITY_LABELS: Partial<Record<InteractionStyle, string>> = {
  'keypad':          'Touch Keypad',
  'physical-keypad': 'Joystick Keypad',
  'hands-free':      'Voice Handsfree',
};

/** Full participant-facing name for questionnaire/ranking UIs. Falls back to
 *  the registry label, then the raw id, for non-study modalities. */
export function studyModalityLabel(id: string | undefined): string {
  const def = getModality(id);
  if (!def) return id ?? '';
  return STUDY_MODALITY_LABELS[def.interactionStyle] ?? def.label;
}
