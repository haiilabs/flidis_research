import { afterEach, describe, expect, it, vi } from 'vitest';
import { webGazerAdapter } from './webgazerAdapter';
import {
  setActiveAdapter, getActiveAdapter, setGazeSink, getGazeSink,
  isGazeRunning, currentPrediction, validateGaze, isAnyGazeSupported,
} from './gazeAdapter';
import { createFakeGazeAdapter } from './fakeGazeAdapter';

describe('webGazerAdapter', () => {
  it('declares itself a training WebGazer source', () => {
    expect(webGazerAdapter.kind).toBe('webgazer');
    expect(webGazerAdapter.trains).toBe(true);
    expect(typeof webGazerAdapter.train).toBe('function');
  });

  it('validate() scores captures via calibration scoring', () => {
    const r = webGazerAdapter.validate([{ target: { x: 0, y: 0 }, samples: [{ x: 30, y: 40 }] }], 1000);
    expect(r.errorPx).toBeCloseTo(50, 6);
    expect(r.rating).toBe('excellent');
    expect(r.perPoint).toHaveLength(1);
  });
});

describe('gazeAdapter facade', () => {
  afterEach(() => { setGazeSink(null); setActiveAdapter(webGazerAdapter); }); // restore default

  it('re-applies the current sink when the active adapter changes', () => {
    // The session sink is set once; the source then swaps (webcam→Tobii, or a
    // fresh Tobii adapter on re-calibration). Capture must follow the swap.
    const a = createFakeGazeAdapter();
    setActiveAdapter(a);
    const got: Array<{ x: number; y: number }> = [];
    setGazeSink(g => got.push({ x: g.x, y: g.y }));
    a.emit({ x: 1, y: 1 });

    const b = createFakeGazeAdapter();   // a new source becomes active
    setActiveAdapter(b);
    b.emit({ x: 2, y: 3 });

    expect(got).toEqual([{ x: 1, y: 1 }, { x: 2, y: 3 }]);
  });

  it('getGazeSink returns the durable sink even after the active adapter clears its own', () => {
    // A terminal Tobii close nulls the adapter's own sink; the facade must still
    // report the consumer's sink, so a save/restore (the calibrator) never
    // captures null and severs capture.
    const a = createFakeGazeAdapter();
    setActiveAdapter(a);
    const sink = (): void => { /* noop */ };
    setGazeSink(sink);
    a.stop();                        // fake stop() nulls the adapter's own sink
    expect(getGazeSink()).toBe(sink);
  });

  it('delegates sink, prediction, and running state to the active adapter', async () => {
    const fake = createFakeGazeAdapter();
    setActiveAdapter(fake);
    expect(getActiveAdapter()).toBe(fake);

    let got: { x: number; y: number } | null = null;
    setGazeSink(g => { got = { x: g.x, y: g.y }; });
    expect(getGazeSink()).not.toBeNull();
    fake.emit({ x: 5, y: 6 });
    expect(got).toEqual({ x: 5, y: 6 });

    fake.setPrediction({ x: 1, y: 2 });
    expect(currentPrediction()).toEqual({ x: 1, y: 2 });

    await fake.start();
    expect(isGazeRunning()).toBe(true);
  });

  it('validateGaze routes to the active adapter', () => {
    setActiveAdapter(createFakeGazeAdapter());
    const r = validateGaze([{ target: { x: 0, y: 0 }, samples: [{ x: 0, y: 100 }] }], 1000);
    expect(r.errorPx).toBeCloseTo(100, 6);
  });
});

describe('isAnyGazeSupported', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it('is true when WebSocket exists even if webgazer (getUserMedia) is unsupported', () => {
    // Tobii-primary instrument: availability must NOT be keyed to webcam capability.
    vi.spyOn(webGazerAdapter, 'supported').mockReturnValue(false);
    // jsdom provides WebSocket, so the Tobii side is supported.
    expect(typeof WebSocket !== 'undefined').toBe(true);
    expect(isAnyGazeSupported()).toBe(true);
  });

  it('is false only when BOTH WebSocket and webgazer are unavailable', () => {
    vi.spyOn(webGazerAdapter, 'supported').mockReturnValue(false);
    const orig = (globalThis as { WebSocket?: unknown }).WebSocket;
    (globalThis as { WebSocket?: unknown }).WebSocket = undefined;
    try {
      expect(isAnyGazeSupported()).toBe(false);
    } finally {
      (globalThis as { WebSocket?: unknown }).WebSocket = orig;
    }
  });
});
