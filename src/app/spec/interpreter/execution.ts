/**
 * `createExecution(pattern)` — the interpreter's main entry point.
 *
 * Owns a single execution's mutable state: cursor stack, accumulator,
 * lifecycle subscribers, log buffer. Pure JS — no React. See
 * [docs/interpreter.md](../../../../docs/platform/reference/interpreter.md) §4 for the
 * algorithm in detail.
 */

import type {
  AccumulatorWriteRule,
  CompositionNode,
  Pattern,
} from '../types';
import { applyRuleForRole, isMissing, type WriteLogEntry } from './accumulator';
import {
  advanceAfterAtomMatch,
  atomMatches,
  cursorPath,
  descendToAwaitingAtom,
  eventMatchesNode,
  findChoiceMatch,
  UnsupportedOperatorError,
  type AdvanceResult,
} from './cursor';
import type { LogEntry } from './log';
import type {
  AtomEvent,
  CursorFrame,
  Execution,
  ExecutionOptions,
  ExecutionState,
  FireResult,
  LifecycleEvent,
  LifecycleKind,
  Unsubscribe,
} from './types';

// ── Public factory ──────────────────────────────────────────────────────────

export function createExecution(pattern: Pattern, options: ExecutionOptions = {}): Execution {
  if (pattern.kind !== 'transactional') {
    throw new UnsupportedPatternKindError(pattern.kind);
  }

  const now = options.now ?? (() => Date.now() / 1000);
  // Mutable so reset() can mint a fresh id per transaction (see reset()).
  // When the caller pins an id (tests), keep it stable across resets.
  const externalId = options.executionId !== undefined;
  let executionId = options.executionId ?? generateExecutionId();
  const startedAt = now();

  const state: ExecutionState = {
    phase: 'awaiting',
    cursor: descendToAwaitingAtom(pattern.composition),
    accumulator: {},
    startedAt,
    version: 0,
  };

  const log: LogEntry[] = [];
  const subscribers = new Map<LifecycleKind, Set<(event: LifecycleEvent) => void>>();

  // ── Helpers (closed over) ──────────────────────────────────────────────

  function emit(entry: LogEntry): void {
    log.push(entry);
  }

  function notify(kind: LifecycleKind, event: LifecycleEvent): void {
    const subs = subscribers.get(kind);
    if (!subs) return;
    for (const cb of subs) cb(event);
  }

  function bumpVersion(): void {
    state.version += 1;
  }

  function endExecution(endedAt: number, phase: 'committed' | 'dismissed' | 'aborted' | 'incomplete'): void {
    state.phase = phase;
    state.endedAt = endedAt;
    bumpVersion();
  }

  function commitWith(t: number, payload: Record<string, unknown>): FireResult {
    emit({ t, kind: 'accumulator_action', action: 'commit', payload });
    emit({
      t, kind: 'execution_commit',
      executionId, payload,
      durationMs: Math.round((t - state.startedAt) * 1000),
    });
    endExecution(t, 'committed');
    notify('execution_commit', {
      kind: 'execution_commit', executionId, payload, startedAt: state.startedAt, endedAt: t,
    });
    return { kind: 'committed', payload };
  }

  function dismissWith(t: number): FireResult {
    emit({ t, kind: 'accumulator_action', action: 'discard' });
    emit({
      t, kind: 'execution_dismiss',
      executionId,
      durationMs: Math.round((t - state.startedAt) * 1000),
    });
    endExecution(t, 'dismissed');
    notify('execution_dismiss', {
      kind: 'execution_dismiss', executionId, startedAt: state.startedAt, endedAt: t,
    });
    return { kind: 'dismissed' };
  }

  function abortWith(t: number, reason: string): FireResult {
    // Guard against double-termination: callers should never reach
    // abortWith on a non-awaiting execution, but defence in depth keeps
    // a stray call from clobbering committed / dismissed / aborted.
    if (state.phase !== 'awaiting') {
      return { kind: 'aborted', reason };
    }
    emit({
      t, kind: 'execution_abort',
      executionId, reason,
      durationMs: Math.round((t - state.startedAt) * 1000),
    });
    endExecution(t, 'aborted');
    notify('execution_abort', {
      kind: 'execution_abort', executionId, reason, startedAt: state.startedAt, endedAt: t,
    });
    return { kind: 'aborted', reason };
  }

  function markIncomplete(t: number): void {
    if (state.phase !== 'awaiting') return;
    emit({ t, kind: 'accumulator_action', action: 'discard' });
    emit({
      t, kind: 'execution_incomplete',
      executionId,
      durationMs: Math.round((t - state.startedAt) * 1000),
    });
    endExecution(t, 'incomplete');
    notify('execution_incomplete', {
      kind: 'execution_incomplete', executionId, startedAt: state.startedAt, endedAt: t,
    });
  }

  // Initial start entry + lifecycle notify
  emit({ t: startedAt, kind: 'execution_start', executionId, patternId: pattern.id });
  notify('execution_start', {
    kind: 'execution_start', executionId, patternId: pattern.id, startedAt,
  });
  emit({ t: startedAt, kind: 'cursor_advance', from: '<start>', to: cursorPath(state.cursor) });

  // ── Phase transition for iteration ─────────────────────────────────

  function maybeTransitionToTerminator(event: AtomEvent, t: number): void {
    // Find the nearest iteration frame in 'child' phase.
    let iterIdx = -1;
    for (let i = state.cursor.length - 1; i >= 0; i--) {
      const f = state.cursor[i];
      if (f.kind === 'iteration' && f.phase === 'child') {
        iterIdx = i;
        break;
      }
    }
    if (iterIdx === -1) return;
    const iterFrame = state.cursor[iterIdx] as Extract<CursorFrame, { kind: 'iteration' }>;

    // Current top first — does it already match? If yes, no transition needed.
    const top = state.cursor[state.cursor.length - 1];
    if (top.kind === 'atom' && atomMatches(top.node, event)) return;
    if (top.kind === 'choice' && findChoiceMatch(top.node, event) >= 0) return;

    // Does the event match the terminator subtree?
    if (!eventMatchesNode(iterFrame.node.terminator, event)) return;

    // Below min? Log and reject (the caller checks rejection separately).
    if (iterFrame.completed < iterFrame.node.bounds.min) {
      emit({
        t, kind: 'iteration_below_min',
        completed: iterFrame.completed, min: iterFrame.node.bounds.min,
      });
      return;
    }

    // Capture the iteration frame's path (not the full descended cursor)
    // so the cursor_advance `from` field consistently identifies the
    // iteration node we're leaving, regardless of how deeply its child
    // subtree had descended.
    const childPhasePath = cursorPath(state.cursor.slice(0, iterIdx + 1));

    // Pop frames above the iteration, flip phase, re-descend.
    while (state.cursor.length > iterIdx + 1) state.cursor.pop();
    iterFrame.phase = 'terminator';

    descendInto(state.cursor, iterFrame.node.terminator);
    const toPath = cursorPath(state.cursor);
    emit({ t, kind: 'cursor_advance', from: childPhasePath, to: toPath });
  }

  // ── Choice resolution at top ──────────────────────────────────────

  function resolveChoiceAtTop(event: AtomEvent, t: number): void {
    const top = state.cursor[state.cursor.length - 1];
    if (top.kind !== 'choice') return;
    const idx = findChoiceMatch(top.node, event);
    if (idx < 0) return;
    // Descend into the matched child. The choice frame stays in the stack.
    const fromPath = cursorPath(state.cursor);
    descendInto(state.cursor, top.node.children[idx]);
    const toPath = cursorPath(state.cursor);
    emit({ t, kind: 'cursor_advance', from: fromPath, to: toPath });
  }

  // ── Terminator routing detection ──────────────────────────────────

  /**
   * If the about-to-match top atom is inside an iteration's terminator
   * subtree, AND the parent sequence's next child would also match this
   * same event, return the parent-sequence info so the caller can re-fire.
   */
  function detectTerminatorRouting(event: AtomEvent): { kind: 'routed' } | null {
    // Find an iteration frame in 'terminator' phase in the stack.
    let iterIdx = -1;
    for (let i = state.cursor.length - 1; i >= 0; i--) {
      const f = state.cursor[i];
      if (f.kind === 'iteration' && f.phase === 'terminator') {
        iterIdx = i;
        break;
      }
    }
    if (iterIdx === -1) return null;
    // Find the parent sequence above it.
    const parent = state.cursor[iterIdx - 1];
    if (!parent || parent.kind !== 'sequence') return null;
    const nextChildIdx = parent.index + 1;
    if (nextChildIdx >= parent.node.children.length) return null;
    const nextChild = parent.node.children[nextChildIdx];
    return eventMatchesNode(nextChild, event) ? { kind: 'routed' } : null;
  }

  // ── The fireAtom algorithm ────────────────────────────────────────

  function fireAtom(event: AtomEvent): FireResult {
    if (state.phase !== 'awaiting') {
      return { kind: 'bad_event', reason: `execution is ${state.phase}` };
    }

    const t = event.t ?? now();
    emit({ t, kind: 'atom_received', atom: event });

    return processEvent(event, t, false);
  }

  /**
   * Process an event against the current cursor. The `isRouted` flag
   * marks the second invocation of a terminator-routing pair, so the
   * `atom_match` entry's `routedToBoth` field is set on both halves.
   */
  function processEvent(event: AtomEvent, t: number, isRouted: boolean): FireResult {
    // 1. Maybe transition iteration phase
    maybeTransitionToTerminator(event, t);

    // 2. Resolve choice at top
    resolveChoiceAtTop(event, t);

    // 3. Match the top atom
    const top = state.cursor[state.cursor.length - 1];
    if (!top) {
      return abortWith(t, 'cursor_empty');
    }
    if (top.kind !== 'atom') {
      // We expected to be at an atom after maybe-transition + resolve-choice.
      // If we're not, no match is possible.
      emit({ t, kind: 'atom_no_match', atom: event, expected: cursorPath(state.cursor) });
      return { kind: 'no_match', reason: `cursor is at ${top.kind}, not an atom` };
    }
    if (!atomMatches(top.node, event)) {
      emit({ t, kind: 'atom_no_match', atom: event, expected: cursorPath(state.cursor) });
      return { kind: 'no_match', reason: 'atom does not match top' };
    }

    // 4. Detect terminator routing BEFORE advancing.
    const routing = isRouted ? null : detectTerminatorRouting(event);

    // 5. Log the match.
    emit({
      t, kind: 'atom_match',
      path: cursorPath(state.cursor),
      ...(routing || isRouted ? { routedToBoth: true } : {}),
    });

    // 6. If this is the FIRST half of a terminator-routing pair, the
    //    match is structural — its job is to end the iteration. Write-
    //    rule application waits for the second match (the parent's
    //    next child), which is what actually triggers commit/dismiss.
    if (routing) {
      const fromPath = cursorPath(state.cursor);
      state.cursor.pop();
      const adv = advanceAfterAtomMatch(state.cursor);
      logAdvanceResult(adv, fromPath, t);
      bumpVersion();
      return processEvent(event, t, true);
    }

    // 7. Apply write_rule for the atom's role. Writes always happen here.
    //    Lifecycle actions are handled in two phases: `discard` and
    //    `validation_error` fire immediately; `commit` is deferred until
    //    after the cursor advances so it only triggers at the FINAL atom
    //    of the pattern. This lets a role like 'confirmation' appear at
    //    multiple structural positions (e.g. physical.joystick.keypad:
    //    "commit mode", "commit digit", "final commit") with only the
    //    terminal one actually committing the execution.
    const result = applyRuleForRole(
      state.accumulator,
      pattern.accumulator?.write_rules,
      event,
    );
    for (const w of result.writes) {
      emit({ t, kind: 'accumulator_write', field: w.field, op: w.op, value: w.value });
    }
    state.accumulator = result.next;
    bumpVersion();

    // 8. Immediate-action outcome — discard fires now (dismiss atoms are
    //    always terminal). commit is *deferred* until after advance so
    //    that a role appearing at multiple structural positions only
    //    fires at the terminal one.
    if (result.outcome.kind === 'discard') {
      return dismissWith(t);
    }

    // 9. Pop the matched atom and advance the cursor.
    const fromPath = cursorPath(state.cursor);
    state.cursor.pop();

    const adv = advanceAfterAtomMatch(state.cursor);
    logAdvanceResult(adv, fromPath, t);
    bumpVersion();

    // 10. Deferred commit. Only fires if the rule's intent was commit AND
    //     the cursor just emptied (this match was at the terminal position).
    //     Validation of `requiredReads` happens here against the current
    //     accumulator — missing fields cause a validation_error abort.
    if (result.outcome.kind === 'commit_intent' && state.cursor.length === 0) {
      const reads = result.outcome.requiredReads;
      const missing = reads.filter(f => isMissing(state.accumulator[f]));
      if (missing.length > 0) {
        emit({ t, kind: 'validation_error', missing });
        return abortWith(t, `validation_error: missing [${missing.join(', ')}]`);
      }
      const payload: Record<string, unknown> = {};
      for (const f of reads) payload[f] = state.accumulator[f];
      return commitWith(t, payload);
    }

    // 10. If the cursor emptied with no commit/discard, abort.
    if (state.cursor.length === 0 && state.phase === 'awaiting') {
      return abortWith(t, 'sequence_done_without_commit');
    }

    return { kind: 'match' };
  }

  function logAdvanceResult(adv: AdvanceResult, fromPath: string, t: number): void {
    switch (adv.kind) {
      case 'awaiting':
        emit({ t, kind: 'cursor_advance', from: fromPath, to: cursorPath(state.cursor) });
        break;
      case 'iteration_continued':
        emit({ t, kind: 'iteration_continue', completed: adv.completed });
        emit({ t, kind: 'cursor_advance', from: fromPath, to: cursorPath(state.cursor) });
        break;
      case 'iteration_complete':
        emit({ t, kind: 'iteration_complete', iterations: adv.iterations });
        emit({ t, kind: 'cursor_advance', from: fromPath, to: cursorPath(state.cursor) });
        break;
      case 'sequence_done':
        // No new awaiting position — handled in caller.
        break;
    }
  }

  // ── Public API ───────────────────────────────────────────────────

  function reset(): void {
    const t = now();
    if (state.phase === 'awaiting') {
      dismissWith(t);
    }
    // PERSIST whatever's in the log (the dismiss we just emitted, plus any
    // earlier abort row from the same handler) before the synchronous
    // `log.length = 0` below wipes it. Without this hook, every
    // cancellation / validation-abort terminal row was silently lost and
    // the corresponding window rendered as 'expired' extending to session
    // end. Mirrors Sprint 0011's markIncomplete + flushNow + fullReset
    // pattern; PFDHost wires the hook via createExecution options.
    options.flushNow?.();
    // Begin a brand-new execution: a fresh id (unless the caller pinned one)
    // and a fresh log, so each transaction is a DISTINCT, self-contained
    // execution in pattern_log_entries. Reusing the id merged every
    // keypad/slider/voice response in a session into one execution header,
    // which made deriveExecutionHeader over-run windows and undercount
    // executions (2026-05-23). Clearing the log lets computeFlush's
    // log-shrink path re-key the new execution cleanly. Callers that want a
    // pre-reset marker (e.g. a modality_rejection) visible on the NEW
    // execution must emit it AFTER reset.
    if (!externalId) {
      executionId = generateExecutionId();
    }
    log.length = 0;
    state.phase = 'awaiting';
    state.cursor = descendToAwaitingAtom(pattern.composition);
    state.accumulator = {};
    state.startedAt = t;
    state.endedAt = undefined;
    bumpVersion();
    emit({ t, kind: 'execution_start', executionId, patternId: pattern.id });
    emit({ t, kind: 'cursor_advance', from: '<start>', to: cursorPath(state.cursor) });
  }

  function clearLog(): void {
    log.length = 0;
  }

  function on(kind: LifecycleKind, callback: (event: LifecycleEvent) => void): Unsubscribe {
    if (!subscribers.has(kind)) subscribers.set(kind, new Set());
    subscribers.get(kind)!.add(callback);
    return () => {
      subscribers.get(kind)?.delete(callback);
    };
  }

  function noteRejection(reason: string, details?: Record<string, unknown>): void {
    const t = now();
    emit({ t, kind: 'modality_rejection', reason, ...(details ? { details } : {}) });
  }

  function noteEvent(name: string, details?: Record<string, unknown>): void {
    const t = now();
    emit({ t, kind: 'modality_event', name, ...(details ? { details } : {}) });
  }

  return {
    get id() { return executionId; },
    pattern,
    get state() { return state; },
    get log() { return log; },
    fireAtom,
    reset,
    markIncomplete,
    clearLog,
    on,
    noteRejection,
    noteEvent,
  };
}

