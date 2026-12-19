/**
 * Pure-function tests for the metrics analysis layer. The /results page
 * just calls these against rows pulled from DB.queryLogEntries; if these
 * pass, the page's queries are correct.
 */

import { describe, expect, it } from 'vitest';
import {
  deriveExecutionHeader, groupByExecution, summariseByPattern,
  percentile, histogram, normaliseAbortReason, distinctSessionIds,
  patternKindFor, joinPrimaryWithSecondaries, aggregateByModalityPair,
  type ExecutionHeader, type AttributionLink,
} from './metrics';
import { annotateLinks } from './flidisPredictor';
import type { PatternLogEntryRow } from './db';
import type { LogEntry } from '../spec/interpreter/log';

let nextId = 0;
function row(opts: {
  sessionId?:   string;
  executionId?: string;
  patternId?:   string;
  t?:           number;
  entry:        LogEntry;
}): PatternLogEntryRow {
  return {
    id:          ++nextId,
    sessionId:   opts.sessionId   ?? 'sess-1',
    executionId: opts.executionId ?? 'exec-1',
    patternId:   opts.patternId   ?? 'touch.keypad',
    t:           opts.t           ?? opts.entry.t,
    kind:        opts.entry.kind,
    entry:       opts.entry,
  };
}

describe('deriveExecutionHeader', () => {
  it('rolls up start + commit into a header with durationMs', () => {
    const header = deriveExecutionHeader([
      row({ entry: { t: 1.0, kind: 'execution_start',  executionId: 'e1', patternId: 'touch.keypad' } }),
      row({ entry: { t: 1.1, kind: 'atom_received',
                     atom: { modality: 'touch', role: 'target_select', mechanism: 'tap', value: 'ALT' } } }),
      row({ entry: { t: 3.0, kind: 'execution_commit', executionId: 'e1', payload: { target: 'ALT' }, durationMs: 2000 } }),
    ]);
    expect(header).not.toBeNull();
    expect(header!.terminalKind).toBe('execution_commit');
    expect(header!.durationMs).toBe(2000);
    expect(header!.payload).toEqual({ target: 'ALT' });
    expect(header!.abortReason).toBeNull();
  });

  it('captures abortReason when terminal is execution_abort', () => {
    const header = deriveExecutionHeader([
      row({ entry: { t: 0, kind: 'execution_start',  executionId: 'e2', patternId: 'touch.keypad' } }),
      row({ entry: { t: 3, kind: 'execution_abort',  executionId: 'e2',
                     reason: 'interval_max: composition/children[1]/child', durationMs: 3000 } }),
    ]);
    expect(header!.terminalKind).toBe('execution_abort');
    expect(header!.abortReason).toContain('interval_max');
    expect(header!.durationMs).toBe(3000);
    expect(header!.payload).toBeNull();
  });

  it('returns null when there is no execution_start', () => {
    const header = deriveExecutionHeader([
      row({ entry: { t: 0, kind: 'atom_received',
                     atom: { modality: 'touch', role: 'target_select', mechanism: 'tap', value: 'ALT' } } }),
    ]);
    expect(header).toBeNull();
  });

  it('returns header without endedAt when no terminal entry yet (live execution)', () => {
    const header = deriveExecutionHeader([
      row({ entry: { t: 0, kind: 'execution_start', executionId: 'e3', patternId: 'touch.keypad' } }),
      row({ entry: { t: 1, kind: 'atom_received',
                     atom: { modality: 'touch', role: 'target_select', mechanism: 'tap', value: 'ALT' } } }),
    ]);
    expect(header!.terminalKind).toBeNull();
    expect(header!.endedAt).toBeNull();
    expect(header!.durationMs).toBeNull();
  });

  it('drops a phantom execution: scaffolding-only, no input, no terminal', () => {
    // reset() emits execution_start eagerly, so the end-of-scenario reset mints
    // a fresh execution that never sees input. Its group is pure scaffolding —
    // exclude it so it doesn't inflate counts or draw an open timeline rectangle.
    const header = deriveExecutionHeader([
      row({ entry: { t: 240, kind: 'execution_start', executionId: 'phantom', patternId: 'touch.keypad' } }),
      row({ entry: { t: 240, kind: 'cursor_advance', from: '<start>', to: 'select' } }),
      row({ entry: { t: 240, kind: 'timer_start', which: 'timeout', durationMs: 30000, nodePath: 'select' } }),
    ]);
    expect(header).toBeNull();
  });
});

