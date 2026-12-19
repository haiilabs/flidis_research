/**
 * Pure-function tests for the interpreter-log flush diff. The PFDHost
 * useEffect just owns the cursor ref + dispatches the writes this
 * function produces; everything else lives here so we can pin the
 * tricky transitions (modality switch, executionId change, clearLog
 * defensive reset) without rendering React.
 */

import { describe, expect, it } from 'vitest';
import { computeFlush, EMPTY_FLUSH_CURSOR, type FlushCursor } from './persistLogSource';
import { createExecution } from '../../spec/interpreter/execution';
import { TOUCH_KEYPAD } from '../../spec/patterns';
import type { LogEntry } from '../../spec/interpreter/log';
import type { LogPanelSource } from './PFDHost';

// The contract types `log` as readonly so consumers can't mutate it.
// Tests need to push to simulate the interpreter appending entries
// after the source is registered; return the mutable view here so
// `.push` is allowed within these tests without casting per call.
function source(opts: {
  executionId: string;
  patternId:   string;
  entries:     LogEntry[];
}): LogPanelSource & { log: LogEntry[] } {
  return {
    executionId:    opts.executionId,
    patternId:      opts.patternId,
    log:            opts.entries,
    clearLog:       () => {},
    markIncomplete: () => {},
  };
}

function startEntry(t: number, executionId: string, patternId: string): LogEntry {
  return { t, kind: 'execution_start', executionId, patternId };
}

function commitEntry(t: number, executionId: string, durationMs = 100): LogEntry {
  return {
    t, kind: 'execution_commit', executionId,
    payload: {}, durationMs,
  };
}

