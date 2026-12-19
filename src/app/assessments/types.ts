/**
 * Post-task subjective assessments. Adding a new type:
 *   1. Add to AssessmentType union
 *   2. Define the response interface
 *   3. Register the component in registry.ts
 */

export type AssessmentType = 'nasa-tlx' | 'sus' | 'flidis-usability' | 'mrq';

export interface AssessmentConfig {
  type: AssessmentType;
}

// ── NASA-TLX ─────────────────────────────────────────────────────────────────

export interface NasaTlxResponse {
  mentalDemand:   number;
  physicalDemand: number;
  temporalDemand: number;
  performance:    number;
  effort:         number;
  frustration:    number;
}

export const NASA_TLX_SUBSCALES = [
  { key: 'mentalDemand',   label: 'Mental Demand',    low: 'Low',  high: 'High', description: 'How much mental and perceptual activity was required (e.g. thinking, deciding, calculating, remembering, looking, searching)?' },
  { key: 'physicalDemand', label: 'Physical Demand',  low: 'Low',  high: 'High', description: 'How much physical activity was required (e.g. pushing, pulling, turning, controlling, activating)?' },
  { key: 'temporalDemand', label: 'Temporal Demand',  low: 'Low',  high: 'High', description: 'How much time pressure did you feel due to the rate or pace at which tasks or task elements occurred?' },
  { key: 'performance',    label: 'Performance',      low: 'Good', high: 'Poor', description: 'How successful do you think you were in accomplishing the goals of the task?' },
  { key: 'effort',         label: 'Effort',           low: 'Low',  high: 'High', description: 'How hard did you have to work (mentally and physically) to accomplish your level of performance?' },
  { key: 'frustration',    label: 'Frustration',      low: 'Low',  high: 'High', description: 'How insecure, discouraged, irritated, stressed, and annoyed were you during the task?' },
] as const;

// ── SUS ──────────────────────────────────────────────────────────────────────

export interface SusResponse {
  q1:  number;
  q2:  number;
  q3:  number;
  q4:  number;
  q5:  number;
  q6:  number;
  q7:  number;
  q8:  number;
  q9:  number;
  q10: number;
  score: number;
}

export const SUS_QUESTIONS = [
  'I think that I would like to use this system frequently.',
  'I found the system unnecessarily complex.',
  'I thought the system was easy to use.',
  'I think that I would need the support of a technical person to use this system.',
  'I found the various functions in this system were well integrated.',
  'I thought there was too much inconsistency in this system.',
  'I would imagine that most people would learn to use this system very quickly.',
  'I found the system very cumbersome to use.',
  'I felt very confident using the system.',
  'I needed to learn a lot of things before I could get going with this system.',
] as const;

export function computeSusScore(responses: number[]): number {
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    sum += i % 2 === 0 ? responses[i] - 1 : 5 - responses[i];
  }
  return sum * 2.5;
}

// FLIDIS ad-hoc usability scale — a per-modality usability questionnaire for
// in-flight data entry under continuous-control load. Designed for this study's
// RQ (modality comparison under dual-task load), with structure (per-modality
// Likert items + free text) inspired by the methodology of Lanoix et al.
// (2024). The earlier small/large setpoint-change items were dropped because
// change magnitude is no longer a study variable. The cross-modality ranking
// question was dropped because the participant cannot meaningfully rank
// modalities until they have experienced all of them — that is collected
// once at the end of the experiment on paper, outside this per-trial
// assessment.

export interface FlidisUsabilityResponse {
  overallEase:      number;
  confidence:       number;
  useWhileFlying:   number;
  errorRecovery:    number;
  perceivedSpeed:   number;
  likedFeatures:    string;
  dislikedFeatures: string;
}

