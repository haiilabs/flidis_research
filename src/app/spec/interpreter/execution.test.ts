/**
 * Integration tests for `createExecution`. These exercise the public
 * contract end-to-end using the real catalog patterns from
 * `spec/patterns/`. Per-operator semantics are tested via the patterns
 * that use them (touch.keypad for sequence + iteration + choice;
 * voice.handsfree for sequence + choice; physical.joystick.keypad for
 * the longest sequence + nested-sequence-in-iteration).
 *
 * Scripted-play format: build an execution, fire a sequence of atom
 * events, assert on log + state + lifecycle subscriptions.
 */

import { describe, expect, it, vi } from 'vitest';

import { createExecution, UnsupportedPatternKindError } from './execution';
import { UnsupportedOperatorError } from './cursor';
import { JOYSTICK_KEYPAD_STRATEGY } from './keypadAtomStrategy';
import type { Execution, LogEntry, LifecycleEvent, AtomEvent } from './types';

import {
  TOUCH_KEYPAD,
  TOUCH_SLIDER_MULTI,
  VOICE_HANDSFREE,
  VOICE_PTT,
  PHYSICAL_JOYSTICK_KEYPAD,
  PHYSICAL_JOYSTICK_REGULATOR,
} from '../patterns';

// ── Helpers ─────────────────────────────────────────────────────────────────

/** Build an execution with a deterministic clock. */
function build(pattern: typeof TOUCH_KEYPAD, opts: { now?: () => number; id?: string } = {}): Execution {
  return createExecution(pattern, {
    now: opts.now ?? (() => 0),
    executionId: opts.id ?? 'exec-test',
  });
}

/** Filter log entries by kind for easier assertions. */
function entries<K extends LogEntry['kind']>(log: readonly LogEntry[], kind: K): Extract<LogEntry, { kind: K }>[] {
  return log.filter(e => e.kind === kind) as Extract<LogEntry, { kind: K }>[];
}

// ── Pattern-kind guard ──────────────────────────────────────────────────────

describe('createExecution — pattern kind guard', () => {
  it('throws on a continuous pattern', () => {
    expect(() => createExecution(PHYSICAL_JOYSTICK_REGULATOR))
      .toThrow(UnsupportedPatternKindError);
  });
});

// ── touch.keypad happy path ─────────────────────────────────────────────────

describe('touch.keypad — happy path', () => {
  it('commits ALT 12000 after 5 digit taps + confirm', () => {
    let t = 0;
    const exec = build(TOUCH_KEYPAD, { now: () => t, id: 'exec-keypad-1' });

    const commits: LifecycleEvent[] = [];
    exec.on('execution_commit', e => commits.push(e));

    t = 0.420;
    let result = exec.fireAtom({
      modality: 'touch', role: 'target_select', mechanism: 'tap', value: 'ALT',
    });
    expect(result.kind).toBe('match');

    for (const [time, digit] of [
      [0.733, 1], [0.951, 2], [1.180, 0], [1.420, 0], [1.690, 0],
    ] as const) {
      t = time;
      result = exec.fireAtom({
        modality: 'touch', role: 'value_entry', mechanism: 'tap', value: digit,
      });
      expect(result.kind, `digit ${digit} at t=${time}`).toBe('match');
    }

    t = 2.180;
    result = exec.fireAtom({
      modality: 'touch', role: 'confirmation', mechanism: 'tap',
    });

    expect(result.kind).toBe('committed');
    expect(exec.state.phase).toBe('committed');
    expect(commits).toHaveLength(1);
    if (commits[0].kind === 'execution_commit') {
      expect(commits[0].payload).toEqual({ target: 'ALT', digits: [1, 2, 0, 0, 0] });
    }
  });

  it('records the iteration\'s terminator routing in the log', () => {
    let t = 0;
    const exec = build(TOUCH_KEYPAD, { now: () => t });

    t = 0.1; exec.fireAtom({ modality: 'touch', role: 'target_select', mechanism: 'tap', value: 'ALT' });
    t = 0.2; exec.fireAtom({ modality: 'touch', role: 'value_entry', mechanism: 'tap', value: 7 });
    t = 0.3; exec.fireAtom({ modality: 'touch', role: 'confirmation', mechanism: 'tap' });

    const matches = entries(exec.log, 'atom_match');
    const routedMatches = matches.filter(m => m.routedToBoth);
    expect(routedMatches.length, 'expected two routedToBoth atom_match entries').toBe(2);
  });

  it('dismiss atom on the trailing choice fires execution_dismiss', () => {
    let t = 0;
    const exec = build(TOUCH_KEYPAD, { now: () => t });
    const dismissed: LifecycleEvent[] = [];
    exec.on('execution_dismiss', e => dismissed.push(e));

    t = 0.1; exec.fireAtom({ modality: 'touch', role: 'target_select', mechanism: 'tap', value: 'ALT' });
    t = 0.2; exec.fireAtom({ modality: 'touch', role: 'value_entry', mechanism: 'tap', value: 1 });
    t = 0.3; const result = exec.fireAtom({ modality: 'touch', role: 'dismiss', mechanism: 'tap' });

    expect(result.kind).toBe('dismissed');
    expect(exec.state.phase).toBe('dismissed');
    expect(dismissed).toHaveLength(1);
  });
});

