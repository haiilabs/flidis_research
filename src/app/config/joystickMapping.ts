/**
 * Joystick calibration mapping — source of truth lives HERE, in code.
 *
 * The mapping below is loaded by `useJoystickMapping` on app start. The
 * calibration wizard remains available for *runtime exploration* (it
 * captures and applies a fresh mapping to the live session) but it no
 * longer persists to localStorage — to commit a new mapping across
 * reloads, paste the wizard's captured JSON into `JOYSTICK_MAPPING`
 * below.
 *
 * Editing recipe:
 *   1. Open the joystick keypad modality; the wizard auto-runs on first
 *      visit (or click "Reconfigure controller").
 *   2. Step through the prompts; at the "saved" step the wizard shows a
 *      code-ready JSON snippet (also dumped to the browser console
 *      under `[joystick] new mapping`).
 *   3. Replace the literal below with that snippet, save, restart Vite.
 *
 * Leaving the constant as `null` runs the modality in "uncalibrated"
 * mode — the wizard opens on first visit; navigation is disabled until
 * a mapping is captured for the current session.
 */

import type { JoystickMapping } from '../hooks/useJoystickMapping';

export const JOYSTICK_MAPPING: JoystickMapping | null = {
  "controllerId": "T.A320 Copilot (Vendor: 044f Product: 0406)",
  "capturedAt": "2026-05-21T00:29:43.842Z",
  "activateIndex": 0,
  "focusIndex": 0,
  "hat": {
    "kind": "axis",
    "up": {
      "axisIndex": 9,
      "value": -1
    },
    "down": {
      "axisIndex": 9,
      "value": 0.14285719394683838
    },
    "left": {
      "axisIndex": 9,
      "value": 0.7142857313156128
    },
    "right": {
      "axisIndex": 9,
      "value": -0.4357142853736874
    }
  }
};