export const FLIDIS_USABILITY_ITEMS = [
  {
    key: 'overallEase',
    label: 'Overall ease',
    low: 'Very easy',
    high: 'Very difficult',
    prompt: 'How easy was this control method to use for entering the requested values?',
  },
  {
    key: 'confidence',
    label: 'Confidence',
    low: 'Very confident',
    high: 'Not at all confident',
    prompt: 'How confident were you that the value you entered was correct?',
  },
  {
    key: 'useWhileFlying',
    label: 'Use while flying',
    low: 'Very easy',
    high: 'Very difficult',
    prompt: 'How easy was it to use this control method while still keeping the aircraft on target?',
  },
  {
    key: 'errorRecovery',
    label: 'Error recovery',
    low: 'Very easy',
    high: 'Very difficult',
    prompt: 'If you made a mistake, how easy was it to notice and correct it?',
  },
  {
    key: 'perceivedSpeed',
    label: 'Completion speed',
    low: 'Very fast',
    high: 'Very slow',
    prompt: 'How fast did this control method feel for completing the entries?',
  },
] as const;

// ── MRQ (Multiple Resources Questionnaire) ───────────────────────────────────
// Boles & Adair (2001), Proc. HFES 45, 1790-1794. A 7-item flight-deck subset of
// the full 17-resource instrument — see docs/thesis/subjective-assessment-
// rationale.md for the triage (which 10 resources were dropped and why). Each
// resource is rated 0-4. `wickens` records the channel each item indexes so the
// subjective profile can be compared against the derived channel-load vectors
// (ADR 0027) in a later analysis. Definitions are verbatim Boles & Adair (2001).

export interface MrqResponse {
  visualLexical:      number;
  spatialPositional:  number;
  spatialAttentive:   number;
  shortTermMemory:    number;
  manual:             number;
  vocal:              number;
  auditoryLinguistic: number;
}

export const MRQ_SCALE = [
  { value: 0, label: 'no usage' },
  { value: 1, label: 'light usage' },
  { value: 2, label: 'moderate usage' },
  { value: 3, label: 'heavy usage' },
  { value: 4, label: 'extreme usage' },
] as const;

export const MRQ_ITEMS = [
  {
    key: 'visualLexical',
    label: 'Visual lexical',
    resourceClass: 'encoding',
    wickens: '(perception, verbal, visual, focal)',
    definition: 'Required recognition of words, letters, or digits, using the sense of vision.',
  },
  {
    key: 'spatialPositional',
    label: 'Spatial positional',
    resourceClass: 'encoding',
    wickens: '(perception, spatial, visual, focal)',
    definition: 'Required recognition of a precise location as differing from other locations, using the sense of vision.',
  },
  {
    key: 'spatialAttentive',
    label: 'Spatial attentive',
    resourceClass: 'encoding',
    wickens: '(perception, spatial, visual, focal)',
    definition: 'Required focusing of attention on a location, using the sense of vision.',
  },
  {
    key: 'shortTermMemory',
    label: 'Short-term memory',
    resourceClass: 'encoding',
    wickens: '(cognition, verbal)',
    definition: 'Required remembering of information for a period of time ranging from a couple of seconds to half a minute.',
  },
  {
    key: 'manual',
    label: 'Manual',
    resourceClass: 'response',
    wickens: '(response, spatial, proprioceptive/tactile)',
    definition: 'Required movement of the arms, hands, and/or fingers.',
  },
  {
    key: 'vocal',
    label: 'Vocal',
    resourceClass: 'response',
    wickens: '(response, verbal, proprioceptive)',
    definition: 'Required use of your voice.',
  },
  {
    key: 'auditoryLinguistic',
    label: 'Auditory linguistic',
    resourceClass: 'encoding',
    wickens: '(perception, verbal, auditory) — feedback channel',
    definition: 'Required recognition of words, syllables, or other verbal parts of speech presented through the sense of hearing.',
  },
] as const;

// ── Result payload ───────────────────────────────────────────────────────────

export interface AssessmentResult {
  assessmentType: AssessmentType;
  response:       NasaTlxResponse | SusResponse | FlidisUsabilityResponse | MrqResponse;
  completedAt:    string;
  durationMs:     number;
}