// ── touch.keypad rejection paths ───────────────────────────────────────────

describe('touch.keypad — rejections', () => {
  it('rejects a dismiss tap before any digit (below_min)', () => {
    let t = 0;
    const exec = build(TOUCH_KEYPAD, { now: () => t });

    t = 0.1; exec.fireAtom({ modality: 'touch', role: 'target_select', mechanism: 'tap', value: 'ALT' });
    // Iteration min is 1 — try to terminate immediately.
    t = 0.2;
    const result = exec.fireAtom({ modality: 'touch', role: 'confirmation', mechanism: 'tap' });

    expect(result.kind).toBe('no_match');
    expect(entries(exec.log, 'iteration_below_min')).toHaveLength(1);
    expect(exec.state.phase).toBe('awaiting');
  });

  it('rejects a digit tap before target_select', () => {
    const exec = build(TOUCH_KEYPAD);

    const result = exec.fireAtom({
      modality: 'touch', role: 'value_entry', mechanism: 'tap', value: 5,
    });
    expect(result.kind).toBe('no_match');
    expect(entries(exec.log, 'atom_no_match')).toHaveLength(1);
  });

  it('rejects a tap with the wrong modality', () => {
    const exec = build(TOUCH_KEYPAD);

    const result = exec.fireAtom({
      modality: 'voice', role: 'target_select', mechanism: 'command-utterance', value: 'ALT',
    });
    expect(result.kind).toBe('no_match');
  });

  it('rejects atom events after commit', () => {
    let t = 0;
    const exec = build(TOUCH_KEYPAD, { now: () => t });

    t = 0.1; exec.fireAtom({ modality: 'touch', role: 'target_select', mechanism: 'tap', value: 'ALT' });
    t = 0.2; exec.fireAtom({ modality: 'touch', role: 'value_entry', mechanism: 'tap', value: 1 });
    t = 0.3; exec.fireAtom({ modality: 'touch', role: 'confirmation', mechanism: 'tap' });

    t = 0.4;
    const result = exec.fireAtom({ modality: 'touch', role: 'value_entry', mechanism: 'tap', value: 2 });
    expect(result.kind).toBe('bad_event');
  });
});

// ── Log structure ──────────────────────────────────────────────────────────

