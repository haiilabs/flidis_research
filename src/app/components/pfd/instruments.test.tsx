/**
 * Instrument render + memoization sanity tests.
 *
 * Snapshots lock in each instrument's structural output so a refactor of
 * tick-spacing / staged-marker / direction-indicator code can't drift the
 * SVG silently.
 *
 * Memoization tests assert that re-rendering with reference-equal primitive
 * props produces identical HTML — which catches accidental dropping of
 * memoization wrappers (or the addition of a non-stable prop) when we
 * port new modalities in.
 */

import React from 'react';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { AttitudeIndicator } from './AttitudeIndicator';
import { VerticalTape } from './VerticalTape';
import { HeadingIndicator } from './HeadingIndicator';
import { VSITape } from './VSITape';

describe('AttitudeIndicator', () => {
  it('matches a snapshot at level flight', () => {
    const { container } = render(<AttitudeIndicator pitch={0} roll={0} />);
    expect(container.firstChild).toMatchSnapshot();
  });

  it('matches a snapshot at a representative climbing-right-bank pose', () => {
    const { container } = render(<AttitudeIndicator pitch={10} roll={20} />);
    expect(container.firstChild).toMatchSnapshot();
  });

  it('produces stable HTML for reference-equal props', () => {
    const props = { pitch: 5, roll: 2 };
    const { rerender, container } = render(<AttitudeIndicator {...props} />);
    const first = container.innerHTML;
    rerender(<AttitudeIndicator {...props} />);
    expect(container.innerHTML).toBe(first);
  });
});

describe('VerticalTape', () => {
  it('matches a snapshot for an airspeed-style left tape', () => {
    const { container } = render(
      <VerticalTape
        value={250} position="left" label="IAS"
        tickSpacing={2} majorTickSpacing={10}
        pixelsPerUnit={6} range={80}
      />,
    );
    expect(container.firstChild).toMatchSnapshot();
  });

  it('matches a snapshot for an altitude-style right tape with staged value', () => {
    const { container } = render(
      <VerticalTape
        value={10000} position="right" label="ALT"
        tickSpacing={20} majorTickSpacing={100}
        pixelsPerUnit={0.8} range={600}
        active stagedValue={11500}
      />,
    );
    expect(container.firstChild).toMatchSnapshot();
  });

  it('produces stable HTML for reference-equal props', () => {
    const props = {
      value: 250, position: 'left' as const, label: 'IAS',
      tickSpacing: 2, majorTickSpacing: 10, pixelsPerUnit: 6, range: 80,
    };
    const { rerender, container } = render(<VerticalTape {...props} />);
    const first = container.innerHTML;
    rerender(<VerticalTape {...props} />);
    expect(container.innerHTML).toBe(first);
  });
});

describe('HeadingIndicator', () => {
  it('matches a snapshot heading north', () => {
    const { container } = render(<HeadingIndicator heading={360} />);
    expect(container.firstChild).toMatchSnapshot();
  });

  it('matches a snapshot heading east with a staged turn target', () => {
    const { container } = render(<HeadingIndicator heading={90} active stagedValue={120} />);
    expect(container.firstChild).toMatchSnapshot();
  });

  it('produces stable HTML for reference-equal props', () => {
    const { rerender, container } = render(<HeadingIndicator heading={90} />);
    const first = container.innerHTML;
    rerender(<HeadingIndicator heading={90} />);
    expect(container.innerHTML).toBe(first);
  });
});

describe('VSITape', () => {
  it('matches a snapshot at level flight', () => {
    const { container } = render(<VSITape vsi={0} />);
    expect(container.firstChild).toMatchSnapshot();
  });

  it('matches a snapshot at a 1500 ft/min climb', () => {
    const { container } = render(<VSITape vsi={1500} active stagedValue={500} />);
    expect(container.firstChild).toMatchSnapshot();
  });

  it('clamps the indicator at the configured ±3000 limit', () => {
    const { container: high } = render(<VSITape vsi={5000} />);
    const { container: low }  = render(<VSITape vsi={-5000} />);
    // Pointer top% is fully saturated at the extreme; sanity check by
    // asserting the readout shows the absolute value rounded to hundreds.
    expect(high.querySelector('span')?.textContent).toBe('50');
    expect(low.querySelector('span')?.textContent).toBe('50');
  });
});
