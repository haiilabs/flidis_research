import { describe, expect, it } from 'vitest';
import { runDwellValidation, DEFAULT_DWELL_TIMING, type DwellControl } from './dwellValidation';
import type { Point } from './calibration';

const PTS: Point[] = [{ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 20, y: 20 }];

describe('runDwellValidation', () => {
  it('walks each point settle→collect and returns one capture per point', async () => {
    const calls: Array<[number, 'settle' | 'collect']> = [];
    let buf: Point[] = [];
    const control: DwellControl = { aborted: false, skipRequested: false };
    const caps = await runDwellValidation(PTS, DEFAULT_DWELL_TIMING, {
      sleep: async () => {},
      beginCollect: () => { buf = [{ x: 1, y: 1 }]; },
      endCollect: () => { const s = buf; buf = []; return s; },
      onPoint: (i, sub) => { calls.push([i, sub]); },
    }, control);

    expect(caps).toHaveLength(3);
    expect(caps[0].target).toEqual(PTS[0]);
    expect(caps[2].target).toEqual(PTS[2]);
    expect(caps[0].samples).toEqual([{ x: 1, y: 1 }]);
    expect(calls).toEqual([
      [0, 'settle'], [0, 'collect'],
      [1, 'settle'], [1, 'collect'],
      [2, 'settle'], [2, 'collect'],
    ]);
  });

  it('returns [] immediately for an empty points array', async () => {
    const sleeps: number[] = [];
    const control: DwellControl = { aborted: false, skipRequested: false };
    const caps = await runDwellValidation([], DEFAULT_DWELL_TIMING, {
      sleep: async (ms) => { sleeps.push(ms); },
      beginCollect: () => {},
      endCollect: () => [],
    }, control);
    expect(caps).toEqual([]);
    expect(sleeps).toEqual([]);
  });

  it('sleeps settleMs then collectMs for each point', async () => {
    const sleeps: number[] = [];
    const control: DwellControl = { aborted: false, skipRequested: false };
    await runDwellValidation(PTS, { settleMs: 700, collectMs: 500 }, {
      sleep: async (ms) => { sleeps.push(ms); },
      beginCollect: () => {},
      endCollect: () => [],
    }, control);
    expect(sleeps).toEqual([700, 500, 700, 500, 700, 500]);
  });

  it('aborts mid-walk: stops sleeping and returns only completed captures', async () => {
    const control: DwellControl = { aborted: false, skipRequested: false };
    const sleeps: number[] = [];
    let buf: Point[] = [];
    let n = 0;
    const caps = await runDwellValidation(PTS, { settleMs: 700, collectMs: 500 }, {
      sleep: async (ms) => { sleeps.push(ms); if (++n === 3) control.aborted = true; },
      beginCollect: () => { buf = [{ x: 1, y: 1 }]; },
      endCollect: () => { const s = buf; buf = []; return s; },
    }, control);
    // point0: settle(700)#1, collect(500)#2 → capture0; point1: settle(700)#3 sets abort → break
    expect(sleeps).toEqual([700, 500, 700]);
    expect(caps).toHaveLength(1);
    expect(caps[0].target).toEqual(PTS[0]);
  });

  it('clears skipRequested after each sleep so a skip does not leak to the next wait', async () => {
    const control: DwellControl = { aborted: false, skipRequested: true }; // operator pre-armed
    const seenDuringSleep: boolean[] = [];
    const caps = await runDwellValidation([PTS[0]], { settleMs: 700, collectMs: 500 }, {
      sleep: async () => { seenDuringSleep.push(control.skipRequested); },
      beginCollect: () => {},
      endCollect: () => [{ x: 1, y: 1 }],
    }, control);
    expect(seenDuringSleep[0]).toBe(true);   // settle sleep saw the skip
    expect(seenDuringSleep[1]).toBe(false);  // orchestrator cleared it before collect sleep
    expect(control.skipRequested).toBe(false);
    expect(caps).toHaveLength(1);
  });
});
