import { describe, expect, it, vi } from 'vitest';
import { createServerDbClient, TRACKING_BUFFER_CAP } from './serverDbClient';
import type { TrackingSample } from './db.indexeddb';

function okFetch(captured: { puts: any[] }) {
  return vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'PUT') captured.puts.push(JSON.parse(String(init.body)));
    return new Response(JSON.stringify({ inserted: 0, id: 's1' }), { status: 200 });
  }) as unknown as typeof fetch;
}

const sample = (t: number): TrackingSample => ({ t } as unknown as TrackingSample);

describe('tracking-loss accounting', () => {
  it('counts attempted and dropped frames per session with drop timestamps', () => {
    const captured = { puts: [] as any[] };
    const client = createServerDbClient({ fetchImpl: okFetch(captured), scheduleFlush: false });
    const total = TRACKING_BUFFER_CAP + 10;
    for (let i = 0; i < total; i++) client.logTracking('s1', sample(i * 0.016));
    const loss = client.getTrackingLoss('s1');
    expect(loss).not.toBeNull();
    expect(loss!.attemptedFrames).toBe(total);
    expect(loss!.droppedFrames).toBe(10);
    expect(loss!.fraction).toBeCloseTo(10 / total, 10);
    expect(loss!.firstDropAt).toBe(0);
    expect(loss!.lastDropAt).toBeCloseTo(9 * 0.016, 10);
  });

  it('returns null for a session with no tracking activity', () => {
    const client = createServerDbClient({ fetchImpl: okFetch({ puts: [] }), scheduleFlush: false });
    expect(client.getTrackingLoss('never-seen')).toBeNull();
  });

  it('injects trackingLoss into the finalise summary only when frames dropped', async () => {
    const captured = { puts: [] as any[] };
    const client = createServerDbClient({ fetchImpl: okFetch(captured), scheduleFlush: false });
    for (let i = 0; i < TRACKING_BUFFER_CAP + 5; i++) client.logTracking('s1', sample(i * 0.016));
    await client.finaliseSession('s1', { endedAt: new Date(), durationS: 240 });
    const summary = captured.puts[captured.puts.length - 1].summary;
    expect(summary.trackingLoss.droppedFrames).toBe(5);

    captured.puts.length = 0;
    client.logTracking('s2', sample(0));
    await client.finaliseSession('s2', { endedAt: new Date(), durationS: 240 });
    expect(captured.puts[captured.puts.length - 1].summary.trackingLoss).toBeUndefined();
  });
});
