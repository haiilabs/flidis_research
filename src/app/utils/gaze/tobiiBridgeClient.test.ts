import { describe, expect, it } from 'vitest';
import { createTobiiBridgeClient, type TobiiBridgeClientEvents, type TobiiBridgeClientOptions } from './tobiiBridgeClient';
import { createFakeWebSocket, type FakeWebSocket } from './fakeWebSocket';
import { TOBII_WS_PROTOCOL, TOBII_WS_VERSION, type HelloMsg } from './tobiiProtocol';

const HELLO: HelloMsg = {
  v: 1, type: 'hello', protocol: TOBII_WS_PROTOCOL, device_id: 'tobii-prp://TEST',
  nominal_rate_hz: 33, capabilities: { hasHeadPose: false },
};

/** A controllable scheduler so reconnect backoff is deterministic. */
function makeScheduler() {
  const tasks: Array<{ fn: () => void }> = [];
  return {
    set: (fn: () => void) => { const t = { fn }; tasks.push(t); return t; },
    clear: (h: unknown) => { const i = tasks.indexOf(h as { fn: () => void }); if (i >= 0) tasks.splice(i, 1); },
    flush: () => { tasks.splice(0).forEach(t => t.fn()); },
    pending: () => tasks.length,
  };
}

/** A monotonically increasing fake clock (1ms per read). */
function makeClock() { let t = 0; return () => (t += 1); }

function harness(events: Partial<TobiiBridgeClientEvents> = {}, opts: Partial<TobiiBridgeClientOptions> = {}) {
  const sockets: FakeWebSocket[] = [];
  const sched = makeScheduler();
  const collected = { samples: [] as unknown[], statuses: [] as unknown[], errors: [] as unknown[], ready: [] as unknown[], closed: [] as unknown[] };
  const client = createTobiiBridgeClient(
    {
      onSample: (s) => { collected.samples.push(s); events.onSample?.(s); },
      onStatus: (s) => { collected.statuses.push(s); events.onStatus?.(s); },
      onError: (e) => { collected.errors.push(e); events.onError?.(e); },
      onReady: (i) => { collected.ready.push(i); events.onReady?.(i); },
      onClosed: (i) => { collected.closed.push(i); events.onClosed?.(i); },
    },
    {
      createSocket: () => { const f = createFakeWebSocket(); sockets.push(f); return f; },
      syncPings: 2,
      nowFn: makeClock(),
      setTimeoutFn: (fn) => sched.set(fn),
      clearTimeoutFn: (h) => sched.clear(h),
      reconnect: { baseDelayMs: 1, maxDelayMs: 1, maxRetries: 2 },
      ...opts,
    },
  );
  return { client, sockets, sched, collected, last: () => sockets[sockets.length - 1] };
}

/** Drive a fake socket through a successful handshake (2 sync pings). */
function completeHandshake(sock: FakeWebSocket): void {
  sock.open();
  sock.emit(HELLO);
  const pings = sock.sentParsed.filter((m): m is { id: number } => (m as { type?: string }).type === 'sync_ping');
  for (const p of pings) sock.emit({ v: 1, type: 'sync_pong', id: p.id, t_client_ms: 0, t_device_us: 1000 });
}

