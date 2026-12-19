/**
 * Derive the scenario engine's flat event timeline from structured
 * authoring fields. `task_duration` remains the canonical end condition;
 * the engine completes the trial when the timer reaches that value.
 */

import type { GeneratedScenario, ScenarioEvent } from './types';
import type { DisturbancePreset } from '../sim/primaryControl';

export function compileScenario(scenario: GeneratedScenario): ScenarioEvent[] {
  const events: ScenarioEvent[] = [];

  if (scenario.primaryTask) {
    events.push(
      { time: 0, target: 'tracking', action: 'show' },
      { time: 0, target: 'tracking', action: 'start' },
      { time: 0, target: 'tracking', action: 'set_sensitivity', value: scenario.sensitivity },
    );

    const disturbanceStart = scenario.disturbance.startTime ?? 0;
    const disturbanceActive = scenario.disturbanceActive ?? true;
    if (!disturbanceActive) {
      events.push({ time: 0, target: 'tracking', action: 'set_disturbance', value: false });
    } else if (disturbanceStart > 0) {
      events.push({ time: 0, target: 'tracking', action: 'set_disturbance', value: false });
      events.push({
        time: disturbanceStart,
        target: 'tracking',
        action: 'set_disturbance',
        value: scenario.disturbance.preset,
      });
    } else {
      events.push({
        time: 0,
        target: 'tracking',
        action: 'set_disturbance',
        value: scenario.disturbance.preset,
      });
    }

    if (scenario.autoSolverEnabled) {
      for (const window of scenario.autoSolverWindows ?? []) {
        events.push({ time: window.startTime, target: 'tracking', action: 'set_auto' });
        events.push({ time: window.endTime, target: 'tracking', action: 'set_manual' });
      }
    }
  }

  for (const callOut of scenario.callOuts ?? []) {
    events.push({
      time: callOut.time,
      target: 'instruction',
      action: 'set_instruction',
      value: {
        text: callOut.text,
        audio: callOut.audio,
        calloutId: callOut.id,
        param: callOut.param,
        expectedValue: callOut.value,
      },
    });
    events.push({
      time: callOut.time + callOut.duration,
      target: 'instruction',
      action: 'set_instruction',
      value: null,
    });
  }

  return events.sort((a, b) => a.time - b.time);
}

export function isDisturbancePreset(value: unknown): value is DisturbancePreset {
  return value === 'low' || value === 'high';
}
