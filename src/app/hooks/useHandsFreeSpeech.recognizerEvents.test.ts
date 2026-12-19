/**
 * useHandsFreeSpeech — recognizer lifecycle telemetry (onRecognizerEvent).
 *
 * The hook's `SpeechRecognitionAPI` constant is captured from `window` at
 * MODULE LOAD time (see useHandsFreeSpeech.ts top-level const), so the fake
 * constructor must be installed on `window` BEFORE the hook module is
 * imported. We do that with a dynamic `import()` after stubbing the global,
 * rather than a static top-level import.
 */

import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

// --- Fake SpeechRecognition -------------------------------------------------
// Captures the most recently constructed instance so tests can drive its
// handlers directly (fake.onstart(), fake.onresult(...), etc.), mirroring
// the shape of the real Web Speech API surface the hook depends on.

class FakeSpeechRecognition {
  static instances: FakeSpeechRecognition[] = [];

  lang = '';
  interimResults = false;
  maxAlternatives = 3;
  continuous = false;

  onstart: (() => void) | null = null;
  onspeechstart: (() => void) | null = null;
  onspeechend: (() => void) | null = null;
  onsoundstart: (() => void) | null = null;
  onsoundend: (() => void) | null = null;
  onresult: ((event: any) => void) | null = null;
  onerror: ((event: any) => void) | null = null;
  onend: (() => void) | null = null;

  started = false;
  aborted = false;

  constructor() {
    FakeSpeechRecognition.instances.push(this);
  }

  start() {
    this.started = true;
  }

  abort() {
    this.aborted = true;
  }

  static latest(): FakeSpeechRecognition {
    return FakeSpeechRecognition.instances[FakeSpeechRecognition.instances.length - 1];
  }
}

function speechResult(transcript: string, confidence = 0.9) {
  return {
    results: [
      [{ transcript, confidence }],
    ],
  };
}

(window as any).webkitSpeechRecognition = FakeSpeechRecognition;

let useHandsFreeSpeech: typeof import('./useHandsFreeSpeech').useHandsFreeSpeech;

beforeAll(async () => {
  const mod = await import('./useHandsFreeSpeech');
  useHandsFreeSpeech = mod.useHandsFreeSpeech;
});

afterEach(() => {
  FakeSpeechRecognition.instances = [];
});

describe('useHandsFreeSpeech — onRecognizerEvent', () => {
  it('emits lifecycle events with the current phase', () => {
    const events: import('./useHandsFreeSpeech').RecognizerEvent[] = [];

    const { result } = renderHook(() =>
      useHandsFreeSpeech({ onRecognizerEvent: ev => events.push(ev) })
    );

    act(() => { result.current.start(); });

    const fake = FakeSpeechRecognition.latest();
    expect(fake).toBeTruthy();

    act(() => { fake.onstart?.(); });
    act(() => { fake.onspeechstart?.(); });
    act(() => { fake.onspeechend?.(); });
    act(() => { fake.onresult?.(speechResult('AIRCRAFT')); });

    expect(events.map(e => e.event)).toEqual(['start', 'speechstart', 'speechend', 'result', 'wake']);
    expect(events[3].detail?.transcript).toContain('AIRCRAFT');
    expect(events[0].phase).toBe('standby');
    expect(events[4].phase).toBe('active');
    expect(result.current.phase).toBe('active');
  });

  it('emits soundstart/soundend and error/end kinds', () => {
    const events: import('./useHandsFreeSpeech').RecognizerEvent[] = [];

    const { result } = renderHook(() =>
      useHandsFreeSpeech({ onRecognizerEvent: ev => events.push(ev) })
    );

    act(() => { result.current.start(); });
    const fake = FakeSpeechRecognition.latest();

    act(() => { fake.onsoundstart?.(); });
    act(() => { fake.onsoundend?.(); });
    act(() => { fake.onerror?.({ error: 'no-speech' }); });

    expect(events.map(e => e.event)).toEqual(['soundstart', 'soundend', 'error']);
    expect(events[2].detail?.error).toBe('no-speech');
  });

  it('skips emitting for the aborted error, mirroring pushDebug', () => {
    const events: import('./useHandsFreeSpeech').RecognizerEvent[] = [];

    const { result } = renderHook(() =>
      useHandsFreeSpeech({ onRecognizerEvent: ev => events.push(ev) })
    );

    act(() => { result.current.start(); });
    const fake = FakeSpeechRecognition.latest();

    act(() => { fake.onerror?.({ error: 'aborted' }); });

    expect(events).toEqual([]);
  });

  it('is inert without the callback (no throw, behaviour unchanged)', () => {
    const { result } = renderHook(() => useHandsFreeSpeech());

    expect(() => {
      act(() => { result.current.start(); });
      const fake = FakeSpeechRecognition.latest();

      act(() => { fake.onstart?.(); });
      act(() => { fake.onspeechstart?.(); });
      act(() => { fake.onspeechend?.(); });
      act(() => { fake.onresult?.(speechResult('AIRCRAFT')); });
    }).not.toThrow();

    expect(result.current.phase).toBe('active');
  });
});

describe('useHandsFreeSpeech — micListening (mic-affordance)', () => {
  it('tracks recognizer onstart/onend: false initially, true after onstart, false after onend', () => {
    const { result } = renderHook(() => useHandsFreeSpeech());

    expect(result.current.micListening).toBe(false);

    act(() => { result.current.start(); });
    const fake = FakeSpeechRecognition.latest();

    act(() => { fake.onstart?.(); });
    expect(result.current.micListening).toBe(true);

    act(() => { fake.onend?.(); });
    expect(result.current.micListening).toBe(false);
  });

  it('is false after stop(), even if the recognizer was listening', () => {
    const { result } = renderHook(() => useHandsFreeSpeech());

    act(() => { result.current.start(); });
    const fake = FakeSpeechRecognition.latest();
    act(() => { fake.onstart?.(); });
    expect(result.current.micListening).toBe(true);

    act(() => { result.current.stop(); });
    expect(result.current.micListening).toBe(false);
  });
});