// ── Internal helpers (not closures) ─────────────────────────────────────────

function generateExecutionId(): string {
  // Cheap unique-enough id. Tests can override via options.executionId.
  return `exec-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Descend into a node, mirroring cursor.ts's pushAndDescend semantics but
 * exposed here for the iteration-phase-transition codepath in execution.
 */
function descendInto(stack: CursorFrame[], node: CompositionNode): void {
  switch (node.kind) {
    case 'atom':
      stack.push({ kind: 'atom', node });
      return;
    case 'sequence':
      stack.push({ kind: 'sequence', index: 0, node });
      if (node.children.length > 0) descendInto(stack, node.children[0]);
      return;
    case 'choice':
      stack.push({ kind: 'choice', node });
      return;
    case 'iteration':
      stack.push({ kind: 'iteration', completed: 0, phase: 'child', node });
      descendInto(stack, node.child);
      return;
    case 'parallel':
    case 'fusion':
      throw new UnsupportedOperatorError(node.kind);
  }
}

// ── Errors ──────────────────────────────────────────────────────────────────

export class UnsupportedPatternKindError extends Error {
  constructor(kind: string) {
    super(`Pattern kind '${kind}' is not supported by the interpreter. Only 'transactional' patterns are executed; 'continuous' patterns are simulator-driven (see ADR 0005).`);
    this.name = 'UnsupportedPatternKindError';
  }
}

// Re-export the cursor-side error so consumers don't import from cursor.ts directly.
export { UnsupportedOperatorError } from './cursor';

// Type-only re-export of WriteLogEntry for tests.
export type { WriteLogEntry };
