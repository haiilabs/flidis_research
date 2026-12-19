/**
 * `useInterpreter` — the React adapter over `createExecution`.
 *
 * **Lazy execution**: the underlying `Execution` is NOT created at mount.
 * Instead, it's created on the first call that needs it (`fireAtom`,
 * `noteRejection`, or `noteEvent`). This means:
 *
 *  - No `execution_start` log entry until the participant interacts.
 *  - Every modality switch produces a genuinely fresh log buffer.
 *
 * Re-renders the consumer on every interpreter mutation via
 * `useSyncExternalStore`, keyed on the composite (state.version,
 * log.length). Before the first interaction the snapshot is `0` and
 * the state/log are stable stubs.
 *
 * See [docs/interpreter.md](../../../../docs/platform/reference/interpreter.md) §6 for the
 * contract this implements.
 */

import { useMemo, useRef, useSyncExternalStore } from 'react';
import type { Pattern } from '../types';
import { createExecution } from './execution';
import type {
  AtomEvent,
  Execution,
  ExecutionOptions,
  ExecutionState,
  FireResult,
  LifecycleEvent,
  LifecycleKind,
  Unsubscribe,
} from './types';
import type { LogEntry } from './log';

export interface UseInterpreterOptions extends ExecutionOptions {}

export interface UseInterpreterResult {
  /**
   * Live execution state. Before the first interaction, returns a
   * stable stub (phase: 'awaiting', empty cursor + accumulator).
   * After the first interaction, points at the real execution's state.
   */
  readonly state: ExecutionState;
  /** Live log buffer. Empty until the first interaction. */
  readonly log:   readonly LogEntry[];

  /** Fire an atom event. Creates the underlying Execution on first call. */
  fireAtom: (event: AtomEvent) => FireResult;
  /**
   * End the current execution if one exists (firing `execution_dismiss`
   * if awaiting). No-op before the first interaction.
   */
  reset:    () => void;
  /** Wipe the log buffer. No-op before the first interaction. */
  clearLog: () => void;

  /**
   * Subscribe to a lifecycle event. Subscriptions made before the first
   * interaction are queued and wired up when the underlying execution
   * is created; subsequent ones attach immediately.
   */
  on: (kind: LifecycleKind, callback: (event: LifecycleEvent) => void) => Unsubscribe;

  /**
   * Modality-side rejection log. Pure log emission; the modality
   * decides the follow-up. Useful when the plugin enforces a
   * UI-layer rule the spec doesn't capture (e.g. numeric range
   * checks on a keypad). Creates the underlying Execution on first call.
   */
  noteRejection: (reason: string, details?: Record<string, unknown>) => void;

  /**
   * Modality-side informational event log. Pure log emission. Use for
   * user actions that aren't pattern atoms (e.g. mode-select in
   * voice.ptt, which has no target_select atom). Creates the underlying
   * Execution on first call.
   */
  noteEvent: (name: string, details?: Record<string, unknown>) => void;

  /**
   * Close the live execution as `incomplete` (task-boundary janitor).
   * No-op before the first interaction.
   */
  markIncomplete: (t: number) => void;

  /** Execution id. Empty string before the first interaction. */
  readonly executionId: string;
}

// Stable stub returned from `state` and `log` before the first interaction.
// We intentionally don't freeze the arrays — consumers expect mutable
// types per ExecutionState's contract, and the stub is read-only by
// convention (no code path mutates it because there's no execution behind it).
const STUB_STATE: ExecutionState = {
  phase:       'awaiting',
  cursor:      [],
  accumulator: {},
  startedAt:   0,
  version:     0,
};
const STUB_LOG: readonly LogEntry[] = [];

interface PendingSubscription {
  kind: LifecycleKind;
  cb: (event: LifecycleEvent) => void;
  /** Mutated once the real execution is created and the subscription wires up. */
  activeUnsub: { current: Unsubscribe | null };
}

