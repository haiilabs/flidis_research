/**
 * Derive an atom's Wickens 4D channel-load from its STRUCTURAL fields.
 *
 * Why this exists (the circularity fix)
 * ─────────────────────────────────────
 * The MRT operationalisation test asks whether the Wickens predictor's
 * interference ranking matches observed dual-task interference. That test is
 * only meaningful if each pattern's channel-load is a function of its
 * *designed structure*, not a free per-atom judgement. If `channel_load`
 * were hand-tuned per atom, the predictor would be fitting annotations the
 * author already shaped with interference in mind — circular.
 *
 * This module makes `channel_load` a DETERMINISTIC function of the atom's
 * structural fields (modality, role, mechanism, encoding, mapping,
 * feedback.channel, …). The pattern files keep their authored literals;
 * `validate.ts` now asserts `deriveAtomChannelLoad(atom)` deep-equals the
 * literal (order-insensitive on the dimension lists). The literal is thus a
 * *provable* function of structure + this one frozen rule — that is the
 * circularity fix even with the literal retained. (Phase 2, gated on
 * controller review of the diff, strips the literals entirely.)
 *
 * The rule is composed of small contribution tables, each carrying a
 * one-line Wickens justification. It is FROZEN before any interference data
 * exists (pre-registration): structural commitments only, never tuned to
 * make a predicted ranking come out a particular way.
 *
 * Frozen theoretical parameters (the rule's commitments)
 * ──────────────────────────────────────────────────────
 *  P1  INPUT visual-focal acquisition is present iff the participant must
 *      foveate a target to act: touch (screen target) and physical (PFD /
 *      joystick target) require it; voice does not. Voice carries no input
 *      visual dimension.
 *  P2  The verbal/spatial CODE of an atom is carried by its RESPONSE
 *      dimension (touch/physical = spatial; voice articulation = verbal).
 *      `encoding` (numeric / natural_language / …) describes the value being
 *      produced, NOT a separate perceptual input channel — value readback /
 *      check lives on the FEEDBACK side, not input. So `encoding` adds no
 *      input dimension.
 *  P3  FEEDBACK always includes one visual dimension: AMBIENT (a peripheral
 *      confirmation glance) for a discrete/transactional interaction — the focal
 *      visual work is INPUT (P1/P7) — and FOCAL only for the continuous regulator,
 *      whose attitude display is the focal control variable (keyed on `role`).
 *  P4  FEEDBACK auditory load: the non-speech auditory cues (callout / key /
 *      commit / value-approach / value-arrived chimes) are CONSTANT across ALL
 *      modalities — every transactional atom carries one (spatial-auditory), VOICE
 *      included; NO modality has a verbal/TTS readback (ADR 0018; ADR 0032
 *      follow-up). Continuous-control atoms carry none. Read from `role`.
 *  P5  INPUT cognition stage (revising P2): `encoding` now adds a
 *      cognition-stage input dimension for VERBAL-CODED `value_entry` atoms
 *      (`numeric` | `symbolic` | `natural_language` | `constrained_language`)
 *      — the working-memory / encode cost of resolving and holding the value.
 *      A SPATIAL `value_entry` (a continuous `mapping`: drag/scroll on a
 *      tape/slider, no verbal encoding) gets NO cognition dimension; its value
 *      entry is perceptual-motor, not verbal-WM.
 *  P6  INPUT cognition-spatial: continuous-control atoms (regulation / pursuit /
 *      acquisition) and navigation atoms carry a COGNITION_SPATIAL dimension
 *      — the visuospatial working-memory / estimation load of the
 *      estimate-observe-adjust loop (continuous control) or holding a selector
 *      position (navigation). Per ADR 0030 the predictor scores this
 *      dimension amodally (the sensory sub-field is not used for ranking pairs
 *      that include a cognition channel).
 *  P7  INPUT visual-verification (voice-only): a voice value-transaction atom
 *      (`value_entry` | `confirmation` | `dismiss`) requires the participant to
 *      foveate the on-screen transcript and READ the recognised value to verify
 *      it before committing — a genuine input perception act, verbal-coded
 *      (reading a value/digits) on the visual-focal channel. Voice-only: touch
 *      and physical already foveate their entry surface (P1's focal
 *      acquisition), so their value-read is subsumed by that binary occupancy;
 *      voice has NO acquisition focal demand, so this verification read is its
 *      only — and genuine — visual-focal input. Because the code is VERBAL
 *      (reading a value), it collides only weakly (code-cross) with the
 *      regulator's spatial perception (ADR 0032).
 *
 * References: Wickens (2002, 2008) on Multiple Resource Theory; ADR 0004
 * (spec language), ADR 0009/0010 (predictor), ADR 0018 (auditory feedback),
 * ADR 0027 (derived channel-load; P5), ADR 0030 (amodal cognition; P6),
 * ADR 0032 (voice verification-read input; P7).
 */