describe('execution log', () => {
  it('records execution_start as the first entry', () => {
    const exec = build(TOUCH_KEYPAD);
    expect(exec.log[0]?.kind).toBe('execution_start');
  });

  it('records atom_received before atom_match for each fireAtom', () => {
    const exec = build(TOUCH_KEYPAD);
    exec.fireAtom({ modality: 'touch', role: 'target_select', mechanism: 'tap', value: 'ALT' });

    const recv = exec.log.findIndex(e => e.kind === 'atom_received');
    const match = exec.log.findIndex(e => e.kind === 'atom_match');
    expect(recv).toBeGreaterThanOrEqual(0);
    expect(match).toBeGreaterThan(recv);
  });

  it('records cursor_advance entries on each transition', () => {
    let t = 0;
    const exec = build(TOUCH_KEYPAD, { now: () => t });
    t = 0.1; exec.fireAtom({ modality: 'touch', role: 'target_select', mechanism: 'tap', value: 'ALT' });
    t = 0.2; exec.fireAtom({ modality: 'touch', role: 'value_entry', mechanism: 'tap', value: 1 });

    const advances = entries(exec.log, 'cursor_advance');
    expect(advances.length).toBeGreaterThanOrEqual(2);
  });

  it('preserves t (sim-time) on every entry', () => {
    let t = 0;
    const exec = build(TOUCH_KEYPAD, { now: () => t });
    t = 1.5;
    exec.fireAtom({ modality: 'touch', role: 'target_select', mechanism: 'tap', value: 'ALT' });

    const received = entries(exec.log, 'atom_received');
    expect(received[0].t).toBe(1.5);
  });
});

// ── voice.handsfree happy path ─────────────────────────────────────────────

describe('voice.handsfree — happy path', () => {
  it('commits an altitude value after wake-word + utterance + confirm-utterance', () => {
    let t = 0;
    const exec = build(VOICE_HANDSFREE, { now: () => t });
    const commits: LifecycleEvent[] = [];
    exec.on('execution_commit', e => commits.push(e));

    t = 1.0;
    exec.fireAtom({ modality: 'voice', role: 'mode_activation', mechanism: 'wake-word' });

    t = 3.5;
    exec.fireAtom({
      modality: 'voice', role: 'value_entry', mechanism: 'command-utterance',
      value: 10000, meta: { target: 'ALT', raw: 'set altitude to ten thousand' },
    });

    t = 6.0;
    const result = exec.fireAtom({
      modality: 'voice', role: 'confirmation', mechanism: 'confirm-utterance',
    });

    expect(result.kind).toBe('committed');
    expect(commits).toHaveLength(1);
    if (commits[0].kind === 'execution_commit') {
      // voice.handsfree's accumulator commits { target, value } per write_rules.
      // 'value' is set by command-utterance; target is also set if the spec wires it
      // (in our current spec, only 'value' is written; 'target' is implicit/meta).
      expect(commits[0].payload).toMatchObject({ value: 10000 });
    }
  });

});

// ── voice.ptt happy path ───────────────────────────────────────────────────

describe('voice.ptt — happy path', () => {
  it('commits after target tap + mic tap + voice digits + confirm tap', () => {
    let t = 0;
    const exec = build(VOICE_PTT, { now: () => t });

    t = 0.2;
    exec.fireAtom({ modality: 'touch', role: 'target_select', mechanism: 'tap', value: 'IAS' });

    t = 0.5;
    exec.fireAtom({ modality: 'touch', role: 'mode_activation', mechanism: 'tap' });

    t = 2.0;
    exec.fireAtom({
      modality: 'voice', role: 'value_entry', mechanism: 'digit-utterance', value: 250,
    });

    t = 3.5;
    const result = exec.fireAtom({
      modality: 'touch', role: 'confirmation', mechanism: 'tap',
    });

    expect(result.kind).toBe('committed');
    if (result.kind === 'committed') {
      expect(result.payload).toMatchObject({ target: 'IAS', value: 250 });
    }
  });
});

// ── physical.joystick.keypad — interpreter-only test ───────────────────────

