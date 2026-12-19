/**
 * Public types for the interpreter — the runtime counterpart to
 * `spec/types.ts` (static pattern definitions). See
 * [docs/interpreter.md](../../../../docs/platform/reference/interpreter.md) for the full
 * contract.
 */

import type {
  AtomNode,
  ChoiceNode,
  IterationNode,
  Mechanism,
  Modality,
  Pattern,
  Role,
  SequenceNode,
} from '../types';
import type { LogEntry } from './log';

// ── Atom event (runtime payload) ────────────────────────────────────────────

/**
 * Runtime payload dispatched by a modality plugin via `fireAtom`. Matched
 * against the currently-expected atom node by (modality, role, mechanism).
 * Optional fields inform the modality but never affect interpreter matching.
 */
export interface AtomEvent {
  modality:  Modality;
  role:      Role;
  mechanism: Mechanism;

  /** Numeric value or label the atom carries (digit, target enum, parsed speech). */
  value?:    number | string | null;
  /** Modality-specific extra fields (e.g. raw transcript on a voice utterance). */
  meta?:     Record<string, unknown>;

  /**
   * Sim-time clock override in seconds. Tests inject this for
   * deterministic log timestamps; in production the interpreter samples
   * its `now` option instead.
   */
  t?:        number;
}

// ── fireAtom result ─────────────────────────────────────────────────────────

export type FireResult =
  | { kind: 'match' }
  | { kind: 'no_match';   reason: string }
  | { kind: 'committed';  payload: Record<string, unknown> }
  | { kind: 'dismissed' }
  | { kind: 'aborted';    reason: string }
  | { kind: 'bad_event';  reason: string };

// ── Execution state ─────────────────────────────────────────────────────────

export type ExecutionPhase = 'awaiting' | 'committed' | 'dismissed' | 'aborted' | 'incomplete';

/**
 * Cursor frame. The stack representation: bottom of stack is the root
 * composition; top is the node currently awaiting input (always an atom
 * leaf for transactional patterns in this sprint's scope).
 */
export type CursorFrame =
  | { kind: 'sequence';  index: number;     node: SequenceNode }
  | { kind: 'choice';                       node: ChoiceNode }
  | { kind: 'iteration'; completed: number; phase: 'child' | 'terminator'; node: IterationNode }
  | { kind: 'atom';                         node: AtomNode };

export type AccumulatorState = Record<string, unknown>;

export interface ExecutionState {
  phase:        ExecutionPhase;
  cursor:       CursorFrame[];
  accumulator:  AccumulatorState;
  /** Sim-time seconds — captured at execution_start. */
  startedAt:    number;
  /** Sim-time seconds — set on commit/dismiss/abort. */
  endedAt?:     number;
  /**
   * Monotonic counter incremented on every state mutation. React adapter
   * (Ticket 02) subscribes via useSyncExternalStore on this so consumers
   * re-render when state changes mutably.
   */
  version:      number;
}

// ── Lifecycle events ────────────────────────────────────────────────────────

export type LifecycleKind =
  | 'execution_start'
  | 'execution_commit'
  | 'execution_dismiss'
  | 'execution_abort'
  | 'execution_incomplete';

export type LifecycleEvent =
  | { kind: 'execution_start';   executionId: string; patternId: string; startedAt: number }
  | { kind: 'execution_commit';  executionId: string; payload: Record<string, unknown>; startedAt: number; endedAt: number }
  | { kind: 'execution_dismiss'; executionId: string; startedAt: number; endedAt: number }
  | { kind: 'execution_abort';   executionId: string; reason: string; startedAt: number; endedAt: number }
  | { kind: 'execution_incomplete'; executionId: string; startedAt: number; endedAt: number };

export type Unsubscribe = () => void;

// ── Public Execution interface ──────────────────────────────────────────────

export interface Execution {
  readonly id:      string;
  readonly pattern: Pattern;
  readonly state:   ExecutionState;
  readonly log:     readonly LogEntry[];

  /** Dispatch an atom event from a modality plugin. Synchronous. */
  fireAtom(event: AtomEvent): FireResult;

  /**
   * End the current execution if awaiting (fires execution_dismiss) and
   * reset state to "before the first atom event." The log retains entries
   * from prior executions; call `clearLog()` to wipe it.
   */
  reset(): void;

  /** Wipe the log buffer. Preserves current execution state. */
  clearLog(): void;

  /**
   * Close the current execution as `incomplete` if it's still awaiting
   * (fires `execution_incomplete`). No-op otherwise. Called at the task
   * boundary when a run ends with an entry still in progress — the
   * participant was slow/abandoned, not aborted by a timeout.
   */
  markIncomplete(t: number): void;

  /** Subscribe to a lifecycle event. Returns an unsubscribe function. */
  on(kind: LifecycleKind, callback: (event: LifecycleEvent) => void): Unsubscribe;

  /**
   * Record a modality-side rejection in the log. Used when the plugin
   * detects a condition the spec doesn't model — e.g. an out-of-range
   * numeric entry on a keypad. Pure log emission; does NOT change
   * execution state. The modality decides the follow-up (reset, abort,
   * leave awaiting).
   */
  noteRejection(reason: string, details?: Record<string, unknown>): void;

  /**
   * Record a neutral modality-side event in the log. Use this for user
   * actions that matter for post-hoc analysis but don't have an atom
   * counterpart in the pattern — e.g. voice.ptt has no target_select
   * atom but the participant still chooses a mode at the UI level.
   * Pure log emission; does NOT change execution state. See also
   * `noteRejection` for *negative* events (out-of-range, cancellation).
   */
  noteEvent(name: string, details?: Record<string, unknown>): void;
}

// ── Options ─────────────────────────────────────────────────────────────────

export interface ExecutionOptions {
  /** Sim-time clock. Defaults to () => Date.now() / 1000. */
  now?: () => number;
  /** Override the auto-generated execution id (useful in tests). */
  executionId?: string;
  /**
   * Synchronous "flush whatever's in the log to persistence right now"
   * callback. Called inside `reset()` AFTER the dismiss terminal row is
   * emitted (when phase was awaiting) but BEFORE the log is cleared, so
   * the dismiss persists under the old executionId. Also catches any
   * earlier abort row that fired during the same event handler. Without
   * this, every cancellation / abort row gets wiped synchronously by
   * `log.length = 0` before React's flush effect runs. PFDHost wires
   * this to its `flushNow` callback (introduced in Sprint 0011 for the
   * task-boundary `markIncomplete` close).
   */
  flushNow?: () => void;
}

// ── Log entry types ─────────────────────────────────────────────────────────

/**
 * Re-exported from log.ts. Declared here as a type-only re-export to keep
 * the cycle between types.ts and log.ts shallow.
 */
export type { LogEntry } from './log';