export function useInterpreter(
  pattern: Pattern,
  options?: UseInterpreterOptions,
): UseInterpreterResult {
  // Execution slot — null until the first interaction.
  const execRef    = useRef<Execution | null>(null);
  // Subscriptions registered before the first interaction. Replayed on creation.
  const pendingSubsRef = useRef<PendingSubscription[]>([]);

  // Recreate (== nullify) when pattern.id changes. useMemo gives us a
  // synchronous-during-render reset.
  const patternId = pattern.id;
  useMemo(() => {
    // If we had a prior execution for a different pattern, drop it.
    execRef.current = null;
    pendingSubsRef.current = [];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patternId]);

  // ── Snapshot wiring ──────────────────────────────────────────────
  //
  // Before exec exists: snapshot is 0. After: state.version * 1e6 + log.length.
  // The composite uniquely identifies every (state, log) pair within an
  // execution; useSyncExternalStore re-renders consumers when it changes.

  function computeSnapshot(): number {
    const exec = execRef.current;
    if (!exec) return 0;
    return exec.state.version * 1_000_000 + exec.log.length;
  }

  const lastSnapshotRef = useRef(0);
  const listenersRef    = useRef(new Set<() => void>());

  function notifyIfChanged(): void {
    const next = computeSnapshot();
    if (next === lastSnapshotRef.current) return;
    lastSnapshotRef.current = next;
    for (const l of listenersRef.current) l();
  }

  function subscribe(listener: () => void): () => void {
    listenersRef.current.add(listener);
    return () => {
      listenersRef.current.delete(listener);
    };
  }

  function getSnapshot(): number {
    return lastSnapshotRef.current;
  }

  useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  // ── Lazy creation ────────────────────────────────────────────────

  function ensureExec(): Execution {
    if (execRef.current) return execRef.current;
    const exec = createExecution(pattern, options);
    execRef.current = exec;
    // Wire any subscriptions that arrived before this point.
    for (const sub of pendingSubsRef.current) {
      sub.activeUnsub.current = exec.on(sub.kind, sub.cb);
    }
    pendingSubsRef.current = [];
    return exec;
  }

  // ── Wrapped public methods ───────────────────────────────────────

  function fireAtom(event: AtomEvent): FireResult {
    const result = ensureExec().fireAtom(event);
    notifyIfChanged();
    return result;
  }

  function reset(): void {
    // Reset only if an execution exists. Before the first interaction
    // there's nothing to reset — the interpreter is already in its
    // "fresh" pre-interaction state.
    if (execRef.current) {
      execRef.current.reset();
      notifyIfChanged();
    }
  }

  function clearLog(): void {
    if (execRef.current) {
      execRef.current.clearLog();
      notifyIfChanged();
    }
  }

  function on(
    kind: LifecycleKind,
    callback: (event: LifecycleEvent) => void,
  ): Unsubscribe {
    const exec = execRef.current;
    if (exec) {
      return exec.on(kind, callback);
    }
    // Queue until the execution exists.
    const activeUnsub = { current: null as Unsubscribe | null };
    const entry: PendingSubscription = { kind, cb: callback, activeUnsub };
    pendingSubsRef.current.push(entry);
    return () => {
      // If the entry was already wired up, unsubscribe from the live execution.
      if (activeUnsub.current) {
        activeUnsub.current();
        activeUnsub.current = null;
        return;
      }
      // Otherwise it's still in the pending queue — remove it.
      pendingSubsRef.current = pendingSubsRef.current.filter(s => s !== entry);
    };
  }

  function noteRejection(reason: string, details?: Record<string, unknown>): void {
    ensureExec().noteRejection(reason, details);
    notifyIfChanged();
  }

  function noteEvent(name: string, details?: Record<string, unknown>): void {
    ensureExec().noteEvent(name, details);
    notifyIfChanged();
  }

  function markIncomplete(t: number): void {
    if (!execRef.current) return;
    execRef.current.markIncomplete(t);
    notifyIfChanged();
  }

  const exec = execRef.current;

  return {
    state:       exec ? exec.state : STUB_STATE,
    log:         exec ? exec.log   : STUB_LOG,
    fireAtom, reset, clearLog, on, noteRejection, noteEvent, markIncomplete,
    executionId: exec ? exec.id : '',
  };
}