describe('groupByExecution', () => {
  it('groups rows by executionId and derives one header per group', () => {
    const rows: PatternLogEntryRow[] = [
      row({ executionId: 'e1', entry: { t: 0, kind: 'execution_start',  executionId: 'e1', patternId: 'touch.keypad' } }),
      row({ executionId: 'e2', entry: { t: 1, kind: 'execution_start',  executionId: 'e2', patternId: 'touch.slider.multi' } }),
      row({ executionId: 'e1', entry: { t: 2, kind: 'execution_commit', executionId: 'e1', payload: {}, durationMs: 2000 } }),
      row({ executionId: 'e2', entry: { t: 3, kind: 'execution_abort',  executionId: 'e2', reason: 'timeout: x', durationMs: 2000 } }),
    ];
    const headers = groupByExecution(rows);
    expect(headers).toHaveLength(2);
    expect(headers[0].executionId).toBe('e1');
    expect(headers[0].terminalKind).toBe('execution_commit');
    expect(headers[1].executionId).toBe('e2');
    expect(headers[1].terminalKind).toBe('execution_abort');
  });

  it('orders headers by startedAt', () => {
    const rows: PatternLogEntryRow[] = [
      row({ executionId: 'late',  entry: { t: 10, kind: 'execution_start', executionId: 'late',  patternId: 'touch.keypad' } }),
      row({ executionId: 'late',  entry: { t: 11, kind: 'execution_commit', executionId: 'late',  payload: {}, durationMs: 1000 } }),
      row({ executionId: 'early', entry: { t: 1,  kind: 'execution_start', executionId: 'early', patternId: 'touch.keypad' } }),
      row({ executionId: 'early', entry: { t: 2,  kind: 'execution_commit', executionId: 'early', payload: {}, durationMs: 1000 } }),
    ];
    const headers = groupByExecution(rows);
    expect(headers[0].executionId).toBe('early');
    expect(headers[1].executionId).toBe('late');
  });
});

describe('summariseByPattern', () => {
  it('counts starts/commits/dismisses/aborts and collects commit latencies', () => {
    const rows: PatternLogEntryRow[] = [
      row({ executionId: 'a', patternId: 'touch.keypad', entry: { t: 0, kind: 'execution_start',  executionId: 'a', patternId: 'touch.keypad' } }),
      row({ executionId: 'a', patternId: 'touch.keypad', entry: { t: 1, kind: 'execution_commit', executionId: 'a', payload: {}, durationMs: 1000 } }),
      row({ executionId: 'b', patternId: 'touch.keypad', entry: { t: 2, kind: 'execution_start',  executionId: 'b', patternId: 'touch.keypad' } }),
      row({ executionId: 'b', patternId: 'touch.keypad', entry: { t: 3, kind: 'execution_commit', executionId: 'b', payload: {}, durationMs: 5000 } }),
      row({ executionId: 'c', patternId: 'touch.keypad', entry: { t: 4, kind: 'execution_start',  executionId: 'c', patternId: 'touch.keypad' } }),
      row({ executionId: 'c', patternId: 'touch.keypad', entry: { t: 5, kind: 'execution_abort',  executionId: 'c', reason: 'interval_max: x', durationMs: 3000 } }),
      row({ executionId: 'd', patternId: 'voice.ptt',    entry: { t: 6, kind: 'execution_start',  executionId: 'd', patternId: 'voice.ptt' } }),
      row({ executionId: 'd', patternId: 'voice.ptt',    entry: { t: 7, kind: 'execution_dismiss', executionId: 'd', durationMs: 800 } }),
    ];
    const headers = groupByExecution(rows);
    const summaries = summariseByPattern(headers);

    const keypad = summaries.find(s => s.patternId === 'touch.keypad')!;
    expect(keypad.kind).toBe('transactional');
    expect(keypad.continuous).toBeNull();
    expect(keypad.starts).toBe(3);
    expect(keypad.commits).toBe(2);
    expect(keypad.aborts).toBe(1);
    expect(keypad.dismisses).toBe(0);
    expect(keypad.completionRate).toBeCloseTo(2/3);
    expect(keypad.commitDurationsMs).toEqual([1000, 5000]);
    expect(keypad.abortReasons.get('interval_max')).toBe(1);

    const ptt = summaries.find(s => s.patternId === 'voice.ptt')!;
    expect(ptt.kind).toBe('transactional');
    expect(ptt.starts).toBe(1);
    expect(ptt.dismisses).toBe(1);
    expect(ptt.commitDurationsMs).toEqual([]);
    expect(ptt.completionRate).toBe(0);
  });
});

