/**
 * Pure NTP-style clock-offset estimation for the Tobii bridge handshake
 * (WS contract §5). For each ping/pong pair: rtt = t4 − t1, and the device
 * timestamp corresponds to session time ≈ t1 + rtt/2, so
 *   offset = (t1 + rtt/2) − tDeviceUs/1000   (ms).
 * The min-RTT pair gives the cleanest offset; RTT + offset spread are quality
 * signals. Used for logged-only diagnostics in 4a (it does NOT stamp samples).
 */

export interface SyncPair {
  t1Ms: number;       // browser monotonic clock (performance.now) at ping send
  t4Ms: number;       // same clock at pong receipt
  tDeviceUs: number;  // device clock the bridge stamped on the pong
}

export interface ClockOffsetResult {
  offsetMs: number;        // browser monotonic-clock ms ≈ tDeviceUs/1000 + offsetMs
  minRttMs: number;
  offsetSpreadMs: number;  // max−min of per-pair offsets (quality signal)
  sampleCount: number;
}

export function computeClockOffset(pairs: SyncPair[]): ClockOffsetResult {
  if (pairs.length === 0) {
    throw new Error('computeClockOffset requires at least one sync pair');
  }
  let minRttMs = Infinity;
  let offsetAtMinRtt = 0;
  let minOffset = Infinity;
  let maxOffset = -Infinity;
  for (const p of pairs) {
    const rtt = p.t4Ms - p.t1Ms;
    const offset = (p.t1Ms + rtt / 2) - p.tDeviceUs / 1000;
    if (rtt < minRttMs) {
      minRttMs = rtt;
      offsetAtMinRtt = offset;
    }
    if (offset < minOffset) minOffset = offset;
    if (offset > maxOffset) maxOffset = offset;
  }
  return {
    offsetMs: offsetAtMinRtt,
    minRttMs,
    offsetSpreadMs: maxOffset - minOffset,
    sampleCount: pairs.length,
  };
}
