import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  selectTobii, selectWebcam, getGazeStatus, setGazeHealth, resetGazeStatus,
  subscribeGazeStatus, logGazeEvent,
} from './gazeSource';
import { getActiveAdapter, setActiveAdapter } from './gazeAdapter';
import { webGazerAdapter } from './webgazerAdapter';
import { createFakeWebSocket } from './fakeWebSocket';

afterEach(() => { setActiveAdapter(webGazerAdapter); resetGazeStatus(); vi.restoreAllMocks(); });

describe('gazeSource', () => {
  it('selectTobii makes a Tobii adapter active and sets source/health', () => {
    selectTobii({ createSocket: () => createFakeWebSocket(), reconnect: false });
    expect(getActiveAdapter().kind).toBe('tobii');
    expect(getGazeStatus()).toEqual({ source: 'tobii', health: 'connecting' });
  });

  it('selectWebcam makes WebGazer active and sets source webcam', () => {
    selectWebcam();
    expect(getActiveAdapter()).toBe(webGazerAdapter);
    expect(getGazeStatus()).toEqual({ source: 'webcam', health: 'connecting' });
  });

  it('the Tobii adapter onConnectionChange drives health', async () => {
    let sock = createFakeWebSocket();
    let t = 0;
    const adapter = selectTobii({
      createSocket: () => { sock = createFakeWebSocket(); return sock; },
      syncPings: 2, nowFn: () => (t += 1),
      setTimeoutFn: (fn) => { void fn; return 0; }, clearTimeoutFn: () => {},
      reconnect: false,
    });
    const started = adapter.start();
    sock.open();
    sock.emit({ v: 1, type: 'hello', protocol: 'flidis-gaze-ws', device_id: 'd', nominal_rate_hz: 33, capabilities: { hasHeadPose: false } });
    sock.sentParsed.filter((m): m is { id: number } => (m as { type?: string }).type === 'sync_ping')
      .forEach(p => sock.emit({ v: 1, type: 'sync_pong', id: p.id, t_client_ms: 0, t_device_us: 1 }));
    await started;
    expect(getGazeStatus().health).toBe('connected');
  });

  it('subscribers are notified; setGazeHealth and resetGazeStatus update the store', () => {
    selectTobii({ createSocket: () => createFakeWebSocket(), reconnect: false });
    const seen: unknown[] = [];
    const unsub = subscribeGazeStatus(s => seen.push({ ...s }));
    setGazeHealth('lost');
    resetGazeStatus();
    unsub();
    setGazeHealth('connected'); // ignored after unsubscribe
    expect(seen).toEqual([
      { source: 'tobii', health: 'lost' },
      { source: null, health: null },
    ]);
  });

  it('logGazeEvent writes to console (warn for lost/unreachable, info otherwise)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    logGazeEvent('lost', 'tobii');
    logGazeEvent('connected', 'tobii');
    expect(warn).toHaveBeenCalledTimes(1);
    expect(info).toHaveBeenCalledTimes(1);
  });
});
