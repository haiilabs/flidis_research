/**
 * physical.joystick.attitude-tracking — primary continuous pursuit task.
 *
 * A foreground cursor traverses the PFD; the participant holds it on a
 * fixed crosshair under a chosen plant gain. The aircraft attitude scene
 * behind the cursor is treated as an independently-manipulated visual
 * stimulus, with three configurable conditions: null (flat horizon),
 * coupled (attitude follows cursor displacement), decoupled (scripted
 * banking unrelated to cursor motion). The decoupled condition is the
 * platform's probe of gaze flexibility under multimodal interaction load.
 *
 * Spec ships in Sprint 001 (Ticket 02). Implementation depends on the
 * (rewritten) simulator and a cursor-rendering layer that doesn't yet
 * exist in v2.2 — Controls placeholder lands in Ticket 03.
 */

import type { Pattern } from '../types';
import { deriveChannelLoadSummary, deriveModalitySignature } from '../derive';

const composition: Pattern['composition'] = {
  kind: 'atom',
  atom: {
    modality: 'physical',
    role: 'pursuit',
    signal_structure: 'continuous',
    mechanism: 'axis-displacement',
    // Plant gain → rate control: stick angle commands cursor velocity.
    mapping: 'rate',
    temporal_profile: 'sustained',
    feedback: { channel: 'visual', timing: 'continuous' },
    confirmation_strategy: 'implicit-by-effect',
  },
};

export const PHYSICAL_JOYSTICK_ATTITUDE_TRACKING: Pattern = {
  id: 'physical.joystick.attitude-tracking',
  display_name: 'Joystick Attitude Tracking',
  kind: 'continuous',
  modality_signature: deriveModalitySignature(composition),
  composition,
  task_config: {
    background_condition: 'null',
    plant_gain: 1.0,
  },
  channel_load_summary: deriveChannelLoadSummary(composition),
};
