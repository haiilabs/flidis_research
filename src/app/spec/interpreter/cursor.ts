/**
 * Cursor manipulation for the interpreter. The cursor is a stack of
 * frames representing the path from the root composition down to the
 * currently-awaiting node. See
 * [docs/interpreter.md](../../../../docs/platform/reference/interpreter.md) §4.2 for the
 * stack representation and §3.2 for per-operator advancement semantics.
 *
 * All functions are pure — they take a stack and return a new stack
 * (or mutate it explicitly via the return). The Execution wraps these
 * with state-version bumps and log entries.
 */

import type {
  AtomNode,
  ChoiceNode,
  CompositionNode,
  IterationNode,
  SequenceNode,
} from '../types';
import type { AtomEvent, CursorFrame } from './types';

// ── Path strings (used in log entries) ──────────────────────────────────────

/**
 * Build the composition-relative path string for a given cursor stack.
 * The result mirrors the validator's `composition/children[N]/...` form
 * so downstream tooling can cross-reference.
 *
 * Examples:
 *   []                                                       → '<empty>'
 *   [seq{idx:0}]                                             → 'composition/children[0]'
 *   [seq{idx:1}, iter{phase:child,completed:2}]              → 'composition/children[1]/child'
 *   [seq{idx:1}, iter{phase:terminator}]                     → 'composition/children[1]/terminator'
 *   [seq{idx:1}, iter{phase:child}, atomLeaf]                → 'composition/children[1]/child'
 *
 * Path identifies the awaiting node's *parent* tree location — the atom
 * leaf doesn't add its own segment because its position is implied by
 * the parent frame.
 */
export function cursorPath(stack: readonly CursorFrame[]): string {
  if (stack.length === 0) return '<empty>';

  const segs: string[] = ['composition'];
  for (let i = 0; i < stack.length; i++) {
    const frame = stack[i];
    const next  = stack[i + 1];

    switch (frame.kind) {
      case 'sequence':
        // The next frame is positioned at children[index]. If this frame
        // is the top, the awaiting position is the next-to-fire child.
        segs.push(`children[${frame.index}]`);
        break;
      case 'choice':
        // Choice's child index is determined by what matches. If the next
        // frame is present, it includes the matched index — but we don't
        // track that until match. For now, choice doesn't add a segment;
        // the next frame's atom (if any) is itself the awaiting target.
        if (next === undefined) {
          // Awaiting any of the choice's children — no specific index yet.
        } else {
          // We've committed to a particular child. Find which.
          const childIdx = frame.node.children.indexOf(asChildNode(next));
          if (childIdx >= 0) segs.push(`children[${childIdx}]`);
        }
        break;
      case 'iteration':
        segs.push(frame.phase === 'child' ? 'child' : 'terminator');
        break;
      case 'atom':
        // Leaf — its position is encoded by the parent frame.
        break;
    }
  }
  return segs.join('/');
}

/** Helper for cursorPath: extract the underlying CompositionNode of a frame. */
function asChildNode(frame: CursorFrame): CompositionNode {
  switch (frame.kind) {
    case 'sequence':  return frame.node;
    case 'choice':    return frame.node;
    case 'iteration': return frame.node;
    case 'atom':      return frame.node;
  }
}

// ── Initial descent ─────────────────────────────────────────────────────────

/**
 * Build the initial cursor stack for a pattern. Walks down from the root
 * composition, pushing one frame per operator, until the top of the stack
 * is the first atom leaf awaiting input.
 *
 * For continuous patterns (single atom) the stack has one frame.
 * For transactional patterns with a sequence root, the descent walks to
 * children[0] then keeps going if that's another operator.
 *
 * Throws on `parallel` / `fusion` (deferred per ADR 0005).
 */
export function descendToAwaitingAtom(root: CompositionNode): CursorFrame[] {
  const stack: CursorFrame[] = [];
  pushAndDescend(stack, root);
  return stack;
}

function pushAndDescend(stack: CursorFrame[], node: CompositionNode): void {
  switch (node.kind) {
    case 'atom':
      stack.push({ kind: 'atom', node });
      return;

    case 'sequence':
      stack.push({ kind: 'sequence', index: 0, node });
      if (node.children.length === 0) return;        // validator should reject this
      pushAndDescend(stack, node.children[0]);
      return;

    case 'choice':
      stack.push({ kind: 'choice', node });
      // Don't descend into a specific child — wait for an event to pick.
      return;

    case 'iteration':
      stack.push({ kind: 'iteration', completed: 0, phase: 'child', node });
      pushAndDescend(stack, node.child);
      return;

    case 'parallel':
    case 'fusion':
      throw new UnsupportedOperatorError(node.kind);
  }
}

