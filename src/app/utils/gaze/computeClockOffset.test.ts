import { describe, expect, it } from 'vitest';
import { computeClockOffset, type SyncPair } from './computeClockOffset';

describe('computeClockOffset', () => {
  it('computes offset and rtt for a single pair', () => {
    // t1=1000ms, t4=1010ms → rtt 10; device 500000us = 500ms.
    // offset = (1000 + 10/2) - 500 = 505.
    const r = computeClockOffset([{ t1Ms: 1000, t4Ms: 1010, tDeviceUs: 500_000 }]);
    expect(r.offsetMs).toBeCloseTo(505, 6);
    expect(r.minRttMs).toBeCloseTo(10, 6);
    expect(r.offsetSpreadMs).toBeCloseTo(0, 6);
    expect(r.sampleCount).toBe(1);
  });

  it('picks the offset from the minimum-RTT pair', () => {
    const pairs: SyncPair[] = [
      { t1Ms: 2000, t4Ms: 2100, tDeviceUs: 1_000_000 }, // rtt 100, offset = (2000+50)-1000 = 1050
      { t1Ms: 1000, t4Ms: 1010, tDeviceUs: 500_000 },   // rtt 10,  offset = (1000+5)-500   = 505
    ];
    const r = computeClockOffset(pairs);
    expect(r.minRttMs).toBeCloseTo(10, 6);
    expect(r.offsetMs).toBeCloseTo(505, 6);          // from the min-RTT pair, not the average
    expect(r.offsetSpreadMs).toBeCloseTo(545, 6);    // |1050 - 505|
    expect(r.sampleCount).toBe(2);
  });

  it('throws on empty input', () => {
    expect(() => computeClockOffset([])).toThrow();
  });
});