describe('incomplete executions', () => {
  it('are tallied and excluded from commit latency', () => {
    const rows: PatternLogEntryRow[] = [
      row({ executionId: 'a', patternId: 'touch.keypad', entry: { t: 0, kind: 'execution_start',  executionId: 'a', patternId: 'touch.keypad' } }),
      row({ executionId: 'a', patternId: 'touch.keypad', entry: { t: 1, kind: 'atom_received',
                     atom: { modality: 'touch', role: 'target_select', mechanism: 'tap', value: 'ALT' } } }),
      row({ executionId: 'a', patternId: 'touch.keypad', entry: { t: 2, kind: 'execution_commit', executionId: 'a', payload: {}, durationMs: 2000 } }),
      row({ executionId: 'b', patternId: 'touch.keypad', entry: { t: 5, kind: 'execution_start',  executionId: 'b', patternId: 'touch.keypad' } }),
      row({ executionId: 'b', patternId: 'touch.keypad', entry: { t: 6, kind: 'atom_received',
                     atom: { modality: 'touch', role: 'target_select', mechanism: 'tap', value: 'ALT' } } }),
      row({ executionId: 'b', patternId: 'touch.keypad', entry: { t: 10, kind: 'execution_incomplete', executionId: 'b', durationMs: 5000 } }),
    ];
    const headers = groupByExecution(rows);
    const incomplete = headers.find(h => h.executionId === 'b');
    expect(incomplete?.terminalKind).toBe('execution_incomplete');

    const [summary] = summariseByPattern(headers);
    expect(summary.incompletes).toBe(1);
    expect(summary.commits).toBe(1);
    expect(summary.commitDurationsMs).toEqual([2000]); // 5000 NOT included
  });
});

describe('normaliseAbortReason', () => {
  it('strips the path suffix after the first colon', () => {
    expect(normaliseAbortReason('interval_max: composition/children[1]/child')).toBe('interval_max');
    expect(normaliseAbortReason('timeout: composition/children[0]')).toBe('timeout');
    expect(normaliseAbortReason('validation_error: missing [target]')).toBe('validation_error');
  });

  it('leaves single-token reasons unchanged', () => {
    expect(normaliseAbortReason('sequence_done_without_commit')).toBe('sequence_done_without_commit');
  });
});

describe('percentile', () => {
  it('returns NaN for empty input', () => {
    expect(percentile([], 0.5)).toBeNaN();
  });

  it('returns the only value for single-element input', () => {
    expect(percentile([42], 0.9)).toBe(42);
  });

  it('returns p50 of an even-count series', () => {
    // [1, 2, 3, 4] — median is 2.5 (linear interp between 2 and 3).
    expect(percentile([1, 2, 3, 4], 0.5)).toBeCloseTo(2.5);
  });

  it('returns p50 of an odd-count series', () => {
    expect(percentile([1, 2, 3, 4, 5], 0.5)).toBe(3);
  });

  it('returns p100 and p0 as max and min', () => {
    expect(percentile([100, 200, 300, 400, 500], 1.0)).toBe(500);
    expect(percentile([100, 200, 300, 400, 500], 0.0)).toBe(100);
  });

  it('works with unsorted input', () => {
    expect(percentile([5, 1, 3, 2, 4], 0.5)).toBe(3);
  });
});

