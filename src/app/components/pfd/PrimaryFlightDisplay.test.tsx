/**
 * Callout-banner AOI hardening (ADR 0039).
 *
 * The visible callout banner only renders while `calloutText` is set, and
 * measureGazeAois snapshots are last-measure-wins — a data-gaze-aoi tag that
 * only exists while a callout is active is captured ~never in practice
 * (0/30 collected sessions had it). This test locks in a persistent,
 * always-mounted placeholder that carries the tag regardless of callout
 * state, mirroring the existing invisible Attitude-AOI idiom in this file.
 */

import React from 'react';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { PrimaryFlightDisplay, FlightData } from './PrimaryFlightDisplay';

const DATA: FlightData = {
  pitch: 0,
  roll: 0,
  airspeed: 250,
  altitude: 10000,
  heading: 0,
  vsi: 0,
};

function renderPfd(calloutText?: string | null) {
  const stickXRef = { current: 0 };
  const stickYRef = { current: 0 };
  return render(
    <PrimaryFlightDisplay
      data={DATA}
      calloutText={calloutText}
      setStickInput={() => {}}
      setDisturbanceRate={() => {}}
      stepAttitude={() => {}}
      stickXRef={stickXRef}
      stickYRef={stickYRef}
    />,
  );
}

describe('PrimaryFlightDisplay Callout-banner AOI', () => {
  it('keeps the AOI mounted (with its explicit-height class) when no callout is active', () => {
    const { container } = renderPfd(null);
    const aoi = container.querySelector('[data-gaze-aoi="Callout banner"]');
    expect(aoi).not.toBeNull();
    expect(aoi).toHaveAttribute('data-gaze-level', 'coarse');
    expect(aoi?.className).toContain('h-16');
    // No visible banner content when there's no active callout.
    expect(container.querySelector('[data-testid="pfd-callout-overlay"]')).toBeNull();
  });

  it('still tags the placeholder (not the visible banner) when a callout is active', () => {
    const { container } = renderPfd('CHECK ALTITUDE');
    const aoi = container.querySelector('[data-gaze-aoi="Callout banner"]');
    expect(aoi).not.toBeNull();
    const banner = container.querySelector('[data-testid="pfd-callout-overlay"]');
    expect(banner).not.toBeNull();
    expect(banner).not.toHaveAttribute('data-gaze-aoi');
    expect(banner).not.toHaveAttribute('data-gaze-level');
  });
});