import {
  COGNITION_SPATIAL,
  COGNITION_VERBAL,
  PERCEPTION_SPATIAL_AUDITORY,
  PERCEPTION_SPATIAL_VISUAL_AMBIENT,
  PERCEPTION_SPATIAL_VISUAL_FOCAL,
  PERCEPTION_VERBAL_VISUAL_FOCAL,
  RESPONSE_SPATIAL_PROPRIOCEPTIVE,
  RESPONSE_SPATIAL_TACTILE,
  RESPONSE_VERBAL_PROPRIOCEPTIVE,
} from './load';
import { CONTINUOUS_ROLES } from './types';
import type { Atom, ChannelLoad, Encoding, WickensDimension } from './types';

/**
 * Verbal-coded encodings — schemes that produce a language/symbol token the
 * participant must resolve and hold in working memory (a digit string, a
 * spoken command). `categorical` is intentionally excluded here: it is not
 * used by any `value_entry` atom in the catalog, so leaving it out avoids
 * committing to whether a one-shot category pick carries verbal-WM load.
 */
const VERBAL_CODED_ENCODINGS: ReadonlySet<Encoding> = new Set<Encoding>([
  'numeric', 'symbolic', 'natural_language', 'constrained_language',
]);

// ── INPUT contributions ──────────────────────────────────────────────────────

/**
 * input.response — the channel the participant uses to ACT.
 *   touch    → spatial / tactile      (finger on a touchscreen target)
 *   physical → spatial / proprioceptive (stick / hat / button displacement)
 *   voice    → verbal / proprioceptive  (vocal articulation)
 * Wickens: the response stage on the spatial-vs-verbal code axis. Carries
 * the atom's CODE (parameter P2): touch/physical spatial, voice verbal.
 */
function inputResponse(atom: Atom): WickensDimension {
  switch (atom.modality) {
    case 'touch':    return RESPONSE_SPATIAL_TACTILE;
    case 'physical': return RESPONSE_SPATIAL_PROPRIOCEPTIVE;
    case 'voice':    return RESPONSE_VERBAL_PROPRIOCEPTIVE;
  }
}

/**
 * input.perceptual-acquisition — a focal-visual demand to find/aim at the
 * target before acting. Present iff the act is spatially targeted on a
 * surface the participant must foveate (parameter P1): touch and physical
 * always; voice never (the recogniser needs no visual target acquisition).
 * Wickens: perception stage, spatial code, visual-focal channel.
 */
function inputVisualAcquisition(atom: Atom): WickensDimension | null {
  return atom.modality === 'voice' ? null : PERCEPTION_SPATIAL_VISUAL_FOCAL;
}

/**
 * input.cognition (verbal) — the working-memory / encode cost of a
 * verbal-coded value entry (parameter P5). Present iff the atom's `role` is
 * `value_entry` AND its `encoding` is verbal-coded (numeric / symbolic /
 * natural_language / constrained_language). A spatial `value_entry` (a
 * continuous `mapping`, no verbal encoding — drag/scroll on a tape/slider)
 * gets none: that entry is perceptual-motor, not verbal-WM. Non-`value_entry`
 * atoms get none.
 * Wickens: cognition stage, verbal code.
 */
function inputCognition(atom: Atom): WickensDimension | null {
  if (atom.role !== 'value_entry') return null;
  if (atom.encoding && VERBAL_CODED_ENCODINGS.has(atom.encoding)) {
    return COGNITION_VERBAL;
  }
  return null;
}