describe('histogram', () => {
  it('returns no bins for empty input', () => {
    expect(histogram([])).toEqual([]);
  });

  it('collapses to a single bin when min === max', () => {
    const bins = histogram([5, 5, 5]);
    expect(bins).toHaveLength(1);
    expect(bins[0].count).toBe(3);
    expect(bins[0].from).toBe(5);
    expect(bins[0].to).toBe(5);
  });

  it('splits a range into equal-width bins (default 10)', () => {
    const bins = histogram([0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100]);
    expect(bins).toHaveLength(10);
    // Each value lands in one bin; the max (100) is captured in the last bin.
    const total = bins.reduce((acc, b) => acc + b.count, 0);
    expect(total).toBe(11);
  });

  it('honours a custom bin count', () => {
    const bins = histogram([1, 2, 3, 4, 5], 5);
    expect(bins).toHaveLength(5);
  });
});

describe('distinctSessionIds', () => {
  it('preserves first-appearance order', () => {
    const rows: PatternLogEntryRow[] = [
      row({ sessionId: 'sess-B', entry: { t: 0, kind: 'execution_start', executionId: 'e1', patternId: 'p1' } }),
      row({ sessionId: 'sess-A', entry: { t: 1, kind: 'execution_start', executionId: 'e2', patternId: 'p2' } }),
      row({ sessionId: 'sess-B', entry: { t: 2, kind: 'execution_commit', executionId: 'e1', payload: {}, durationMs: 0 } }),
    ];
    expect(distinctSessionIds(rows)).toEqual(['sess-B', 'sess-A']);
  });
});

describe('patternKindFor', () => {
  it('returns "continuous" for the three primary-task patterns', () => {
    expect(patternKindFor('physical.joystick.regulator')).toBe('continuous');
    expect(patternKindFor('physical.joystick.attitude-tracking')).toBe('continuous');
    expect(patternKindFor('physical.joystick.precision-acquisition')).toBe('continuous');
  });

  it('returns "transactional" for the secondary-data-entry patterns', () => {
    expect(patternKindFor('touch.keypad')).toBe('transactional');
    expect(patternKindFor('voice.ptt')).toBe('transactional');
    expect(patternKindFor('physical.joystick.keypad')).toBe('transactional');
  });

  it('falls back to "transactional" for unknown ids (e.g. historical data from a removed pattern)', () => {
    expect(patternKindFor('made.up.id')).toBe('transactional');
  });
});

