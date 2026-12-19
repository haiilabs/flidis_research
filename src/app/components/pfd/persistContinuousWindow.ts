/**
 * Pure helper for translating `PrimaryTaskWindowEvent` events into rows
 * for `pattern_log_entries`. Per [ADR 0008](../../../../docs/adr/0008-continuous-pattern-execution-emission.md),
 * a continuous-pattern window persists as a 2-row group in the same
 * store transactional patterns already use — `execution_start` at the
 * `stopped → running` transition, then `execution_commit` (with the
 * metric summary as payload) or `execution_abort` at the `running →
 * stopped` transition.
 *
 * PFDHost wires the hook's `onPrimaryTaskWindow` callback to a function
 * that calls `mapWindowEventToWrite` and dispatches the resulting write
 * to `DB.logPatternEntry`. Keeping the mapping pure means tests can
 * pin the start/commit/abort shapes without rendering React or hitting
 * a persistence backend.
 */

import type { PrimaryTaskKind } from '../../sim/primaryControl';
import type { PatternLogEntryInput } from '../../utils/db';
import type { PrimaryTaskWindowEvent } from '../../hooks/usePrimaryControlTask';

/** ADR 0008 §"Pattern-id mapping" — matches the catalog ids set in Sprint 001. */
export const PRIMARY_TASK_PATTERN_ID: Record<PrimaryTaskKind, string> = {
  'regulator':             'physical.joystick.regulator',
  'attitude-tracking':     'physical.joystick.attitude-tracking',
  'precision-acquisition': 'physical.joystick.precision-acquisition',
};

/** Live state for the currently-open continuous window. `null` when no window is open. */
export interface ContinuousWindowState {
  executionId: string;
  patternId:   string;
  startT:      number;
}

export interface WindowEventOutput {
  write:     PatternLogEntryInput;
  nextState: ContinuousWindowState | null;
}

let nextLocalId = 1;

/**
 * Local id factory. Mirrors `db.ts`'s `newId` shape (`cont-<n>-<base36>`).
 * The interpreter generates its own executionIds for transactional
 * patterns; continuous patterns mint their own here so the two ranges
 * never collide.
 */
export function newContinuousExecutionId(): string {
  return `cont-${nextLocalId++}-${Date.now().toString(36)}`;
}

/** Test helper — resets the local counter so executionIds are deterministic. */
export function _resetContinuousIdCounter(): void {
  nextLocalId = 1;
}

/**
 * Map one window-lifecycle event to its pattern_log_entries write.
 *
 * Returns `null` when the event can't be persisted — currently only
 * when a `close` / `abort` arrives without an open window (the hook
 * was unmounted mid-window, or the host missed the `open`).
 *
 * `abortReasonOverride` lets PFDHost label the abort more precisely
 * than the hook can (e.g. the user pressed Reset, so the host knows
 * the reason is `'user_reset'` rather than the hook's default
 * `'scenario_end_no_metrics'`).
 */
export function mapWindowEventToWrite(
  event:                PrimaryTaskWindowEvent,
  current:              ContinuousWindowState | null,
  abortReasonOverride?: string,
): WindowEventOutput | null {
  if (event.kind === 'open') {
    const patternId   = PRIMARY_TASK_PATTERN_ID[event.taskKind];
    const executionId = newContinuousExecutionId();
    const nextState: ContinuousWindowState = { executionId, patternId, startT: event.t };
    return {
      write: {
        executionId,
        patternId,
        entry: { t: event.t, kind: 'execution_start', executionId, patternId },
      },
      nextState,
    };
  }

  // close + abort both need an open window to attach to.
  if (!current) return null;

  const { executionId, patternId, startT } = current;
  const durationMs = Math.max(0, Math.round((event.t - startT) * 1000));

  if (event.kind === 'close') {
    const payload: Record<string, unknown> = {
      taskKind:           event.taskKind,
      durationS:          event.metrics.durationS,
      rmseMean:           event.metrics.rmseMean,
      rmseFinal:          event.metrics.rmseFinal,
      stickRms:           event.metrics.stickRms,
      stickEnergy:        event.metrics.stickEnergy,
      controlEffortTotal: event.metrics.controlEffortTotal,
      ecsFinal:           event.metrics.ecsFinal,
      finalPhase:         event.metrics.finalPhase,
    };
    return {
      write: {
        executionId,
        patternId,
        entry: { t: event.t, kind: 'execution_commit', executionId, payload, durationMs },
      },
      nextState: null,
    };
  }

  // event.kind === 'abort'
  return {
    write: {
      executionId,
      patternId,
      entry: {
        t:           event.t,
        kind:        'execution_abort',
        executionId,
        reason:      abortReasonOverride ?? event.reason,
        durationMs,
      },
    },
    nextState: null,
  };
}