describe('physical.joystick.keypad — interpreter-only (no UI)', () => {
  // NOTE (mrt-predictor-revision, Task 4 amendment): the corrected grammar
  // makes the iteration child START with a `navigation`/`hat-direction` atom,
  // but the iteration TERMINATOR is a button (choice[confirmation, dismiss]).
  // Distinct signatures mean the button terminator fires cleanly and the
  // transaction COMMITS — mirroring the proven touch.keypad structure. The
  // confirm-zone hat move is UI-only (DOM focus); it emits no atom, so it
  // cannot re-enter the digit loop. These interpreter-only tests assert both
  // the structural matching/accumulator writes and the full happy-path commit.

  it('matches mode_activation → nav → target_select → iterated nav/value_entry pairs', () => {
    let t = 0;
    const exec = build(PHYSICAL_JOYSTICK_KEYPAD, { now: () => t });

    // Corrected grammar: button-1 opens the mode selector, hat navigates to
    // ALT, button-1 selects the target (writes accumulator.target).
    t = 0.220; expect(exec.fireAtom({ modality: 'physical', role: 'mode_activation', mechanism: 'button-press' }).kind).toBe('match');
    t = 0.480; expect(exec.fireAtom({ modality: 'physical', role: 'navigation', mechanism: 'hat-direction', value: 'ALT' }).kind).toBe('match');
    t = 0.700; expect(exec.fireAtom({ modality: 'physical', role: 'target_select', mechanism: 'button-press', value: 'ALT' }).kind).toBe('match');

    // iteration: hat navigates to the digit zone, button-1 enters the digit
    // (writes accumulator.digits via the value_entry append rule).
    let stamp = 1.0;
    for (const digit of [1, 2, 0, 0, 0]) {
      t = stamp; expect(exec.fireAtom({ modality: 'physical', role: 'navigation', mechanism: 'hat-direction', value: digit }).kind).toBe('match');
      stamp += 0.2;
      t = stamp; expect(exec.fireAtom({ modality: 'physical', role: 'value_entry', mechanism: 'button-press', value: digit }).kind).toBe('match');
      stamp += 0.2;
    }

    // target_select wrote the real `target` field; value_entry appended digits.
    expect(exec.state.accumulator).toEqual({ target: 'ALT', digits: [1, 2, 0, 0, 0] });
  });

  it('commits ALT 12000 by driving the JOYSTICK strategy events through the interpreter', () => {
    let t = 0;
    const exec = build(PHYSICAL_JOYSTICK_KEYPAD, { now: () => t, id: 'exec-joystick-1' });

    const commits: LifecycleEvent[] = [];
    exec.on('execution_commit', e => commits.push(e));

    // Drive the real strategy: flatten each AtomEvent[] and fire each event,
    // exactly as KeypadControls does at runtime. modeSelect → digits → confirm.
    const fire = (events: AtomEvent[], time: number): void => {
      for (const ev of events) { t = time; exec.fireAtom(ev); }
    };

    fire(JOYSTICK_KEYPAD_STRATEGY.modeSelect('ALT'), 0.5);
    let stamp = 1.0;
    for (const digit of [1, 2, 0, 0, 0]) {
      fire(JOYSTICK_KEYPAD_STRATEGY.valueEntry(digit), stamp);
      stamp += 0.2;
    }

    // confirmation() now emits a single confirmation BUTTON; it fires the
    // iteration terminator (and, via terminator-routing, the trailing choice)
    // → execution_commit. No nav prelude, so the digit loop is not re-entered.
    t = stamp;
    const result = exec.fireAtom(JOYSTICK_KEYPAD_STRATEGY.confirmation()[0]);

    expect(result.kind).toBe('committed');
    expect(exec.state.phase).toBe('committed');
    expect(commits).toHaveLength(1);
    if (commits[0].kind === 'execution_commit') {
      expect(commits[0].payload).toEqual({ target: 'ALT', digits: [1, 2, 0, 0, 0] });
    }
  });
});

// ── Reset ──────────────────────────────────────────────────────────────────