describe('summariseByPattern — continuous payload aggregation', () => {
  it('rolls execution_commit.payload metrics into ContinuousAggregates', () => {
    const rows: PatternLogEntryRow[] = [
      // Two committed regulator windows + one aborted.
      row({ executionId: 'w1', patternId: 'physical.joystick.regulator',
            entry: { t: 0, kind: 'execution_start', executionId: 'w1', patternId: 'physical.joystick.regulator' } }),
      row({ executionId: 'w1', patternId: 'physical.joystick.regulator',
            entry: {
              t: 30, kind: 'execution_commit', executionId: 'w1', durationMs: 30_000,
              payload: { taskKind: 'regulator', durationS: 30, rmseMean: 2.0, rmseFinal: 2.0,
                         controlEffortTotal: 12, ecsFinal: 0.3, finalPhase: 'baseline' },
            } }),
      row({ executionId: 'w2', patternId: 'physical.joystick.regulator',
            entry: { t: 40, kind: 'execution_start', executionId: 'w2', patternId: 'physical.joystick.regulator' } }),
      row({ executionId: 'w2', patternId: 'physical.joystick.regulator',
            entry: {
              t: 70, kind: 'execution_commit', executionId: 'w2', durationMs: 30_000,
              payload: { taskKind: 'regulator', durationS: 30, rmseMean: 4.0, rmseFinal: 4.0,
                         controlEffortTotal: 18, ecsFinal: 0.5, finalPhase: 'baseline' },
            } }),
      row({ executionId: 'w3', patternId: 'physical.joystick.regulator',
            entry: { t: 80, kind: 'execution_start', executionId: 'w3', patternId: 'physical.joystick.regulator' } }),
      row({ executionId: 'w3', patternId: 'physical.joystick.regulator',
            entry: { t: 82, kind: 'execution_abort', executionId: 'w3',
                     reason: 'user_reset', durationMs: 2000 } }),
    ];
    const summaries = summariseByPattern(groupByExecution(rows));
    const reg = summaries.find(s => s.patternId === 'physical.joystick.regulator')!;

    expect(reg.kind).toBe('continuous');
    expect(reg.continuous).not.toBeNull();
    expect(reg.continuous!.windowCount).toBe(2);
    expect(reg.continuous!.rmseValues).toEqual([2.0, 4.0]);
    expect(reg.continuous!.ecsValues).toEqual([0.3, 0.5]);
    expect(reg.continuous!.controlEffortValues).toEqual([12, 18]);
    expect(reg.continuous!.rmseMean).toBeCloseTo(3.0);
    expect(reg.continuous!.ecsMean).toBeCloseTo(0.4);
    expect(reg.continuous!.controlEffortMean).toBeCloseTo(15);

    // Abort row is not aggregated into windowCount (no payload).
    expect(reg.aborts).toBe(1);
    expect(reg.abortReasons.get('user_reset')).toBe(1);
  });

  it('builds a final-phase distribution for precision-acquisition windows', () => {
    const start = (id: string, t: number): LogEntry =>
      ({ t, kind: 'execution_start', executionId: id, patternId: 'physical.joystick.precision-acquisition' });
    const commit = (id: string, t: number, phase: string): LogEntry => ({
      t, kind: 'execution_commit', executionId: id, durationMs: 5000,
      payload: { taskKind: 'precision-acquisition', durationS: 5,
                 rmseMean: 1, rmseFinal: 1, controlEffortTotal: 5, ecsFinal: 0.4, finalPhase: phase },
    });
    const rows: PatternLogEntryRow[] = [
      row({ executionId: 'p1', patternId: 'physical.joystick.precision-acquisition', entry: start('p1', 0) }),
      row({ executionId: 'p1', patternId: 'physical.joystick.precision-acquisition', entry: commit('p1', 5, 'sustained-hold') }),
      row({ executionId: 'p2', patternId: 'physical.joystick.precision-acquisition', entry: start('p2', 10) }),
      row({ executionId: 'p2', patternId: 'physical.joystick.precision-acquisition', entry: commit('p2', 15, 'sustained-hold') }),
      row({ executionId: 'p3', patternId: 'physical.joystick.precision-acquisition', entry: start('p3', 20) }),
      row({ executionId: 'p3', patternId: 'physical.joystick.precision-acquisition', entry: commit('p3', 25, 'active-acquisition') }),
    ];
    const summaries = summariseByPattern(groupByExecution(rows));
    const phases = summaries[0].continuous!.finalPhases;
    expect(phases.get('sustained-hold')).toBe(2);
    expect(phases.get('active-acquisition')).toBe(1);
    expect(phases.has('baseline')).toBe(false);
  });

  it('continuous patterns with no committed windows get an empty aggregate, not null', () => {
    const rows: PatternLogEntryRow[] = [
      row({ executionId: 'orphan', patternId: 'physical.joystick.regulator',
            entry: { t: 0, kind: 'execution_start', executionId: 'orphan', patternId: 'physical.joystick.regulator' } }),
      row({ executionId: 'orphan', patternId: 'physical.joystick.regulator',
            entry: { t: 2, kind: 'execution_abort', executionId: 'orphan',
                     reason: 'scenario_end_no_metrics', durationMs: 2000 } }),
    ];
    const summaries = summariseByPattern(groupByExecution(rows));
    const reg = summaries.find(s => s.patternId === 'physical.joystick.regulator')!;
    expect(reg.continuous).not.toBeNull();
    expect(reg.continuous!.windowCount).toBe(0);
    expect(reg.continuous!.rmseMean).toBeNaN();
  });
});

