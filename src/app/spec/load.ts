/**
 * Common Wickens 4D channel-load dimensions used across the catalog.
 * Atoms reference these by name to keep declarations terse and to ensure
 * the same channel ends up keyed the same way (so deduplication in
 * deriveChannelLoadSummary works correctly).
 *
 * Naming: <stage>_<code>_<sensory>[_<visual_processing>], all lowercase.
 *
 * Reference: Wickens (2002, 2008) on Multiple Resource Theory.
 *   stage: perception | cognition | response
 *   code:  verbal | spatial
 *   sensory: visual | auditory | tactile | proprioceptive
 *   visual_processing: focal | ambient | n/a   (only meaningful for visual)
 */

import type { WickensDimension } from './types';

// ── Perception (input/feedback) ─────────────────────────────────────────────

/** Visual focal channel — precise pointing, reading, gauge interpretation. */
export const PERCEPTION_SPATIAL_VISUAL_FOCAL: WickensDimension = {
  stage: 'perception',
  code: 'spatial',
  sensory: 'visual',
  visual_processing: 'focal',
};

/** Visual ambient channel — peripheral monitoring, glance feedback. */
export const PERCEPTION_SPATIAL_VISUAL_AMBIENT: WickensDimension = {
  stage: 'perception',
  code: 'spatial',
  sensory: 'visual',
  visual_processing: 'ambient',
};

/** Verbal-visual focal perception — reading a recognised/entered value (digits,
 *  a transcript) to verify it. Verbal CODE (symbolic content), visual-focal channel. */
export const PERCEPTION_VERBAL_VISUAL_FOCAL: WickensDimension = {
  stage: 'perception',
  code: 'verbal',
  sensory: 'visual',
  visual_processing: 'focal',
};

/** Verbal-auditory perception — listening to speech / TTS / spoken feedback. */
export const PERCEPTION_VERBAL_AUDITORY: WickensDimension = {
  stage: 'perception',
  code: 'verbal',
  sensory: 'auditory',
  visual_processing: 'n/a',
};

/** Spatial-auditory perception — non-speech auditory cues (chimes, tones). */
export const PERCEPTION_SPATIAL_AUDITORY: WickensDimension = {
  stage: 'perception',
  code: 'spatial',
  sensory: 'auditory',
  visual_processing: 'n/a',
};

// ── Response (input from participant) ───────────────────────────────────────

/** Tactile spatial response — touchscreen tap / drag / scroll. */
export const RESPONSE_SPATIAL_TACTILE: WickensDimension = {
  stage: 'response',
  code: 'spatial',
  sensory: 'tactile',
  visual_processing: 'n/a',
};

/** Proprioceptive spatial response — joystick axes, hat-direction, button-press. */
export const RESPONSE_SPATIAL_PROPRIOCEPTIVE: WickensDimension = {
  stage: 'response',
  code: 'spatial',
  sensory: 'proprioceptive',
  visual_processing: 'n/a',
};

/** Verbal response — vocal articulation. */
export const RESPONSE_VERBAL_PROPRIOCEPTIVE: WickensDimension = {
  stage: 'response',
  code: 'verbal',
  sensory: 'proprioceptive',
  visual_processing: 'n/a',
};

// ── Cognition (working-memory / encode) ─────────────────────────────────────

/**
 * Verbal-coded cognition — the working-memory / encode cost of resolving and
 * holding a value before it is produced (phonological-loop rehearsal of a
 * digit string, a spoken command, etc.). Emitted for verbal-coded
 * `value_entry` atoms (parameter P5, ADR 0027).
 *
 * The `sensory: 'auditory'` field is a PHONOLOGICAL-LOOP CONVENTION only — the
 * verbal WM store is articulatory/auditory in Baddeley's model. It is NOT read
 * by the predictor score. Both cognition dimensions (verbal and spatial) are
 * INCLUDED in the derived demand vectors; per ADR 0030 the predictor treats the
 * cognition stage amodally (averages the sensory axis for any pair involving a
 * cognition channel) rather than filtering it out.
 */
export const COGNITION_VERBAL: WickensDimension = {
  stage: 'cognition',
  code: 'verbal',
  sensory: 'auditory',
  visual_processing: 'n/a',
};

/**
 * Spatial-coded cognition — the visuospatial working-memory / estimation load
 * of holding spatial state (a control-loop estimate; a navigation position).
 * Emitted for continuous-control atoms and navigation atoms (deriveAtomLoad P6).
 *
 * The `sensory: 'visual'` field is a VISUOSPATIAL-SKETCHPAD CONVENTION only and
 * is NEVER read by the predictor score: per ADR 0030 (amodal cognition) the
 * sensory axis is averaged for any pair involving a cognition channel. It exists
 * to (a) satisfy the 4-field type and (b) give this dimension a stable dedup
 * identity distinct from COGNITION_VERBAL.
 */
export const COGNITION_SPATIAL: WickensDimension = {
  stage: 'cognition',
  code: 'spatial',
  sensory: 'visual',
  visual_processing: 'n/a',
};
