/**
 * Accumulator rule application. Pure functions — no state owned here;
 * `execution.ts` owns the current accumulator object and re-applies
 * these helpers per matched atom.
 *
 * See [docs/interpreter.md](../../../../docs/platform/reference/interpreter.md) §3.4.1.
 */

import type { AccumulatorWriteRule, Role } from '../types';
import type { AccumulatorState, AtomEvent } from './types';

export interface WriteLogEntry {
  field: string;
  op:    'set' | 'append';
  value: unknown;
}

/**
 * Outcome of applying a write_rule to an atom event.
 *
 *   continue       — accumulator was updated, no lifecycle action.
 *   commit_intent  — the rule's `action: 'commit'` matched. The execution
 *                    will actually commit IFF this match was at the
 *                    terminal atom position (the cursor empties after
 *                    advance). The same role appearing at multiple
 *                    structural positions (e.g. physical.joystick.keypad's
 *                    "commit mode" / "commit digit" / "final commit") only
 *                    commits at the terminal one. `requiredReads` is the
 *                    list of accumulator fields the interpreter must
 *                    check at commit time.
 *   discard        — `action: 'discard'` fires immediately. Dismiss atoms
 *                    are always at terminal positions in the current
 *                    catalog, so no deferral is needed.
 */
export type ApplyOutcome =
  | { kind: 'continue' }
  | { kind: 'commit_intent'; requiredReads: string[] }
  | { kind: 'discard' };

export interface ApplyRuleResult {
  next:    AccumulatorState;
  writes:  WriteLogEntry[];
  outcome: ApplyOutcome;
}

/**
 * Apply the first write_rule whose role matches `event.role`. If no rule
 * matches, return the accumulator unchanged with outcome 'continue' — the
 * interpreter still consumes the atom (matching is by tree position, not
 * by rule presence), but the accumulator isn't touched.
 *
 * Note: an atom whose role doesn't appear in write_rules is fine —
 * write_rules are *optional* per-role declarations. A matching atom
 * always advances the cursor; the rule just says what happens to state.
 */
export function applyRuleForRole(
  state:       AccumulatorState,
  writeRules:  readonly AccumulatorWriteRule[] | undefined,
  event:       AtomEvent,
): ApplyRuleResult {
  const rule = writeRules?.find(r => r.role === event.role);
  if (!rule) {
    return { next: state, writes: [], outcome: { kind: 'continue' } };
  }
  return applyRule(state, rule, event);
}

/** Apply a specific rule. Exposed for tests + advanced callers. */
export function applyRule(
  state: AccumulatorState,
  rule:  AccumulatorWriteRule,
  event: AtomEvent,
): ApplyRuleResult {
  const writes: WriteLogEntry[] = [];
  let next = state;

  // 1. Write to a field if the rule declares one.
  if (rule.writes !== undefined) {
    const APPEND = '.append';
    if (rule.writes.endsWith(APPEND)) {
      const field = rule.writes.slice(0, -APPEND.length);
      const current = Array.isArray(state[field]) ? (state[field] as unknown[]) : [];
      next = { ...state, [field]: [...current, event.value] };
      writes.push({ field, op: 'append', value: event.value });
    } else {
      const field = rule.writes;
      next = { ...state, [field]: event.value };
      writes.push({ field, op: 'set', value: event.value });
    }
  }

  // 2. Lifecycle action — commit_intent (deferred to terminal position)
  //    or discard (immediate).
  if (rule.action === 'commit') {
    return {
      next, writes,
      outcome: { kind: 'commit_intent', requiredReads: rule.reads ?? [] },
    };
  }

  if (rule.action === 'discard') {
    return { next, writes, outcome: { kind: 'discard' } };
  }

  return { next, writes, outcome: { kind: 'continue' } };
}

/**
 * "Missing" for the purposes of commit-time validation: undefined or null
 * only. Empty arrays count as present (a valid value); 0 counts as present.
 *
 * Exported so `execution.ts` can check the same way at commit time.
 */
export function isMissing(v: unknown): boolean {
  return v === undefined || v === null;
}

/** Test helper — get the role names that the rules write to. */
export function rolesWithWrites(rules: readonly AccumulatorWriteRule[]): Role[] {
  return rules.filter(r => r.writes !== undefined).map(r => r.role);
}