describe('joinPrimaryWithSecondaries', () => {
  function header(opts: {
    executionId: string;
    patternId:   string;
    sessionId?:  string;
    startedAt:   number;
    endedAt:     number | null;
  }): ExecutionHeader {
    return {
      executionId: opts.executionId,
      patternId:   opts.patternId,
      sessionId:   opts.sessionId ?? 'sess-1',
      startedAt:   opts.startedAt,
      endedAt:     opts.endedAt,
      durationMs:  opts.endedAt === null ? null : (opts.endedAt - opts.startedAt) * 1000,
      terminalKind: opts.endedAt === null ? null : 'execution_commit',
      payload:     null,
      abortReason: null,
    };
  }

  it('emits one link per overlapping (primary, secondary) pair', () => {
    const links = joinPrimaryWithSecondaries([
      header({ executionId: 'reg1', patternId: 'physical.joystick.regulator', startedAt: 0,  endedAt: 60 }),
      header({ executionId: 'kp1',  patternId: 'touch.keypad',                startedAt: 10, endedAt: 12 }),
      header({ executionId: 'kp2',  patternId: 'touch.keypad',                startedAt: 30, endedAt: 35 }),
    ]);
    expect(links).toHaveLength(2);
    expect(links[0].primaryPatternId).toBe('physical.joystick.regulator');
    expect(links[0].secondaryPatternId).toBe('touch.keypad');
    expect(links[0].overlapMs).toBe(2000);
    expect(links[1].overlapMs).toBe(5000);
  });

  it('excludes pairs from different sessions', () => {
    const links = joinPrimaryWithSecondaries([
      header({ sessionId: 'A', executionId: 'reg1', patternId: 'physical.joystick.regulator', startedAt: 0,  endedAt: 60 }),
      header({ sessionId: 'B', executionId: 'kp1',  patternId: 'touch.keypad',                startedAt: 10, endedAt: 12 }),
    ]);
    expect(links).toEqual([]);
  });

  it('treats fully-contained secondaries as one overlap', () => {
    const [link] = joinPrimaryWithSecondaries([
      header({ executionId: 'reg', patternId: 'physical.joystick.regulator', startedAt: 0,  endedAt: 60 }),
      header({ executionId: 'kp',  patternId: 'touch.keypad',                startedAt: 20, endedAt: 25 }),
    ]);
    expect(link.overlapStartedAt).toBe(20);
    expect(link.overlapEndedAt).toBe(25);
    expect(link.overlapMs).toBe(5000);
  });

  it('handles partially-overlapping windows correctly (secondary straddles primary end)', () => {
    const [link] = joinPrimaryWithSecondaries([
      header({ executionId: 'reg', patternId: 'physical.joystick.regulator', startedAt: 0,  endedAt: 60 }),
      header({ executionId: 'kp',  patternId: 'touch.keypad',                startedAt: 58, endedAt: 70 }),
    ]);
    expect(link.overlapStartedAt).toBe(58);
    expect(link.overlapEndedAt).toBe(60);
    expect(link.overlapMs).toBe(2000);
  });

  it('excludes back-to-back windows with zero overlap', () => {
    const links = joinPrimaryWithSecondaries([
      header({ executionId: 'reg', patternId: 'physical.joystick.regulator', startedAt: 0,  endedAt: 30 }),
      header({ executionId: 'kp',  patternId: 'touch.keypad',                startedAt: 30, endedAt: 40 }),
    ]);
    expect(links).toEqual([]);
  });

  it('excludes open-ended headers from either side', () => {
    const links = joinPrimaryWithSecondaries([
      header({ executionId: 'reg', patternId: 'physical.joystick.regulator', startedAt: 0,  endedAt: null }),
      header({ executionId: 'kp1', patternId: 'touch.keypad',                startedAt: 5,  endedAt: 10 }),
      header({ executionId: 'reg2', patternId: 'physical.joystick.regulator', startedAt: 20, endedAt: 60 }),
      header({ executionId: 'kp2', patternId: 'touch.keypad',                startedAt: 25, endedAt: null }),
    ]);
    expect(links).toEqual([]);
  });
});

