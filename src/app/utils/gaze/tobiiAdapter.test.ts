import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTobiiAdapter } from './tobiiAdapter';
import { createFakeWebSocket, type FakeWebSocket } from './fakeWebSocket';
import { TOBII_WS_PROTOCOL, type HelloMsg } from './tobiiProtocol';

const HELLO: HelloMsg = {
  v: 1, type: 'hello', protocol: TOBII_WS_PROTOCOL, device_id: 'tobii-prp://TEST',
  nominal_rate_hz: 33, capabilities: { hasHeadPose: false },
};

function setViewport(w: number, h: number): void {
  Object.defineProperty(window, 'innerWidth', { value: w, configurable: true });
  Object.defineProperty(window, 'innerHeight', { value: h, configurable: true });
}
function setScreen(w: number, h: number): void {
  Object.defineProperty(window.screen, 'width', { value: w, configurable: true });
  Object.defineProperty(window.screen, 'height', { value: h, configurable: true });
}

/** Build an adapter wired to a controllable fake socket + clock. */
function makeAdapter() {
  let sock: FakeWebSocket | null = null;
  let t = 0;
  const adapter = createTobiiAdapter({
    createSocket: () => { sock = createFakeWebSocket(); return sock; },
    syncPings: 2,
    nowFn: () => (t += 1),
    setTimeoutFn: (fn) => { void fn; return 0; },
    clearTimeoutFn: () => { /* noop */ },
    reconnect: false,
  });
  const handshake = () => {
    sock!.open();
    sock!.emit(HELLO);
    sock!.sentParsed
      .filter((m): m is { id: number } => (m as { type?: string }).type === 'sync_ping')
      .forEach(p => sock!.emit({ v: 1, type: 'sync_pong', id: p.id, t_client_ms: 0, t_device_us: 1000 }));
  };
  return { adapter, handshake, sock: () => sock! };
}

afterEach(() => { vi.restoreAllMocks(); setViewport(1920, 1080); setScreen(1920, 1080); });