export class UnsupportedOperatorError extends Error {
  constructor(operator: 'parallel' | 'fusion') {
    super(`Operator '${operator}' is not implemented in Sprint 002. See ADR 0005.`);
    this.name = 'UnsupportedOperatorError';
  }
}

// ── Atom matching ───────────────────────────────────────────────────────────

/**
 * Does an atom event match an atom node? Matching is by (modality, role,
 * mechanism) only. Other atom slots inform the modality but don't gate
 * matching.
 */
export function atomMatches(node: AtomNode, event: AtomEvent): boolean {
  return node.atom.modality  === event.modality
      && node.atom.role      === event.role
      && node.atom.mechanism === event.mechanism;
}

/**
 * Does a choice node have a child atom that would match this event?
 * Returns the matched child index or -1.
 */
export function findChoiceMatch(choice: ChoiceNode, event: AtomEvent): number {
  for (let i = 0; i < choice.children.length; i++) {
    const c = choice.children[i];
    if (c.kind === 'atom' && atomMatches(c, event)) return i;
  }
  return -1;
}

// ── Advancement (after a matched atom) ──────────────────────────────────────

/**
 * Outcome of advancing the cursor after the top atom matched.
 *
 *   awaiting        — cursor still has frames; the new top is the next atom-leaf
 *   sequence_done   — the root sequence ran out of children with no commit/discard
 *                     (validator should reject this shape, but the interpreter
 *                     handles it defensively — log it as an abort reason)
 *   need_terminator — iteration is at >=min and the matched event was an
 *                     iteration child; loop continues
 *   need_iter_child — iteration is at <min and the matched event must have been
 *                     a child (terminator rejected at this stage)
 *
 * Most callers only care that the cursor mutated; the kind helps the
 * Execution log the right entry.
 */
export type AdvanceResult =
  | { kind: 'awaiting' }
  | { kind: 'sequence_done' }
  | { kind: 'iteration_continued'; completed: number }
  | { kind: 'iteration_complete'; iterations: number };

/**
 * Advance the cursor stack after an atom-leaf at the top matched. The
 * caller has already popped the atom frame. This function pops/pushes
 * parent frames as the operators dictate and re-descends to the next
 * awaiting atom.
 *
 * Returns an AdvanceResult describing the structural transition (for
 * logging).
 */
export function advanceAfterAtomMatch(stack: CursorFrame[]): AdvanceResult {
  // The atom leaf is already popped by the caller.
  // Walk back up, advancing each parent frame.

  while (stack.length > 0) {
    const top = stack[stack.length - 1];

    if (top.kind === 'sequence') {
      top.index += 1;
      if (top.index >= top.node.children.length) {
        // Sequence is done — pop it and continue walking up.
        stack.pop();
        continue;
      }
      // More children remain — descend into the next one.
      pushAndDescend(stack, top.node.children[top.index]);
      return { kind: 'awaiting' };
    }

    if (top.kind === 'choice') {
      // Choice resolved — pop it.
      stack.pop();
      continue;
    }

    if (top.kind === 'iteration') {
      // Was the just-matched atom inside the child or the terminator?
      // If we're in 'child' phase, it was a child match → loop or transition.
      // If in 'terminator' phase, it was the terminator → iteration is over.
      if (top.phase === 'terminator') {
        const iterations = top.completed;
        stack.pop();
        // The terminator firing means iteration ended; emit the structural
        // event and keep walking up.
        // Note: the matched terminator atom was already consumed by the
        // caller. Any parent-sequence routing is handled by the Execution
        // *before* this advancement (see executeWithTerminatorRouting).
        // Continue walking up the parent.
        return continueAfterIteration(stack, { kind: 'iteration_complete', iterations });
      }

      // phase === 'child': increment completed, check bounds, continue.
      top.completed += 1;
      const max = top.node.bounds.max;
      const reachedMax = typeof max === 'number' && top.completed >= max;

      if (reachedMax) {
        // Hard cap — iteration ends.
        const iterations = top.completed;
        stack.pop();
        return continueAfterIteration(stack, { kind: 'iteration_complete', iterations });
      }

      // Continue iterating — descend back into the child.
      pushAndDescend(stack, top.node.child);
      return { kind: 'iteration_continued', completed: top.completed };
    }

    // top.kind === 'atom' — shouldn't happen mid-walk since caller popped.
    // Defensive: pop it.
    stack.pop();
  }

  // Stack emptied without finding a new atom — sequence finished without commit.
  return { kind: 'sequence_done' };
}

/**
 * Helper: after an iteration finishes, the parent (typically a sequence)
 * needs to advance. We continue the walk and propagate the iteration's
 * structural result if no further awaiting frame is added.
 */
