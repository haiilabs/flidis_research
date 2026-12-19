import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { TobiiIcon } from './TobiiIcon';

describe('TobiiIcon', () => {
  it('renders an svg sized by the `size` prop', () => {
    const { container } = render(<TobiiIcon size={20} />);
    const svg = container.querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg?.getAttribute('width')).toBe('20');
    expect(svg?.getAttribute('height')).toBe('20');
  });
});