describe('tobiiAdapter', () => {
  it('declares itself a non-training Tobii source', () => {
    const { adapter } = makeAdapter();
    expect(adapter.kind).toBe('tobii');
    expect(adapter.trains).toBe(false);
    expect(adapter.train).toBeUndefined();
  });

  it('maps a valid normalized sample to viewport px and routes it to the sink', async () => {
    setViewport(1000, 800);
    setScreen(1000, 800);   // match the screen so the fullscreen guard stays quiet (this test is about px mapping)
    const { adapter, handshake, sock } = makeAdapter();
    const got: Array<{ x: number; y: number }> = [];
    adapter.setSink((g) => got.push({ x: g.x, y: g.y }));
    const started = adapter.start();
    handshake();
    await started;

    sock().emit({ v: 1, type: 'sample', t_device_us: 1, x: 0.25, y: 0.5, valid: true });
    expect(got).toEqual([{ x: 250, y: 400 }]);
    expect(adapter.currentPrediction()).toEqual({ x: 250, y: 400 });
  });

  it('drops invalid samples from the sink but counts them in validSampleFraction', async () => {
    const { adapter, handshake, sock } = makeAdapter();
    const got: unknown[] = [];
    adapter.setSink((g) => got.push(g));
    const started = adapter.start();
    handshake();
    await started;

    sock().emit({ v: 1, type: 'sample', t_device_us: 1, x: 0.5, y: 0.5, valid: true });
    sock().emit({ v: 1, type: 'sample', t_device_us: 2, x: null, y: null, valid: false });
    expect(got).toHaveLength(1);
    expect(adapter.validSampleFraction()).toBeCloseTo(0.5, 6);
  });

  it('validate() delegates to computeResidual', () => {
    const { adapter } = makeAdapter();
    const r = adapter.validate([{ target: { x: 0, y: 0 }, samples: [{ x: 30, y: 40 }] }], 1000);
    expect(r.errorPx).toBeCloseTo(50, 6);
    expect(r.rating).toBe('excellent');
  });

  it('warns once when the viewport does not fill the screen', async () => {
    setScreen(1920, 1080);
    setViewport(800, 600);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { adapter, handshake } = makeAdapter();
    const started = adapter.start();
    handshake();
    await started;
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toMatch(/fullscreen/i);
  });

  it('does not warn when the viewport fills the screen', async () => {
    setScreen(1920, 1080);
    setViewport(1920, 1080);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { adapter, handshake } = makeAdapter();
    const started = adapter.start();
    handshake();
    await started;
    expect(warn).not.toHaveBeenCalled();
  });

  it('reports running state across start/stop', async () => {
    const { adapter, handshake } = makeAdapter();
    expect(adapter.isRunning()).toBe(false);
    const started = adapter.start();
    handshake();
    await started;
    expect(adapter.isRunning()).toBe(true);
    adapter.stop();
    expect(adapter.isRunning()).toBe(false);
  });

  it('propagates a start() rejection (handshake failure)', async () => {
    const { adapter, sock } = makeAdapter();
    const started = adapter.start();
    sock().open();
    sock().emit({ ...HELLO, protocol: 'wrong' });
    await expect(started).rejects.toMatchObject({ code: 'protocol_mismatch' });
  });

  it('stops running when the bridge connection terminates without reconnect', async () => {
    const { adapter, handshake, sock } = makeAdapter();
    adapter.setSink(() => { /* noop */ });
    const started = adapter.start();
    handshake();
    await started;
    expect(adapter.isRunning()).toBe(true);
    sock().serverClose();          // drop; reconnect disabled in the harness → terminal
    expect(adapter.isRunning()).toBe(false);
    expect(adapter.getSink()).toBeNull();   // terminal close also clears the sink
  });

  it('emits connected via onConnectionChange after the handshake', async () => {
    const states: string[] = [];
    let sock: FakeWebSocket | null = null;
    let t = 0;
    const adapter = createTobiiAdapter({
      createSocket: () => { sock = createFakeWebSocket(); return sock; },
      syncPings: 2,
      nowFn: () => (t += 1),
      setTimeoutFn: (fn) => { void fn; return 0; },
      clearTimeoutFn: () => { /* noop */ },
      reconnect: false,
      onConnectionChange: (s) => states.push(s),
    });
    const started = adapter.start();
    sock!.open();
    sock!.emit(HELLO);
    sock!.sentParsed
      .filter((m): m is { id: number } => (m as { type?: string }).type === 'sync_ping')
      .forEach(p => sock!.emit({ v: 1, type: 'sync_pong', id: p.id, t_client_ms: 0, t_device_us: 1000 }));
    await started;
    expect(states).toEqual(['connected']);
  });

  it('emits lost on an involuntary terminal close but NOT after stop()', async () => {
    const states: string[] = [];
    let sock: FakeWebSocket | null = null;
    let t = 0;
    const make = () => createTobiiAdapter({
      createSocket: () => { sock = createFakeWebSocket(); return sock; },
      syncPings: 2,
      nowFn: () => (t += 1),
      setTimeoutFn: (fn) => { void fn; return 0; },
      clearTimeoutFn: () => { /* noop */ },
      reconnect: false,
      onConnectionChange: (s) => states.push(s),
    });
    const drive = () => {
      sock!.open();
      sock!.emit(HELLO);
      sock!.sentParsed
        .filter((m): m is { id: number } => (m as { type?: string }).type === 'sync_ping')
        .forEach(p => sock!.emit({ v: 1, type: 'sync_pong', id: p.id, t_client_ms: 0, t_device_us: 1000 }));
    };

    const a = make();
    const started = a.start();
    drive();
    await started;
    sock!.serverClose();
    expect(states).toEqual(['connected', 'lost']);

    states.length = 0;
    const b = make();
    const started2 = b.start();
    drive();
    await started2;
    b.stop();
    expect(states).toEqual(['connected']);
  });
});
