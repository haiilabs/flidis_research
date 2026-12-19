/**
 * physical.joystick.regulator — primary continuous-control regulator task.
 *
 * The participant maintains zero pitch and roll on the PFD against a
 * sum-of-sines disturbance applied as a rate input on each axis. The
 * canonical compensatory tracking paradigm (McRuer & Krendel 1959;
 * Wickens 2002).
 *
 * Configurable lever: disturbance preset (LOW: 7 components ≈1.0° RMS;
 * HIGH: 10 components ≈2.0° RMS) with a 4 s raised-cosine onset envelope.
 *
 * Spec ships in Sprint 001 (Ticket 02). Implementation depends on the
 * (rewritten) simulator — Controls placeholder lands in Ticket 03.
 */

import type { Pattern } from '../types';
import { deriveChannelLoadSummary, deriveModalitySignature } from '../derive';

const composition: Pattern['composition'] = {
  kind: 'atom',
  atom: {
    modality: 'physical',
    role: 'regulation',
    signal_structure: 'continuous',
    mechanism: 'axis-displacement',
    mapping: 'rate',
    temporal_profile: 'sustained',
    feedback: { channel: 'visual', timing: 'continuous' },
    confirmation_strategy: 'implicit-by-effect',
  },
};

export const PHYSICAL_JOYSTICK_REGULATOR: Pattern = {
  id: 'physical.joystick.regulator',
  display_name: 'Joystick Regulator',
  kind: 'continuous',
  modality_signature: deriveModalitySignature(composition),
  composition,
  task_config: {
    disturbance_preset: 'low',
    // Raised-cosine onset envelope ramp-up time (seconds). Bumped from
    // 2 → 4 on 2026-05-20 to give participants stabilization time
    // before the disturbance reaches full amplitude.
    disturbance_onset_envelope_s: 4,
  },
  channel_load_summary: deriveChannelLoadSummary(composition),
};
