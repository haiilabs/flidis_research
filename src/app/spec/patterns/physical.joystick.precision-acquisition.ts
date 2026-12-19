/**
 * physical.joystick.precision-acquisition — primary continuous acquisition task.
 *
 * The participant brings an aircraft state from rest to a target value
 * (altitude, airspeed) and stabilises there. Each trial decomposes into
 * three phases — pre-acquisition, active acquisition, sustained hold —
 * and the observable phenomenon is how secondary-task modality
 * interferes differently across them.
 *
 * The phase decomposition is metric attribution (Sprint 003), not spec
 * composition — phases emerge from participant behaviour over time, not
 * from operator-tree structure (per ADR 0004).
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
    role: 'acquisition',
    signal_structure: 'continuous',
    mechanism: 'axis-displacement',
    mapping: 'rate',
    temporal_profile: 'sustained',
    feedback: { channel: 'visual', timing: 'continuous' },
    confirmation_strategy: 'implicit-by-effect',
  },
};

export const PHYSICAL_JOYSTICK_PRECISION_ACQUISITION: Pattern = {
  id: 'physical.joystick.precision-acquisition',
  display_name: 'Joystick Precision Acquisition',
  kind: 'continuous',
  modality_signature: deriveModalitySignature(composition),
  composition,
  task_config: {
    target_axis: 'altitude',
    target_value: 10000,
  },
  channel_load_summary: deriveChannelLoadSummary(composition),
};
