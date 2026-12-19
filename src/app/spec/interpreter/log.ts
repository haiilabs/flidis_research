/**
 * Structured execution log — one entry per interpreter event. Every
 * `Execution` carries a log; tests assert against it, the dev panel
 * (Ticket 02) renders it, and Sprint 003's `pattern_executions` table
 * persists exactly this shape.
 *
 * See [docs/interpreter.md](../../../../docs/platform/reference/interpreter.md) §5 for the
 * full entry catalog and three worked examples.
 */

import type { AtomEvent } from './types';

export type LogEntry =
  | { t: number; kind: 'execution_start';     executionId: string; patternId: string }
  | { t: number; kind: 'execution_commit';    executionId: string; payload: Record<string, unknown>; durationMs: number }
  | { t: number; kind: 'execution_dismiss';   executionId: string; durationMs: number }
  | { t: number; kind: 'execution_abort';     executionId: string; reason: string; durationMs: number }
  | { t: number; kind: 'execution_incomplete'; executionId: string; durationMs: number }
  | { t: number; kind: 'atom_received';       atom: AtomEvent }
  | { t: number; kind: 'atom_match';          path: string; routedToBoth?: boolean }
  | { t: number; kind: 'atom_no_match';       atom: AtomEvent; expected: string }
  | { t: number; kind: 'accumulator_write';   field: string; op: 'set' | 'append'; value: unknown }
  | { t: number; kind: 'accumulator_action';  action: 'commit' | 'discard'; payload?: Record<string, unknown> }
  | { t: number; kind: 'cursor_advance';      from: string; to: string }
  | { t: number; kind: 'iteration_continue';  completed: number }
  | { t: number; kind: 'iteration_complete';  iterations: number }
  | { t: number; kind: 'iteration_below_min'; completed: number; min: number }
  | { t: number; kind: 'timer_start';         which: 'timeout' | 'interval_max'; durationMs: number; nodePath: string }
  | { t: number; kind: 'timer_fire';          which: 'timeout' | 'interval_max'; nodePath: string }
  | { t: number; kind: 'timer_cancel';        which: 'timeout' | 'interval_max'; nodePath: string }
  | { t: number; kind: 'validation_error';    missing: string[] }
  | { t: number; kind: 'bad_event';           atom: AtomEvent; reason: string }
  /**
   * Modality-side rejection — the plugin detected a condition the spec
   * doesn't model (e.g. out-of-range numeric entry on a keypad) and is
   * recording it for post-hoc analysis. Does NOT change interpreter
   * state; the modality decides what follow-up to take (reset, abort,
   * stay awaiting). Emitted via `execution.noteRejection(reason, details)`.
   */
  | { t: number; kind: 'modality_rejection';  reason: string; details?: Record<string, unknown> }
  /**
   * Modality-side informational event — a user action that has no atom
   * counterpart in the pattern but matters for post-hoc analysis. For
   * example, voice.ptt has no target_select atom, but the participant
   * still chooses an IAS/ALT/HDG/VS mode at the UI level; that choice
   * is recorded here. Unlike modality_rejection, this is neutral — it
   * doesn't imply anything went wrong. Emitted via
   * `execution.noteEvent(name, details)`.
   */
  | { t: number; kind: 'modality_event';      name:   string; details?: Record<string, unknown> };

export type LogEntryKind = LogEntry['kind'];
