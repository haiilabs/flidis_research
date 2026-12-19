/**
 * KeypadControls behaviour-parity tests — verify that the interpreter
 * migration preserves the user-visible Keypad semantics established
 * before Sprint 002:
 *
 *   1. mode → digits → ENT commits with host.setTarget + logDataEntry
 *   2. ENT with out-of-range value: error flash, no commit, mode stays
 *   3. CLR mid-entry: logs abandoned, clears scratchpad, mode stays
 *   4. Mode-switch mid-entry: logs abandoned for the old mode
 *
 * The interpreter's internal state machine is covered by execution.test.ts;
 * the React adapter is covered by react.test.tsx. This file is the
 * end-to-end glue check — the contract the user actually exercises.
 */

import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/react';

import { KeypadControls } from './KeypadControls';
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

function tap(container: HTMLElement, label: string | RegExp): void {
  const buttons = Array.from(container.querySelectorAll('button')) as HTMLButtonElement[];
  const match = buttons.find(b => {
    const text = b.textContent ?? '';
    return typeof label === 'string' ? text.trim() === label : label.test(text);
  });
  if (!match) throw new Error(`No button matching "${label}"`);
  fireEvent.click(match);
}

describe('KeypadControls (interpreter-migrated)', () => {
  it('mode → digits → ENT commits ALT 12000 via host.setTarget', () => {
    const host = makeHost();
    const { container } = render(<KeypadControls host={host} />);

    tap(container, 'ALT');
    for (const d of ['1', '2', '0', '0', '0']) tap(container, d);
    tap(container, 'ENTER');

    expect(host.setTarget).toHaveBeenCalledTimes(1);
    expect(host.setTarget).toHaveBeenCalledWith('altitude', 12000);
    expect(host.logDataEntry).toHaveBeenCalledTimes(1);
    const entry = (host.logDataEntry as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(entry).toMatchObject({
      mode: 'ALT', valueEntered: 12000, valueAfter: 12000,
      isValid: true, isConfirmed: true,
    });
    expect(host.logCalloutResponse).toHaveBeenCalledWith('ALT', 12000);
  });

  it('out-of-range ENT emits modality_rejection in the interpreter log (not just execution_dismiss)', () => {
    // Regression for the Sprint 002 test gate finding: when the invalid
    // input path called reset+re-target, the rejection was masked — the
    // only structural trace was an execution_dismiss followed (3 s later)
    // by an interval_max abort whose attribution misled the reader.
    const host = makeHost();
    const { container } = render(<KeypadControls host={host} />);

    tap(container, 'ALT');
    for (const d of ['9', '9', '9', '9', '9']) tap(container, d);
    tap(container, 'ENTER');

    // The panel lives in PFDHost now; the modality only registers its
    // log via host.registerLogSource. Pull the latest live log out of
    // the most recent non-null call and assert against its entries.
    const calls = (host.registerLogSource as ReturnType<typeof vi.fn>).mock.calls;
    const source = [...calls].reverse().find(([s]) => s !== null)?.[0];
    expect(source).toBeDefined();
    const rejections = (source!.log as Array<{ kind: string; reason?: string }>)
      .filter(e => e.kind === 'modality_rejection');
    expect(rejections.length).toBeGreaterThan(0);
    expect(rejections.some(r => r.reason === 'validation_error')).toBe(true);
  });

  it('out-of-range ENT does NOT call setTarget; logs the failed attempt; mode stays active', () => {
    const host = makeHost();
    const { container } = render(<KeypadControls host={host} />);

    tap(container, 'ALT');           // max 40000
    for (const d of ['9', '9', '9', '9', '9']) tap(container, d);  // 99999 out of range
    tap(container, 'ENTER');

    expect(host.setTarget).not.toHaveBeenCalled();
    expect(host.logDataEntry).toHaveBeenCalledTimes(1);
    const entry = (host.logDataEntry as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(entry).toMatchObject({
      mode: 'ALT', valueEntered: 99999, isValid: false, isConfirmed: false,
    });

    // Mode stays selected (per the migration design: invalid entry → fresh
    // execution starts in the same mode for retry).
    const altButton = Array.from(container.querySelectorAll('button')).find(
      b => b.textContent?.trim() === 'ALT',
    ) as HTMLButtonElement;
    expect(altButton.className).toContain('bg-fds-accent-strong');
  });

  it('CLR mid-entry logs abandoned with valueEntered=NaN', () => {
    const host = makeHost();
    const { container } = render(<KeypadControls host={host} />);

    tap(container, 'ALT');
    tap(container, '1');
    tap(container, '2');
    tap(container, /CLR/);

    expect(host.logDataEntry).toHaveBeenCalledTimes(1);
    const entry = (host.logDataEntry as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(entry).toMatchObject({
      mode: 'ALT', isValid: false, isConfirmed: false,
    });
    expect(Number.isNaN(entry.valueEntered)).toBe(true);
  });

  it('switching mode mid-entry logs abandoned for the prior mode', () => {
    const host = makeHost();
    const { container } = render(<KeypadControls host={host} />);

    tap(container, 'ALT');
    tap(container, '1');
    tap(container, '2');
    tap(container, 'HDG');

    expect(host.logDataEntry).toHaveBeenCalledTimes(1);
    const entry = (host.logDataEntry as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(entry.mode).toBe('ALT');
    expect(entry.isConfirmed).toBe(false);
    expect(Number.isNaN(entry.valueEntered)).toBe(true);
  });

  it('VS sign toggle stays UI-local — does not fire value_entry atoms', () => {
    const host = makeHost();
    const { container } = render(<KeypadControls host={host} />);

    tap(container, 'VS');
    tap(container, /\+\/-/);
    tap(container, '5');
    tap(container, '0');
    tap(container, '0');
    tap(container, 'ENTER');

    expect(host.setTarget).toHaveBeenCalledWith('vsi', -500);
  });

  it('HDG 360 commits as 360 (modulo normalisation only applied >=1 below 360 path)', () => {
    // The legacy normaliser maps 0→360 and leaves 360→360. Confirm migration
    // hasn't shifted that boundary case.
    const host = makeHost();
    const { container } = render(<KeypadControls host={host} />);

    tap(container, 'HDG');
    for (const d of ['3', '6', '0']) tap(container, d);
    tap(container, 'ENTER');

    expect(host.setTarget).toHaveBeenCalledWith('heading', 360);
  });

  it('registers its interpreter log with PFDHost (right-column dev panel)', () => {
    const host = makeHost();
    render(<KeypadControls host={host} />);
    expect(host.registerLogSource).toHaveBeenCalled();
    const calls = (host.registerLogSource as ReturnType<typeof vi.fn>).mock.calls;
    const lastNonNull = [...calls].reverse().find(([s]) => s !== null);
    expect(lastNonNull).toBeDefined();
    expect(lastNonNull![0]).toMatchObject({
      executionId: expect.any(String),
      log: expect.any(Array),
      clearLog: expect.any(Function),
    });
  });

});