describe('reset', () => {
  it('dismisses an in-progress execution and restarts cleanly', () => {
    let t = 0;
    const exec = build(TOUCH_KEYPAD, { now: () => t });
    const dismissed: LifecycleEvent[] = [];
    exec.on('execution_dismiss', e => dismissed.push(e));

    t = 0.1; exec.fireAtom({ modality: 'touch', role: 'target_select', mechanism: 'tap', value: 'ALT' });
    t = 0.2; exec.fireAtom({ modality: 'touch', role: 'value_entry', mechanism: 'tap', value: 1 });

    t = 0.3;
    exec.reset();

    expect(dismissed).toHaveLength(1);
    expect(exec.state.phase).toBe('awaiting');
    expect(exec.state.accumulator).toEqual({});

    // After reset, a fresh ALT tap should match again.
    t = 0.4;
    const result = exec.fireAtom({ modality: 'touch', role: 'target_select', mechanism: 'tap', value: 'ALT' });
    expect(result.kind).toBe('match');
  });

  it('measures durationMs from the start of the CURRENT execution, not the first (B1)', () => {
    // Regression: startedAt was captured once at creation, so every
    // execution after a reset logged its duration from the very first one
    // (a 0.5 s entry after a reset at t=100 logged 100 500 ms).
    let t = 0;
    const exec = build(TOUCH_KEYPAD, { now: () => t });
    const dismissed: LifecycleEvent[] = [];
    exec.on('execution_dismiss', e => dismissed.push(e));

    t = 100; exec.reset();
    t = 100.2; exec.fireAtom({ modality: 'touch', role: 'target_select', mechanism: 'tap', value: 'ALT' });
    t = 100.5; exec.reset();

    const rows = entries(exec.log, 'execution_dismiss');
    expect(rows).toHaveLength(0); // log was cleared by the second reset
    expect(dismissed).toHaveLength(2);
    expect(dismissed[1]).toMatchObject({ startedAt: 100, endedAt: 100.5 });
  });

  it('logs the per-execution duration on the terminal row (B1)', () => {
    let t = 0;
    const flushed: number[] = [];
    const exec = createExecution(TOUCH_KEYPAD, {
      now: () => t,
      flushNow: () => {
        for (const e of exec.log) if (e.kind === 'execution_dismiss') flushed.push(e.durationMs);
      },
    });
    t = 100; exec.reset();     // dismisses execution 1 (0 → 100 s)
    t = 100.5; exec.reset();   // dismisses execution 2 (100 → 100.5 s)
    expect(flushed).toEqual([100_000, 500]);
  });

  it('clearLog wipes the buffer', () => {
    const exec = build(TOUCH_KEYPAD);
    exec.fireAtom({ modality: 'touch', role: 'target_select', mechanism: 'tap', value: 'ALT' });
    expect(exec.log.length).toBeGreaterThan(0);
    exec.clearLog();
    expect(exec.log.length).toBe(0);
  });

  it('mints a fresh executionId and clears the log on reset (auto-id executions)', () => {
    // No pinned executionId → each transaction must be a distinct execution
    // so pattern_log_entries does not merge separate responses under one id.
    const exec = createExecution(TOUCH_KEYPAD, { now: () => 0 });
    const firstId = exec.id;
    exec.fireAtom({ modality: 'touch', role: 'target_select', mechanism: 'tap', value: 'ALT' });
    expect(exec.log.length).toBeGreaterThan(1);

    exec.reset();

    expect(exec.id).not.toBe(firstId);
    // Log is fresh: only the new execution_start + its cursor_advance.
    expect(exec.log.every(e => e.kind !== 'execution_commit')).toBe(true);
    const starts = entries(exec.log, 'execution_start');
    expect(starts).toHaveLength(1);
  });

  it('keeps a pinned executionId stable across reset (test/fixed-id executions)', () => {
    const exec = createExecution(TOUCH_KEYPAD, { now: () => 0, executionId: 'fixed-1' });
    exec.fireAtom({ modality: 'touch', role: 'target_select', mechanism: 'tap', value: 'ALT' });
    exec.reset();
    expect(exec.id).toBe('fixed-1');
  });

  it('invokes options.flushNow AFTER the dismiss row is emitted and BEFORE the log is cleared', () => {
    // Regression: cancellations used to vanish because reset() wiped the
    // log synchronously between dismissWith and the next React render —
    // PFDHost's flush effect never saw the dismiss row. The flushNow hook
    // is the explicit handover point: while it runs, the dismiss row is
    // still in the log under the OLD executionId, ready to be persisted.
    let t = 0;
    const flushCalls: Array<{ logLength: number; lastKind: string | undefined; executionId: string }> = [];
    const exec = createExecution(TOUCH_KEYPAD, {
      now:        () => t,
      executionId: 'before-reset',
      flushNow:   () => {
        flushCalls.push({
          logLength:   exec.log.length,
          lastKind:    exec.log[exec.log.length - 1]?.kind,
          executionId: exec.id,
        });
      },
    });
    t = 0.1; exec.fireAtom({ modality: 'touch', role: 'target_select', mechanism: 'tap', value: 'ALT' });
    t = 0.2; exec.fireAtom({ modality: 'touch', role: 'value_entry', mechanism: 'tap', value: 1 });

    t = 0.3;
    exec.reset();

    expect(flushCalls).toHaveLength(1);
    // At flush time the dismiss row is the most recent log entry, the log
    // still belongs to the old executionId, and nothing has been cleared yet.
    expect(flushCalls[0].lastKind).toBe('execution_dismiss');
    expect(flushCalls[0].executionId).toBe('before-reset');
    expect(flushCalls[0].logLength).toBeGreaterThan(0);
  });

  it('still invokes flushNow when reset is called on a non-awaiting execution (persists pending terminal rows)', () => {
    // When fireAtom triggered a validation_error abort, the abort row
    // lives in the log until the next render. If the modality then
    // calls reset() (typical "abort → start fresh" flow), reset() sees
    // phase !== 'awaiting' so skips dismissWith — but it MUST still
    // call flushNow, otherwise log.length = 0 wipes the abort row
    // synchronously. Same applies after markIncomplete or any other
    // terminal-emitting path.
    const flushCalls: Array<{ lastKind: string | undefined }> = [];
    let t = 0;
    const exec = createExecution(TOUCH_KEYPAD, {
      now:        () => t,
      executionId: 'terminal-pending',
      flushNow:   () => { flushCalls.push({ lastKind: exec.log[exec.log.length - 1]?.kind }); },
    });
    t = 0.1; exec.fireAtom({ modality: 'touch', role: 'target_select', mechanism: 'tap', value: 'ALT' });
    // markIncomplete puts the execution into a non-awaiting state with
    // a terminal row sitting in the log — the same shape as a pending
    // validation_error abort.
    t = 0.2; exec.markIncomplete(0.2);
    expect(exec.state.phase).toBe('incomplete');

    t = 0.3;
    exec.reset();

    expect(flushCalls).toHaveLength(1);
    // The terminal row (execution_incomplete here) is still the most
    // recent entry at flush time — log.length = 0 hasn't run yet.
    expect(flushCalls[0].lastKind).toBe('execution_incomplete');
  });
});

