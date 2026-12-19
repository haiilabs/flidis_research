/**
 * Pure-function tests for the continuous-window → pattern_log_entries
 * mapping. Mirrors persistLogSource.test.ts — the React-side wiring
 * just owns the ref + dispatches `DB.logPatternEntry`; everything that
 * could break the persisted shape lives here.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import {
  PRIMARY_TASK_PATTERN_ID,
  mapWindowEventToWrite,
  _resetContinuousIdCounter,
  type ContinuousWindowState,
} from './persistContinuousWindow';
import { DB } from '../../utils/db';
import type { PrimaryTaskWindowEvent } from '../../hooks/usePrimaryControlTask';

function freshDbName(label: string): string {
  return `flidis-continuous-${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

beforeEach(() => {
  _resetContinuousIdCounter();
});

describe('mapWindowEventToWrite', () => {
  it('maps task kinds to the catalog pattern ids ADR 0008 specifies', () => {
    expect(PRIMARY_TASK_PATTERN_ID).toEqual({
      'regulator':             'physical.joystick.regulator',
      'attitude-tracking':     'physical.joystick.attitude-tracking',
      'precision-acquisition': 'physical.joystick.precision-acquisition',
    });
  });

  it('open: mints an executionId and writes execution_start', () => {
    const event: PrimaryTaskWindowEvent = { kind: 'open', taskKind: 'regulator', t: 1.5 };
    const result = mapWindowEventToWrite(event, null);
    expect(result).not.toBeNull();
    expect(result!.write.patternId).toBe('physical.joystick.regulator');
    expect(result!.write.entry.kind).toBe('execution_start');
    expect(result!.write.entry.t).toBe(1.5);

    // The minted executionId on the write matches the one in nextState.
    const minted = result!.write.executionId;
    expect(result!.nextState).toEqual({
      executionId: minted,
      patternId:   'physical.joystick.regulator',
      startT:      1.5,
    });
  });

  it('close: writes execution_commit with the metric summary as payload', () => {
    const open = mapWindowEventToWrite(
      { kind: 'open', taskKind: 'attitude-tracking', t: 2 }, null,
    )!;
    const event: PrimaryTaskWindowEvent = {
      kind: 'close', taskKind: 'attitude-tracking', t: 60,
      metrics: {
        durationS:          58,
        rmseMean:           1.234,
        rmseFinal:          1.234,
        stickRms:           0.21,
        stickEnergy:        2.56,
        controlEffortTotal: 12.5,
        ecsFinal:           0.42,
        finalPhase:         'baseline',
      },
    };
    const result = mapWindowEventToWrite(event, open.nextState)!;

    expect(result.write.executionId).toBe(open.nextState!.executionId);
    expect(result.write.patternId).toBe('physical.joystick.attitude-tracking');
    const commit = result.write.entry as Extract<typeof result.write.entry, { kind: 'execution_commit' }>;
    expect(commit.kind).toBe('execution_commit');
    expect(commit.durationMs).toBe(58_000);
    expect(commit.payload).toMatchObject({
      taskKind:           'attitude-tracking',
      durationS:          58,
      rmseMean:           1.234,
      rmseFinal:          1.234,
      controlEffortTotal: 12.5,
      ecsFinal:           0.42,
      finalPhase:         'baseline',
    });
    // Window is now closed.
    expect(result.nextState).toBeNull();
  });

  it('abort: writes execution_abort and uses the hook reason by default', () => {
    const open = mapWindowEventToWrite(
      { kind: 'open', taskKind: 'precision-acquisition', t: 3 }, null,
    )!;
    const event: PrimaryTaskWindowEvent = {
      kind: 'abort', taskKind: 'precision-acquisition', t: 4,
      reason: 'scenario_end_no_metrics',
    };
    const result = mapWindowEventToWrite(event, open.nextState)!;

    const abortEntry = result.write.entry as Extract<typeof result.write.entry, { kind: 'execution_abort' }>;
    expect(abortEntry.kind).toBe('execution_abort');
    expect(abortEntry.reason).toBe('scenario_end_no_metrics');
    expect(abortEntry.durationMs).toBe(1_000);
    expect(result.nextState).toBeNull();
  });

  it('abort: respects abortReasonOverride from the host (e.g. user_reset)', () => {
    const open = mapWindowEventToWrite(
      { kind: 'open', taskKind: 'regulator', t: 0 }, null,
    )!;
    const event: PrimaryTaskWindowEvent = {
      kind: 'abort', taskKind: 'regulator', t: 1.5,
      reason: 'scenario_end_no_metrics',
    };
    const result = mapWindowEventToWrite(event, open.nextState, 'user_reset')!;
    const abortEntry = result.write.entry as Extract<typeof result.write.entry, { kind: 'execution_abort' }>;
    expect(abortEntry.reason).toBe('user_reset');
  });

  it('close / abort without an open window returns null (e.g. unmount mid-window)', () => {
    const closeOrphan = mapWindowEventToWrite(
      {
        kind: 'close', taskKind: 'regulator', t: 5,
        metrics: {
          durationS: 5, rmseMean: 0, rmseFinal: 0,
          stickRms: 0, stickEnergy: 0,
          controlEffortTotal: 0, ecsFinal: 0, finalPhase: 'baseline',
        },
      },
      null,
    );
    expect(closeOrphan).toBeNull();

    const abortOrphan = mapWindowEventToWrite(
      { kind: 'abort', taskKind: 'regulator', t: 5, reason: 'scenario_end_no_metrics' },
      null,
    );
    expect(abortOrphan).toBeNull();
  });

  it('clamps negative durations to 0 if event time goes backwards', () => {
    const open: ContinuousWindowState = {
      executionId: 'exec-x',
      patternId:   'physical.joystick.regulator',
      startT:      10,
    };
    const result = mapWindowEventToWrite(
      { kind: 'abort', taskKind: 'regulator', t: 5, reason: 'scenario_end_no_metrics' },
      open,
    )!;
    const abortEntry = result.write.entry as Extract<typeof result.write.entry, { kind: 'execution_abort' }>;
    expect(abortEntry.durationMs).toBe(0);
  });

  it('subsequent opens mint distinct executionIds', () => {
    const a = mapWindowEventToWrite({ kind: 'open', taskKind: 'regulator', t: 0 }, null)!;
    const b = mapWindowEventToWrite({ kind: 'open', taskKind: 'regulator', t: 1 }, null)!;
    expect(a.write.executionId).not.toBe(b.write.executionId);
  });
});

describe('continuous-pattern windows persisted into pattern_log_entries', () => {
  beforeEach(async () => {
    await DB._resetForTests({ name: freshDbName('round-trip') });
    _resetContinuousIdCounter();
  });

  it('open+close round-trip is queryable as a 2-row execution group with the commit payload intact', async () => {
    const sessionId = await DB.createSession({
      sessionType: 'experiment', interactionStyle: 'physical-keypad',
    });

    const open = mapWindowEventToWrite(
      { kind: 'open', taskKind: 'regulator', t: 0 }, null,
    )!;
    DB.logPatternEntry(sessionId, open.write);

    const close = mapWindowEventToWrite(
      {
        kind: 'close', taskKind: 'regulator', t: 60,
        metrics: {
          durationS: 60, rmseMean: 2.5, rmseFinal: 2.5,
          stickRms: 0.34, stickEnergy: 6.9,
          controlEffortTotal: 18.7, ecsFinal: 0.31, finalPhase: 'baseline',
        },
      },
      open.nextState,
    )!;
    DB.logPatternEntry(sessionId, close.write);

    const rows = await DB.queryLogEntries({
      sessionId, patternId: 'physical.joystick.regulator',
    });
    expect(rows).toHaveLength(2);
    expect(rows.map(r => r.kind)).toEqual(['execution_start', 'execution_commit']);

    const commit = rows.find(r => r.kind === 'execution_commit')!.entry as Extract<
      typeof rows[number]['entry'], { kind: 'execution_commit' }
    >;
    expect(commit.durationMs).toBe(60_000);
    expect(commit.payload).toMatchObject({
      taskKind: 'regulator', rmseMean: 2.5, ecsFinal: 0.31, finalPhase: 'baseline',
    });
  });

  it('abort with a user_reset override persists the override reason', async () => {
    const sessionId = await DB.createSession({
      sessionType: 'experiment', interactionStyle: 'physical-keypad',
    });

    const open = mapWindowEventToWrite(
      { kind: 'open', taskKind: 'attitude-tracking', t: 0 }, null,
    )!;
    DB.logPatternEntry(sessionId, open.write);

    const abort = mapWindowEventToWrite(
      {
        kind: 'abort', taskKind: 'attitude-tracking', t: 12,
        reason: 'scenario_end_no_metrics',
      },
      open.nextState,
      'user_reset',
    )!;
    DB.logPatternEntry(sessionId, abort.write);

    const rows = await DB.queryLogEntries({
      sessionId, patternId: 'physical.joystick.attitude-tracking',
    });
    const abortRow = rows.find(r => r.kind === 'execution_abort')!;
    expect((abortRow.entry as Extract<typeof abortRow.entry, { kind: 'execution_abort' }>).reason).toBe('user_reset');
  });
});