function continueAfterIteration(
  stack: CursorFrame[],
  iterResult: { kind: 'iteration_complete'; iterations: number },
): AdvanceResult {
  // Walk parents the same way as the main loop.
  while (stack.length > 0) {
    const top = stack[stack.length - 1];

    if (top.kind === 'sequence') {
      top.index += 1;
      if (top.index >= top.node.children.length) {
        stack.pop();
        continue;
      }
      pushAndDescend(stack, top.node.children[top.index]);
      // We still emit iter_complete for the log; the new awaiting state
      // is conveyed by the cursor; main loop returns awaiting.
      return iterResult;
    }

    if (top.kind === 'choice') {
      stack.pop();
      continue;
    }

    if (top.kind === 'iteration') {
      // Nested iteration — shouldn't happen in the current catalog but
      // handle it: an iteration completing inside a parent iteration's
      // child counts as one parent-iteration child completion.
      top.completed += 1;
      const max = top.node.bounds.max;
      if (typeof max === 'number' && top.completed >= max) {
        stack.pop();
        return iterResult;
      }
      pushAndDescend(stack, top.node.child);
      return iterResult;
    }

    stack.pop();
  }
  // Stack emptied — sequence done, but iteration_complete is the more
  // informative structural label.
  return iterResult;
}

// ── Iteration policy helpers ────────────────────────────────────────────────

/**
 * For an iteration frame currently in the 'child' phase, decide what
 * happens when the next event arrives. Used by Execution before calling
 * advanceAfterAtomMatch.
 */
export type IterationDecision =
  | { kind: 'accept_child' }
  | { kind: 'accept_terminator' }
  | { kind: 'below_min'; completed: number; min: number }
  | { kind: 'reject' };

export function decideIterationStep(
  frame: Extract<CursorFrame, { kind: 'iteration' }>,
  event: AtomEvent,
): IterationDecision {
  const { node, completed } = frame;

  // Try terminator first if min has been satisfied.
  if (completed >= node.bounds.min && eventMatchesNode(node.terminator, event)) {
    return { kind: 'accept_terminator' };
  }

  // Otherwise try the child.
  if (eventMatchesNode(node.child, event)) {
    if (completed < node.bounds.min) {
      // Below min — children are accepted; if the event happened to also
      // match the terminator, we still take it as a child to satisfy min.
      return { kind: 'accept_child' };
    }
    return { kind: 'accept_child' };
  }

  // Below-min and event matches terminator only: reject (must keep going).
  if (completed < node.bounds.min && eventMatchesNode(node.terminator, event)) {
    return { kind: 'below_min', completed, min: node.bounds.min };
  }

  return { kind: 'reject' };
}

/**
 * Shallow match check: does this event match the *first* atom-leaf in
 * the given composition node? Used to decide iteration child vs terminator
 * routing. The interpreter doesn't descend into the subtree; it only
 * needs to know "would the first thing this subtree expects accept this
 * event?"
 */
export function eventMatchesNode(node: CompositionNode, event: AtomEvent): boolean {
  switch (node.kind) {
    case 'atom':
      return atomMatches(node, event);
    case 'sequence':
      if (node.children.length === 0) return false;
      return eventMatchesNode(node.children[0], event);
    case 'choice':
      return findChoiceMatch(node, event) >= 0;
    case 'iteration':
      return eventMatchesNode(node.child, event);
    case 'parallel':
    case 'fusion':
      return false; // not implemented; validator should reject
  }
}

// ── Terminator routing ─────────────────────────────────────────────────────

/**
 * After a terminator atom matches inside an iteration, check whether the
 * same event would also match the parent sequence's NEXT child. If so,
 * the interpreter routes the event to both (atom_match logged twice with
 * routedToBoth: true).
 *
 * Returns the parent-sequence child node that would match, or null if
 * no routing applies.
 */
export function findTerminatorRoutingTarget(
  stack: readonly CursorFrame[],
  event: AtomEvent,
): { path: string; node: CompositionNode } | null {
  // Look for an iteration frame (currently in terminator phase or about
  // to be) and a parent sequence above it.
  for (let i = stack.length - 1; i >= 0; i--) {
    const f = stack[i];
    if (f.kind !== 'iteration') continue;
    // Find the parent sequence frame above it.
    const parent = stack[i - 1];
    if (!parent || parent.kind !== 'sequence') return null;
    // The iteration is currently at parent.index. After iteration ends,
    // the sequence will advance to index+1.
    const nextChildIdx = parent.index + 1;
    if (nextChildIdx >= parent.node.children.length) return null;
    const nextChild = parent.node.children[nextChildIdx];
    if (eventMatchesNode(nextChild, event)) {
      return {
        path: `composition/children[${nextChildIdx}]`,
        node: nextChild,
      };
    }
    return null;
  }
  return null;
}