describe('computeFlush', () => {
  it('writes nothing when no source is registered', () => {
    const result = computeFlush(EMPTY_FLUSH_CURSOR, 'sess-1', null);
    expect(result.writes).toEqual([]);
    expect(result.cursor.source).toBeNull();
  });

  it('writes nothing when there is no session id (modality is mounted but no scenario picked)', () => {
    const src = source({
      executionId: 'exec-1',
      patternId:   'touch.keypad',
      entries:     [startEntry(0, 'exec-1', 'touch.keypad')],
    });
    const result = computeFlush(EMPTY_FLUSH_CURSOR, null, src);
    expect(result.writes).toEqual([]);
  });

  it('flushes new entries on the same source incrementally', () => {
    const entries: LogEntry[] = [startEntry(0, 'exec-1', 'touch.keypad')];
    const src = source({ executionId: 'exec-1', patternId: 'touch.keypad', entries });

    const first = computeFlush(EMPTY_FLUSH_CURSOR, 'sess-1', src);
    expect(first.writes).toHaveLength(1);
    expect(first.writes[0]).toMatchObject({
      sessionId: 'sess-1', executionId: 'exec-1', patternId: 'touch.keypad',
    });
    expect(first.cursor.index).toBe(1);

    // Add another entry to the same source.
    entries.push(commitEntry(0.5, 'exec-1'));
    const second = computeFlush(first.cursor, 'sess-1', src);
    expect(second.writes).toHaveLength(1);
    expect(second.writes[0].entry.kind).toBe('execution_commit');
    expect(second.cursor.index).toBe(2);
  });

  it('does not re-flush earlier entries when the modality re-registers a NEW source object for the same execution', () => {
    // Production reality: the modality builds a fresh LogPanelSource wrapper on
    // every atom (its registerLogSource effect deps include interp.log.length),
    // wrapping the same stable interp.log array under the same executionId. The
    // diff must key off executionId and take the incremental path — NOT re-flush
    // from index 0 just because the wrapper object identity changed. (Regression
    // for the ~3.6x pattern_log_entries duplication.)
    const entries: LogEntry[] = [startEntry(0, 'exec-1', 'touch.keypad')];

    // Render 1: fresh wrapper, one entry.
    const r1 = computeFlush(
      EMPTY_FLUSH_CURSOR, 'sess-1',
      source({ executionId: 'exec-1', patternId: 'touch.keypad', entries }),
    );
    expect(r1.writes).toHaveLength(1);

    // Render 2: a new atom appended, and a BRAND-NEW wrapper object (distinct
    // identity, same executionId, same growing log array).
    entries.push(commitEntry(0.5, 'exec-1'));
    const r2 = computeFlush(
      r1.cursor, 'sess-1',
      source({ executionId: 'exec-1', patternId: 'touch.keypad', entries }),
    );
    expect(r2.writes).toHaveLength(1);                       // only the new entry
    expect(r2.writes[0].entry.kind).toBe('execution_commit');

    // Across both flushes, each entry is written exactly once.
    expect([...r1.writes, ...r2.writes]).toHaveLength(2);
  });

  it('resets cursor and flushes the whole new log when executionId changes', () => {
    const srcA = source({
      executionId: 'exec-A', patternId: 'touch.keypad',
      entries: [startEntry(0, 'exec-A', 'touch.keypad'), commitEntry(0.1, 'exec-A')],
    });
    const after = computeFlush(EMPTY_FLUSH_CURSOR, 'sess-1', srcA);
    expect(after.writes).toHaveLength(2);

    // New execution under the SAME source object (reset() inside the
    // existing modality fires execution_start with a fresh executionId in
    // the same log buffer).
    const srcB = source({
      executionId: 'exec-B', patternId: 'touch.keypad',
      entries: [startEntry(0, 'exec-B', 'touch.keypad')],
    });
    const next = computeFlush(after.cursor, 'sess-1', srcB);
    expect(next.writes).toHaveLength(1);
    expect(next.writes[0].executionId).toBe('exec-B');
    expect(next.cursor.index).toBe(1);
  });

  it('flushes the tail of the previous source before tracking a new one (modality switch)', () => {
    const keypadSrc = source({
      executionId: 'exec-K',
      patternId:   'touch.keypad',
      entries:     [startEntry(0, 'exec-K', 'touch.keypad')],
    });
    const afterFirst = computeFlush(EMPTY_FLUSH_CURSOR, 'sess-1', keypadSrc);
    expect(afterFirst.writes).toHaveLength(1);

    // Simulate the modality emitting one more entry before unmount. The
    // PFDHost flush effect hasn't fired between the new entry and the
    // source-switch — this is the orphan risk we're guarding against.
    keypadSrc.log.push(commitEntry(0.5, 'exec-K'));

    // User switches modalities → Slider mounts → registers its source.
    const sliderSrc = source({
      executionId: 'exec-S',
      patternId:   'touch.slider.multi',
      entries:     [startEntry(1.0, 'exec-S', 'touch.slider.multi')],
    });
    const afterSwitch = computeFlush(afterFirst.cursor, 'sess-1', sliderSrc);

    // Two writes expected: Keypad's tail (the un-flushed commit), then
    // Slider's first entry.
    expect(afterSwitch.writes).toHaveLength(2);
    expect(afterSwitch.writes[0]).toMatchObject({
      executionId: 'exec-K', patternId: 'touch.keypad',
    });
    expect(afterSwitch.writes[0].entry.kind).toBe('execution_commit');
    expect(afterSwitch.writes[1]).toMatchObject({
      executionId: 'exec-S', patternId: 'touch.slider.multi',
    });
  });

  it('persists each transaction under a DISTINCT executionId across reset (integration)', () => {
    // End-to-end: a real interpreter execution driven through two commits with
    // a reset() between them must persist two executions with different ids
    // (reset mints a fresh id + clears the log; computeFlush re-keys cleanly),
    // rather than merging both responses under one id. Mirrors a keypad doing
    // two callout responses in a session.
    let t = 0;
    const exec = createExecution(TOUCH_KEYPAD, { now: () => t });
    const id1 = exec.id;

    // Transaction 1 → commit.
    exec.fireAtom({ modality: 'touch', role: 'target_select', mechanism: 'tap', value: 'ALT' });
    exec.fireAtom({ modality: 'touch', role: 'value_entry', mechanism: 'tap', value: 1 });
    t = 0.2; exec.fireAtom({ modality: 'touch', role: 'confirmation', mechanism: 'tap' });
    expect(exec.state.phase).toBe('committed');

    const src1: LogPanelSource = { executionId: exec.id, patternId: 'touch.keypad', log: exec.log, clearLog: () => {}, markIncomplete: () => {} };
    const flush1 = computeFlush(EMPTY_FLUSH_CURSOR, 'sess-1', src1);
    expect(flush1.writes.length).toBeGreaterThan(0);
    expect(flush1.writes.every(w => w.executionId === id1)).toBe(true);
    expect(flush1.writes.some(w => w.entry.kind === 'execution_commit')).toBe(true);

    // Transaction 2 → reset (new id, log cleared) then commit again.
    t = 1; exec.reset();
    const id2 = exec.id;
    expect(id2).not.toBe(id1);
    exec.fireAtom({ modality: 'touch', role: 'target_select', mechanism: 'tap', value: 'HDG' });
    exec.fireAtom({ modality: 'touch', role: 'value_entry', mechanism: 'tap', value: 9 });
    t = 1.2; exec.fireAtom({ modality: 'touch', role: 'confirmation', mechanism: 'tap' });

    const src2: LogPanelSource = { executionId: exec.id, patternId: 'touch.keypad', log: exec.log, clearLog: () => {}, markIncomplete: () => {} };
    const flush2 = computeFlush(flush1.cursor, 'sess-1', src2);
    expect(flush2.writes.length).toBeGreaterThan(0);
    expect(flush2.writes.every(w => w.executionId === id2)).toBe(true);
    expect(flush2.writes.some(w => w.entry.kind === 'execution_commit')).toBe(true);
  });

  it('flushes the tail of the previous source on unmount (source becomes null)', () => {
    const keypadSrc = source({
      executionId: 'exec-K', patternId: 'touch.keypad',
      entries: [startEntry(0, 'exec-K', 'touch.keypad'), commitEntry(0.1, 'exec-K')],
    });
    // First sight of the source: nothing flushed yet.
    const after = computeFlush(EMPTY_FLUSH_CURSOR, 'sess-1', keypadSrc);
    expect(after.writes).toHaveLength(2);

    // Add one more entry, then the source goes away.
    keypadSrc.log.push({ t: 0.2, kind: 'cursor_advance', from: 'a', to: 'b' });
    const afterUnmount = computeFlush(after.cursor, 'sess-1', null);

    expect(afterUnmount.writes).toHaveLength(1);
    expect(afterUnmount.writes[0]).toMatchObject({
      executionId: 'exec-K', patternId: 'touch.keypad',
    });
    expect(afterUnmount.writes[0].entry.kind).toBe('cursor_advance');
  });

  it('resets cursor when the log shrinks (clearLog defensive guard)', () => {
    const entries: LogEntry[] = [
      startEntry(0, 'exec-1', 'touch.keypad'),
      commitEntry(0.1, 'exec-1'),
      commitEntry(0.2, 'exec-1'),
    ];
    const src: LogPanelSource = source({ executionId: 'exec-1', patternId: 'touch.keypad', entries });

    const after = computeFlush(EMPTY_FLUSH_CURSOR, 'sess-1', src);
    expect(after.writes).toHaveLength(3);
    expect(after.cursor.index).toBe(3);

    // clearLog() — empties the log buffer (same executionId, but
    // log.length < cursor.index). Defensive reset path.
    entries.length = 0;
    const afterClear = computeFlush(after.cursor, 'sess-1', src);
    expect(afterClear.writes).toEqual([]);
    expect(afterClear.cursor.index).toBe(0);

    // Subsequent entries are flushed from index 0 onward.
    entries.push(startEntry(1.0, 'exec-1', 'touch.keypad'));
    const afterRegrow: { writes: { entry: LogEntry }[]; cursor: FlushCursor } =
      computeFlush(afterClear.cursor, 'sess-1', src);
    expect(afterRegrow.writes).toHaveLength(1);
    expect((afterRegrow.writes[0].entry as Extract<LogEntry, { kind: 'execution_start' }>).executionId).toBe('exec-1');
  });
});
