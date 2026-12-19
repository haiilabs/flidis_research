import type { CreateSessionParams, InteractionStyle } from './db';

/**
 * The interaction modality a session should be attributed to, or `null` for
 * baselines.
 *
 * A baseline is a primary-task-only run and is modality-agnostic. The experiment
 * runner still has to render *some* modality for a baseline slot (PFDHost needs
 * a control panel), so it uses `touch.keypad` as an inert default — which means
 * the stored `interactionStyle` is a layout artifact, not the session's modality.
 * Reading it directly mislabels baselines as "keypad" in the results UI and, worse,
 * folds baseline tracking data into the keypad cell of per-modality groupings.
 * Always route modality reads through here so a baseline contributes no modality.
 */
export function sessionModality(
  params: Pick<CreateSessionParams, 'sessionType' | 'interactionStyle'>,
): InteractionStyle | null {
  return params.sessionType === 'baseline' ? null : params.interactionStyle;
}