// ── Lifecycle subscriptions ────────────────────────────────────────────────

describe('lifecycle subscriptions', () => {
  it('fires execution_start immediately on creation', () => {
    const seen: LifecycleEvent[] = [];
    // execution_start fires synchronously inside createExecution — subscribe
    // BEFORE creation won't work (no execution yet); we just verify it landed
    // in the log.
    const exec = build(TOUCH_KEYPAD);
    expect(entries(exec.log, 'execution_start')).toHaveLength(1);
    void seen;
  });

  it('unsubscribe stops further callbacks', () => {
    const exec = build(TOUCH_KEYPAD);
    const cb = vi.fn();
    const unsub = exec.on('execution_commit', cb);
    unsub();
    exec.fireAtom({ modality: 'touch', role: 'target_select', mechanism: 'tap', value: 'ALT' });
    exec.fireAtom({ modality: 'touch', role: 'value_entry', mechanism: 'tap', value: 1 });
    exec.fireAtom({ modality: 'touch', role: 'confirmation', mechanism: 'tap' });
    expect(cb).not.toHaveBeenCalled();
  });
});

// ── touch.slider.multi — implicit-by-effect ────────────────────────────────

describe('touch.slider.multi — release-to-commit', () => {
  it('commits when the drag value_entry is followed by a tap confirmation', () => {
    let t = 0;
    const exec = build(TOUCH_SLIDER_MULTI, { now: () => t });

    t = 0.5;
    exec.fireAtom({
      modality: 'touch', role: 'value_entry', mechanism: 'drag', value: 250,
    });

    t = 0.6;
    const result = exec.fireAtom({
      modality: 'touch', role: 'confirmation', mechanism: 'tap',
    });

    expect(result.kind).toBe('committed');
    if (result.kind === 'committed') {
      expect(result.payload).toMatchObject({ value: 250 });
    }
  });
});

