/**
 * SliderControls behaviour-parity tests — both variants are interpreter-
 * migrated. The interpreter contract is covered by execution.test.ts;
 * this file checks the React glue: dragging + releasing a slider produces
 * the same host.setTarget + logDataEntry calls the legacy implementation
 * did, and the dev log panel is wired up.
 *
 * Per the migration design (SliderControls.tsx comment), per-tick onChange
 * stays in local state — value_entry and confirmation atoms only fire on
 * release. The interpreter's log therefore shows one execution per slider
 * release.
 */

import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/react';

import { SliderMultiControls, SliderSingleControls } from './SliderControls';
import type { HostContext } from '../PFDHost';

function makeHost(overrides: Partial<HostContext> = {}): HostContext {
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
}

function findSlider(container: HTMLElement, name: string): HTMLInputElement {
  const slider = container.querySelector(`input[type="range"][name="${name}"]`) as HTMLInputElement;
  if (!slider) throw new Error(`No slider named "${name}"`);
  return slider;
}

describe('SliderMultiControls (interpreter-migrated)', () => {
  it('drag + release on airspeed slider commits via host.setTarget', () => {
    const host = makeHost();
    const { container } = render(<SliderMultiControls host={host} />);

    const slider = findSlider(container, 'airspeed');
    fireEvent.change(slider, { target: { value: '320' } });
    fireEvent.mouseUp(slider, { target: { value: '320', name: 'airspeed' } });

    expect(host.setTarget).toHaveBeenCalledWith('airspeed', 320);
    expect(host.logDataEntry).toHaveBeenCalledTimes(1);
    const entry = (host.logDataEntry as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(entry).toMatchObject({
      mode: 'IAS', valueEntered: 320, valueAfter: 320,
      isValid: true, isConfirmed: true,
    });
    expect(host.logCalloutResponse).toHaveBeenCalledWith('IAS', 320);
  });

  it('drag + release on heading slider commits with HDG mode', () => {
    const host = makeHost();
    const { container } = render(<SliderMultiControls host={host} />);

    const slider = findSlider(container, 'heading');
    fireEvent.change(slider, { target: { value: '180' } });
    fireEvent.mouseUp(slider, { target: { value: '180', name: 'heading' } });

    expect(host.setTarget).toHaveBeenCalledWith('heading', 180);
    const entry = (host.logDataEntry as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(entry.mode).toBe('HDG');
  });

  it('registers its interpreter log with PFDHost (right-column dev panel)', () => {
    const host = makeHost();
    render(<SliderMultiControls host={host} />);
    expect(host.registerLogSource).toHaveBeenCalled();
  });
});

describe('SliderSingleControls (interpreter-migrated)', () => {
  function findButton(container: HTMLElement, label: string): HTMLButtonElement {
    const buttons = Array.from(container.querySelectorAll('button')) as HTMLButtonElement[];
    const match = buttons.find(b => b.textContent?.trim() === label);
    if (!match) throw new Error(`No button labelled "${label}"`);
    return match;
  }

  it('mode select → drag → OK commits with the staged value', () => {
    const host = makeHost();
    const { container } = render(<SliderSingleControls host={host} />);

    fireEvent.click(findButton(container, 'ALT'));
    const slider = container.querySelector('input[type="range"]') as HTMLInputElement;
    fireEvent.change(slider, { target: { value: '15000' } });
    fireEvent.click(findButton(container, 'OK'));

    expect(host.setTarget).toHaveBeenCalledWith('altitude', 15000);
    expect(host.logDataEntry).toHaveBeenCalledTimes(1);
    const entry = (host.logDataEntry as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(entry).toMatchObject({
      mode: 'ALT', valueEntered: 15000, valueAfter: 15000,
      isValid: true, isConfirmed: true,
    });
  });

  it('mode select highlights the active mode', () => {
    const host = makeHost();
    const { container } = render(<SliderSingleControls host={host} />);

    fireEvent.click(findButton(container, 'HDG'));
    const hdg = findButton(container, 'HDG');
    expect(hdg.className).toContain('bg-fds-accent-tint');
  });

  it('switching mode mid-entry resets the interpreter cleanly', () => {
    // The new execution from handleModeSelect's reset() means the prior
    // session is dismissed structurally even if no atoms ever fired.
    // Verified here by confirming the second mode commits cleanly.
    const host = makeHost();
    const { container } = render(<SliderSingleControls host={host} />);

    fireEvent.click(findButton(container, 'ALT'));
    fireEvent.click(findButton(container, 'IAS'));
    const slider = container.querySelector('input[type="range"]') as HTMLInputElement;
    fireEvent.change(slider, { target: { value: '300' } });
    fireEvent.click(findButton(container, 'OK'));

    expect(host.setTarget).toHaveBeenCalledTimes(1);
    expect(host.setTarget).toHaveBeenCalledWith('airspeed', 300);
  });

  it('registers its interpreter log with PFDHost (right-column dev panel)', () => {
    const host = makeHost();
    render(<SliderSingleControls host={host} />);
    expect(host.registerLogSource).toHaveBeenCalled();
  });

  // ── value_entry meta — interaction-source attribution ─────────────────
  // Both the slider drag and the +/− buttons feed the same local
  // stagedValue, and the pattern's value_entry only allows mechanism:
  // 'drag'. The meta field on the atom event captures which path the
  // participant used (or 'mixed') and how many adjustments — read here
  // off the log source the modality registers with PFDHost.
  function findValueEntryMeta(host: HostContext): Record<string, unknown> {
    const calls = (host.registerLogSource as ReturnType<typeof vi.fn>).mock.calls;
    const source = [...calls].reverse().find(([s]) => s !== null)?.[0];
    if (!source) throw new Error('No log source registered');
    type ReceivedEntry = { kind: string; atom?: { role?: string; meta?: Record<string, unknown> } };
    const valueEntry = (source.log as ReceivedEntry[])
      .find(e => e.kind === 'atom_received' && e.atom?.role === 'value_entry');
    if (!valueEntry?.atom?.meta) throw new Error('No value_entry atom with meta in log');
    return valueEntry.atom.meta;
  }

  it('drag-only commit emits value_entry meta with interactionSource="drag"', () => {
    const host = makeHost();
    const { container } = render(<SliderSingleControls host={host} />);

    fireEvent.click(findButton(container, 'ALT'));
    const slider = container.querySelector('input[type="range"]') as HTMLInputElement;
    fireEvent.change(slider, { target: { value: '15000' } });
    fireEvent.change(slider, { target: { value: '15100' } });
    fireEvent.click(findButton(container, 'OK'));

    expect(findValueEntryMeta(host)).toMatchObject({
      interactionSource: 'drag',
      dragAdjustments: 2,
      plusMinusAdjustments: 0,
    });
  });

  it('+/− only commit emits meta with interactionSource="plus_minus"', () => {
    const host = makeHost();
    const { container } = render(<SliderSingleControls host={host} />);

    fireEvent.click(findButton(container, 'ALT'));
    const buttons = Array.from(container.querySelectorAll('button')) as HTMLButtonElement[];
    const minusBtn = buttons.find(b => b.querySelector('.lucide-minus'));
    const plusBtn  = buttons.find(b => b.querySelector('.lucide-plus'));
    expect(minusBtn).toBeDefined();
    expect(plusBtn).toBeDefined();

    fireEvent.click(minusBtn!);
    fireEvent.click(minusBtn!);
    fireEvent.click(plusBtn!);
    fireEvent.click(findButton(container, 'OK'));

    expect(findValueEntryMeta(host)).toMatchObject({
      interactionSource: 'plus_minus',
      plusMinusAdjustments: 3,
      dragAdjustments: 0,
    });
  });

  it('mixed drag + +/− commit emits meta with interactionSource="mixed"', () => {
    const host = makeHost();
    const { container } = render(<SliderSingleControls host={host} />);

    fireEvent.click(findButton(container, 'ALT'));
    const slider = container.querySelector('input[type="range"]') as HTMLInputElement;
    fireEvent.change(slider, { target: { value: '15000' } });

    const buttons = Array.from(container.querySelectorAll('button')) as HTMLButtonElement[];
    const plusBtn = buttons.find(b => b.querySelector('.lucide-plus'));
    fireEvent.click(plusBtn!);
    fireEvent.click(findButton(container, 'OK'));

    expect(findValueEntryMeta(host)).toMatchObject({ interactionSource: 'mixed' });
  });

});