/**
 * input.cognition (spatial) — visuospatial WM / estimation load (P6).
 * Present for continuous-control atoms (the tracking estimate-observe-adjust loop)
 * and navigation atoms (holding a selector position). Scored amodally by the
 * predictor (ADR 0030), so it is no longer excluded from the MRT score.
 */
function inputCognitionSpatial(atom: Atom): WickensDimension | null {
  return (CONTINUOUS_ROLES.has(atom.role) || atom.role === 'navigation')
    ? COGNITION_SPATIAL : null;
}

/** Roles where a recognised/entered value is on screen to be verified. */
const VOICE_VERIFY_ROLES = new Set(['value_entry', 'confirmation', 'dismiss']);

/**
 * input.perceptual-verification (P7) — a voice value-transaction atom requires
 * foveating the on-screen transcript to verify the recognised value before
 * committing → verbal-coded visual-focal perception. Voice-only: touch/physical
 * already foveate their entry surface (P1's focal acquisition), so their read is
 * subsumed by binary occupancy; voice has no acquisition focal demand, so this is
 * its only — and genuine — visual-focal input. Verbal code (reading a value), so
 * it collides only weakly (code-cross) with the regulator's spatial perception.
 */
function inputVisualVerification(atom: Atom): WickensDimension | null {
  return (atom.modality === 'voice' && VOICE_VERIFY_ROLES.has(atom.role))
    ? PERCEPTION_VERBAL_VISUAL_FOCAL : null;
}

// ── FEEDBACK contributions ───────────────────────────────────────────────────

/**
 * feedback.visual — every atom yields a visual confirmation channel. It is
 * AMBIENT (a peripheral confirmation cue) for a discrete/transactional interaction
 * — the FOCAL visual work is on the INPUT side (acquisition P1 / verification P7),
 * so the feedback is a glance, not a re-foveation. The continuous regulator is the
 * exception: its attitude display IS the focal control variable, read continuously,
 * so its visual feedback is FOCAL (parameter P3; ADR 0032 follow-up). Keyed on
 * `role`, not `feedback.channel` (now a documentary field).
 * Wickens: perception stage, spatial code, visual focal-vs-ambient axis.
 */
function feedbackVisual(atom: Atom): WickensDimension {
  return CONTINUOUS_ROLES.has(atom.role)
    ? PERCEPTION_SPATIAL_VISUAL_FOCAL
    : PERCEPTION_SPATIAL_VISUAL_AMBIENT;
}

/**
 * feedback.auditory — the non-speech auditory cues (callout / key / commit /
 * value-approach / value-arrived chimes) are CONSTANT across ALL modalities: every
 * discrete/transactional interaction carries one (spatial-auditory), VOICE included
 * (ADR 0018; ADR 0032 follow-up). No modality has a verbal/TTS readback. The
 * continuous regulator nulls a disturbance (no target chime), so it carries none
 * (parameter P4). Wickens: perception stage, spatial code (the non-speech cue).
 */
function feedbackAuditory(atom: Atom): WickensDimension | null {
  return CONTINUOUS_ROLES.has(atom.role) ? null : PERCEPTION_SPATIAL_AUDITORY;
}

// ── Composition ──────────────────────────────────────────────────────────────

/**
 * Compute the channel-load that an atom's structural fields imply. The
 * order of dimensions matches the catalog's authored convention (response
 * first on input; visual first on feedback) but callers should compare
 * order-insensitively, mirroring how `deriveChannelLoadSummary` dedupes.
 */
export function deriveAtomChannelLoad(atom: Atom): ChannelLoad {
  const input: WickensDimension[] = [inputResponse(atom)];
  const acquisition = inputVisualAcquisition(atom);
  if (acquisition) input.push(acquisition);
  const cognition = inputCognition(atom);
  if (cognition) input.push(cognition);
  const cognitionSpatial = inputCognitionSpatial(atom);
  if (cognitionSpatial) input.push(cognitionSpatial);
  const verification = inputVisualVerification(atom);
  if (verification) input.push(verification);

  const feedback: WickensDimension[] = [feedbackVisual(atom)];
  const auditory = feedbackAuditory(atom);
  if (auditory) feedback.push(auditory);

  return { input, feedback };
}