describe('aggregateByModalityPair', () => {
  function header2(opts: {
    executionId: string;
    patternId:   string;
    sessionId?:  string;
    startedAt:   number;
    endedAt:     number;
  }): ExecutionHeader {
    return {
      executionId:  opts.executionId,
      patternId:    opts.patternId,
      sessionId:    opts.sessionId ?? 'sess-1',
      startedAt:    opts.startedAt,
      endedAt:      opts.endedAt,
      durationMs:   (opts.endedAt - opts.startedAt) * 1000,
      terminalKind: 'execution_commit',
      payload:      null,
      abortReason:  null,
    };
  }
  function link(opts: { primary: string; secondary: string; secondaryEid: string }): AttributionLink {
    return {
      primaryExecutionId:   `${opts.primary}-pe`,
      primaryPatternId:     opts.primary,
      secondaryExecutionId: opts.secondaryEid,
      secondaryPatternId:   opts.secondary,
      overlapStartedAt:     0,
      overlapEndedAt:       1,
      overlapMs:            1000,
    };
  }

  it('returns one point per modality pair, with the link count for that pair', () => {
    const headers: ExecutionHeader[] = [
      header2({ executionId: 'k1', patternId: 'touch.keypad', startedAt: 0, endedAt: 1 }),
      header2({ executionId: 'k2', patternId: 'touch.keypad', startedAt: 2, endedAt: 3 }),
      header2({ executionId: 'k3', patternId: 'touch.keypad', startedAt: 4, endedAt: 6 }),  // median anchor
      header2({ executionId: 'p1', patternId: 'voice.ptt',    startedAt: 0, endedAt: 1 }),
    ];
    const annotated = annotateLinks([
      link({ primary: 'physical.joystick.regulator', secondary: 'touch.keypad', secondaryEid: 'k1' }),
      link({ primary: 'physical.joystick.regulator', secondary: 'touch.keypad', secondaryEid: 'k2' }),
      link({ primary: 'physical.joystick.regulator', secondary: 'voice.ptt',    secondaryEid: 'p1' }),
    ]);
    const points = aggregateByModalityPair(annotated, headers);
    expect(points).toHaveLength(2);
    const keypad = points.find(p => p.secondaryPatternId === 'touch.keypad')!;
    expect(keypad.linkCount).toBe(2);
    expect(keypad.predicted).toBeGreaterThan(0);
  });

  it('computes observedMeanRatio as the average of per-link ratios (nulls dropped)', () => {
    const headers: ExecutionHeader[] = [
      // Median over [1000, 3000, 5000] = 3000.
      header2({ executionId: 'k1', patternId: 'touch.keypad', startedAt: 0, endedAt: 1 }),
      header2({ executionId: 'k2', patternId: 'touch.keypad', startedAt: 0, endedAt: 3 }),
      header2({ executionId: 'k3', patternId: 'touch.keypad', startedAt: 0, endedAt: 5 }),
    ];
    const annotated = annotateLinks([
      link({ primary: 'physical.joystick.regulator', secondary: 'touch.keypad', secondaryEid: 'k1' }),  // 1000/3000 = 0.333
      link({ primary: 'physical.joystick.regulator', secondary: 'touch.keypad', secondaryEid: 'k3' }),  // 5000/3000 = 1.667
    ]);
    const [keypad] = aggregateByModalityPair(annotated, headers);
    expect(keypad.observedMeanRatio).toBeCloseTo((0.3333 + 1.6667) / 2, 2);
    expect(keypad.linkCountWithObserved).toBe(2);
  });

  it('reports observedMeanRatio: null + linkCountWithObserved: 0 when no link has a computable ratio', () => {
    // Single execution → percentile returns the one value as the median → ratio = 1.0
    // So to force null we either omit the header entirely or seed only the link with a ghost header.
    const annotated = annotateLinks([
      link({ primary: 'physical.joystick.regulator', secondary: 'touch.keypad', secondaryEid: 'ghost-k' }),
    ]);
    const [pair] = aggregateByModalityPair(annotated, []);
    expect(pair.observedMeanRatio).toBeNull();
    expect(pair.linkCountWithObserved).toBe(0);
    expect(pair.linkCount).toBe(1);
  });

  it('returns empty for empty input', () => {
    expect(aggregateByModalityPair([], [])).toEqual([]);
  });

  it('orders points by modalityPairKey for stable rendering', () => {
    const headers: ExecutionHeader[] = [
      header2({ executionId: 'k1', patternId: 'touch.keypad', startedAt: 0, endedAt: 1 }),
      header2({ executionId: 'p1', patternId: 'voice.ptt',    startedAt: 0, endedAt: 1 }),
    ];
    const annotated = annotateLinks([
      link({ primary: 'physical.joystick.regulator',         secondary: 'voice.ptt',    secondaryEid: 'p1' }),
      link({ primary: 'physical.joystick.attitude-tracking', secondary: 'touch.keypad', secondaryEid: 'k1' }),
    ]);
    const points = aggregateByModalityPair(annotated, headers);
    expect(points.map(p => p.modalityPairKey)).toEqual(
      [...points.map(p => p.modalityPairKey)].sort((a, b) => a.localeCompare(b)),
    );
  });
});

