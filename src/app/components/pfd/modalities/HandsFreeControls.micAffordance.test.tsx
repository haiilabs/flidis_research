/**
 * Mic-affordance rendering — PhaseIndicator inside HandsFreeControls.
 *
 * Bench telemetry (ADR 0038) found the mic dead ~6% of session time between
 * one-shot recognizer restarts, while the "SAY <wake word>" prompt kept
 * showing full-strength regardless — inviting speech the instrument
 * couldn't hear. PhaseIndicator now dims (no pulse) in the listening
 * phases when the recognizer isn't actually listening (`micListening ===
 * false`), reflecting mic state that already exists in the hook.
 *
 * HandsFreeControls owns the real useHandsFreeSpeech hook, so — same as
 * useHandsFreeSpeech.recognizerEvents.test.ts — a fake SpeechRecognition is
 * installed on `window` before the module graph loads, and tests drive its
 * onstart/onend handlers directly to flip micListening.
 */

import React from 'react';
import { act } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';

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

(window as any).webkitSpeechRecognition = FakeSpeechRecognition;

let HandsFreeControls: typeof import('./HandsFreeControls').HandsFreeControls;
let makeHost: (overrides?: Partial<import('../PFDHost').HostContext>) => import('../PFDHost').HostContext;

beforeAll(async () => {
  const mod = await import('./HandsFreeControls');
  HandsFreeControls = mod.HandsFreeControls;

  makeHost = (overrides = {}) => {
    const sessionIdRef = { current: 'sess-test' } as React.MutableRefObject<string | null>;
    const rmseRef = { current: 0 } as React.MutableRefObject<number>;
    return {
      flightData: { pitch: 0, roll: 0, airspeed: 250, altitude: 10000, heading: 360, vsi: 0 },
      targets:    { airspeed: 250, altitude: 10000, heading: 360, vsi: 0 },
      setTarget:  vi.fn(),

      timeElapsed: 1.0,
      isRunning:   true,
      activeCallout: null,
      currentInstruction: null,
      activeScenario: null,
      getTimeElapsed: () => 1.0,

      sessionIdRef,
      latestRmseRef:  rmseRef,
      latestPitchRef: rmseRef,
      latestRollRef:  rmseRef,

      logDataEntry:       vi.fn(),
      logCalloutResponse: vi.fn(),

      setStagingMask:       vi.fn(),
      setStagedValues:      vi.fn(),
      registerTapeHandlers: vi.fn(),
      setSessionBarExtra:   vi.fn(),
      registerOnReset:      vi.fn(),
      registerLogSource:    vi.fn(),
      flushNow:             vi.fn(),

      benchTelemetryOn: false,
      getBenchTime:     () => 1.0,
      ...overrides,
    };
  };
});

afterEach(() => {
  FakeSpeechRecognition.instances = [];
});

// The phase indicator's prompt text lives in a div with the tracking-widest
// classes; grab it by its known text content per phase.
function findPromptEl(container: HTMLElement, text: string): HTMLElement {
  const el = Array.from(container.querySelectorAll('div')).find(
    d => d.textContent?.trim() === text && d.className.includes('tracking-widest'),
  );
  if (!el) throw new Error(`No prompt element found with text "${text}"`);
  return el;
}

describe('HandsFreeControls — PhaseIndicator mic affordance', () => {
  it('standby phase: dims the prompt and drops the pulse class when mic is dead (micListening=false)', () => {
    const host = makeHost();
    const { container } = render(<HandsFreeControls host={host} />);

    // isRunning + isSupported → hook auto-starts → phase becomes 'standby'.
    // Recognizer hasn't fired onstart yet, so micListening is still false.
    const prompt = findPromptEl(container, 'SAY "AIRCRAFT"');
    expect(prompt.className).toContain('opacity-40');

    // The ring/pulse ornament for standby carries animate-pulse; with the
    // mic dead it must not pulse.
    const pulseEls = container.querySelectorAll('.animate-pulse');
    expect(pulseEls.length).toBe(0);
  });

  it('standby phase: full-strength prompt with pulse once mic is listening (micListening=true)', () => {
    const host = makeHost();
    const { container } = render(<HandsFreeControls host={host} />);

    const fake = FakeSpeechRecognition.latest();
    act(() => { fake.onstart?.(); });

    const prompt = findPromptEl(container, 'SAY "AIRCRAFT"');
    expect(prompt.className).not.toContain('opacity-40');

    const pulseEls = container.querySelectorAll('.animate-pulse');
    expect(pulseEls.length).toBeGreaterThan(0);
  });

  it('execute phase is unaffected by micListening (no dimming applied outside listening phases)', () => {
    const host = makeHost();
    const { container, rerender } = render(<HandsFreeControls host={host} />);

    const fake = FakeSpeechRecognition.latest();
    act(() => { fake.onstart?.(); }); // mic listening
    act(() => { fake.onend?.(); });   // mic dead again, still in a listening phase (standby)

    // Drive wake + a same-utterance command + confirm to reach 'execute'
    // phase while the mic is (momentarily) dead — execute must render at
    // full strength regardless, since it's not one of the listening phases.
    act(() => {
      fake.onresult?.({ results: [[{ transcript: 'AIRCRAFT set altitude to ten thousand', confidence: 0.9 }]] });
    });
    // now in preview phase (same-utterance command parsed) — confirm it
    act(() => {
      fake.onresult?.({ results: [[{ transcript: 'confirm', confidence: 0.9 }]] });
    });

    rerender(<HandsFreeControls host={host} />);

    const executeEl = Array.from(container.querySelectorAll('div')).find(
      d => d.textContent?.trim() === 'CONFIRMED' && d.className.includes('tracking-widest'),
    );
    expect(executeEl).toBeTruthy();
    expect(executeEl!.className).not.toContain('opacity-40');
  });
});