describe('tobiiBridgeClient', () => {
  it('runs the handshake: hello → sync → subscribe, then dispatches samples', async () => {
    const h = harness();
    const started = h.client.start();
    completeHandshake(h.last());
    await started;

    const types = h.last().sentParsed.map((m) => (m as { type: string }).type);
    expect(types.filter(t => t === 'sync_ping')).toHaveLength(2);
    expect(types).toContain('subscribe');
    expect(h.collected.ready).toHaveLength(1);
    expect(h.client.isConnected()).toBe(true);
    expect(h.client.lastClock()).not.toBeNull();

    h.last().emit({ v: 1, type: 'sample', t_device_us: 2000, x: 0.5, y: 0.5, valid: true });
    expect(h.collected.samples).toHaveLength(1);
  });

  it('rejects start() on a protocol mismatch and closes', async () => {
    const h = harness();
    const started = h.client.start();
    h.last().open();
    h.last().emit({ ...HELLO, protocol: 'wrong-protocol' });
    await expect(started).rejects.toMatchObject({ code: 'protocol_mismatch' });
    expect(h.last().closed).toBe(true);
  });

  it('rejects start() on a version mismatch', async () => {
    const h = harness();
    const started = h.client.start();
    h.last().open();
    h.last().emit({ ...HELLO, v: (TOBII_WS_VERSION + 1) as 1 });
    await expect(started).rejects.toMatchObject({ code: 'protocol_mismatch' });
  });

  it('rejects start() with timeout when hello never arrives', async () => {
    const h = harness();
    const started = h.client.start();
    h.last().open();
    h.sched.flush();
    await expect(started).rejects.toMatchObject({ code: 'timeout' });
  });

  it('rejects start() with connect_failed when the socket closes during handshake', async () => {
    const h = harness();
    const started = h.client.start();
    h.last().open();
    h.last().serverClose();
    await expect(started).rejects.toMatchObject({ code: 'connect_failed' });
  });

  it('dispatches status and error messages once ready', async () => {
    const h = harness();
    const started = h.client.start();
    completeHandshake(h.last());
    await started;
    h.last().emit({ v: 1, type: 'status', present: false, t_device_us: 9 });
    h.last().emit({ v: 1, type: 'error', code: 'device_lost', message: 'gone' });
    expect(h.collected.statuses).toHaveLength(1);
    expect(h.collected.errors).toEqual([{ v: 1, type: 'error', code: 'device_lost', message: 'gone' }]);
  });

  it('reconnects after an unexpected drop and re-runs the handshake', async () => {
    const h = harness();
    const started = h.client.start();
    completeHandshake(h.last());
    await started;
    expect(h.sockets).toHaveLength(1);

    h.last().serverClose();
    expect(h.collected.closed).toEqual([{ willReconnect: true }]);
    h.sched.flush();
    expect(h.sockets).toHaveLength(2);
    completeHandshake(h.last());
    expect(h.last().sentParsed.map(m => (m as { type: string }).type)).toContain('subscribe');
    expect(h.collected.ready).toHaveLength(2);
  });

  it('gives up after maxRetries: emits connect_failed + onClosed(false)', async () => {
    const errors: unknown[] = [];
    const h = harness({ onError: (e) => errors.push(e) });
    const started = h.client.start();
    completeHandshake(h.last());
    await started;

    h.last().serverClose();
    h.sched.flush(); h.last().serverClose();
    h.sched.flush(); h.last().serverClose();
    const closedFinal = h.collected.closed[h.collected.closed.length - 1];
    expect(closedFinal).toEqual({ willReconnect: false });
    expect(errors.some((e) => (e as { code?: string }).code === 'connect_failed')).toBe(true);
  });

  it('stop() sends unsubscribe and suppresses reconnect', async () => {
    const h = harness();
    const started = h.client.start();
    completeHandshake(h.last());
    await started;
    h.client.stop();
    expect(h.last().sentParsed.map(m => (m as { type: string }).type)).toContain('unsubscribe');
    h.last().serverClose();
    h.sched.flush();
    expect(h.sockets).toHaveLength(1);
    expect(h.client.isConnected()).toBe(false);
  });

  it('ignores malformed JSON and unknown message types without throwing', async () => {
    const h = harness();
    const started = h.client.start();
    completeHandshake(h.last());
    await started;
    expect(() => h.last().emit('not json{')).not.toThrow();
    expect(() => h.last().emit('{"v":1,"type":"future_thing"}')).not.toThrow();
    expect(h.collected.samples).toHaveLength(0);
  });

  it('stop() during the handshake settles the pending start() promise instead of leaking', async () => {
    const h = harness();
    const started = h.client.start();
    h.last().open();          // connecting, no hello yet
    h.client.stop();
    await expect(started).rejects.toMatchObject({ code: 'connect_failed' });
  });

  it('resets the retry counter after a successful reconnect', async () => {
    // maxRetries:1 → without a reset, the 2nd drop would immediately give up.
    const h = harness({}, { reconnect: { baseDelayMs: 1, maxDelayMs: 1, maxRetries: 1 } });
    const started = h.client.start();
    completeHandshake(h.last());
    await started;

    h.last().serverClose();            // drop 1 → schedule retry (count → 1)
    h.sched.flush();
    completeHandshake(h.last());        // reconnect succeeds → count reset to 0
    expect(h.collected.ready).toHaveLength(2);

    h.last().serverClose();            // drop 2 → with the reset, count 0 < 1 → retries again
    const closed = h.collected.closed;
    expect(closed[closed.length - 1]).toEqual({ willReconnect: true });
  });
});