// ── Modality-side log emissions ────────────────────────────────────────────

describe('modality-side log emissions', () => {
  it('noteRejection emits a modality_rejection log entry without changing state', () => {
    let t = 0;
    const exec = build(TOUCH_KEYPAD, { now: () => t });
    exec.fireAtom({ modality: 'touch', role: 'target_select', mechanism: 'tap', value: 'ALT' });

    t = 0.5;
    exec.noteRejection('validation_error', { rule: 'out_of_range', value: 99999, bounds: [0, 40000] });

    // State must NOT have transitioned — noteRejection is pure log emission.
    expect(exec.state.phase).toBe('awaiting');

    const rejections = entries(exec.log, 'modality_rejection');
    expect(rejections).toHaveLength(1);
    expect(rejections[0]).toMatchObject({
      reason:  'validation_error',
      details: { rule: 'out_of_range', value: 99999, bounds: [0, 40000] },
    });
  });

  it('noteEvent emits a modality_event log entry without changing state', () => {
    const exec = build(TOUCH_KEYPAD);

    // Example use case: the touch.keypad's VS sign-toggle button is a
    // UI affordance that doesn't have an atom in the pattern. If a
    // modality wants to record participant interaction with such an
    // affordance for post-hoc analysis, noteEvent is the API.
    exec.noteEvent('vs_sign_toggled', { sign: 'negative', mode: 'VS' });

    expect(exec.state.phase).toBe('awaiting');

    const events = entries(exec.log, 'modality_event');
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      name:    'vs_sign_toggled',
      details: { sign: 'negative', mode: 'VS' },
    });
  });

});

// ── markIncomplete ─────────────────────────────────────────────────────────

describe('markIncomplete', () => {
  it('closes an awaiting execution as incomplete with a duration and lifecycle event', () => {
    let clock = 100;
    const events: string[] = [];
    const exec = createExecution(TOUCH_KEYPAD, { now: () => clock, executionId: 'e1' });
    exec.on('execution_incomplete', () => events.push('incomplete'));

    exec.fireAtom({ modality: 'touch', role: 'target_select', mechanism: 'tap', t: 100 });
    clock = 105;
    exec.markIncomplete(105);

    expect(exec.state.phase).toBe('incomplete');
    expect(events).toEqual(['incomplete']);
    const terminal = exec.log.find(e => e.kind === 'execution_incomplete');
    expect(terminal).toMatchObject({ kind: 'execution_incomplete', executionId: 'e1', durationMs: 5000 });
  });

  it('is a no-op once the execution has already terminated', () => {
    let clock = 0;
    const exec = createExecution(TOUCH_KEYPAD, { now: () => clock, executionId: 'e2' });
    // Drive to a dismissed terminal state: target → digit → dismiss tap
    // (the trailing-choice's dismiss atom matches via terminator routing).
    exec.fireAtom({ modality: 'touch', role: 'target_select', mechanism: 'tap', value: 'ALT', t: 0 });
    exec.fireAtom({ modality: 'touch', role: 'value_entry',   mechanism: 'tap', value: 1, t: 0 });
    exec.fireAtom({ modality: 'touch', role: 'dismiss',       mechanism: 'tap', t: 0 });
    expect(exec.state.phase).toBe('dismissed');
    clock = 10;
    exec.markIncomplete(10);
    expect(exec.state.phase).toBe('dismissed');
    expect(exec.log.some(e => e.kind === 'execution_incomplete')).toBe(false);
  });
});
