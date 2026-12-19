import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MrqAssessment } from './MrqAssessment';
import { MRQ_ITEMS } from '../../assessments/types';

describe('MrqAssessment', () => {
  it('renders all 7 items and the two load-bearing instructions', () => {
    render(<MrqAssessment onComplete={() => {}} />);
    for (const item of MRQ_ITEMS) {
      expect(screen.getByText(item.label)).toBeInTheDocument();
    }
    expect(screen.getByText(/All parts/i)).toBeInTheDocument();
    expect(screen.getByText(/averaged/i)).toBeInTheDocument();
  });

  it('keeps submit disabled until every item is rated', () => {
    render(<MrqAssessment onComplete={() => {}} />);
    expect(screen.getByRole('button', { name: /Rate all 7 processes/i })).toBeDisabled();

    // Rate all but the last item — submit stays disabled.
    for (const item of MRQ_ITEMS.slice(0, -1)) {
      fireEvent.click(screen.getByRole('radio', { name: `${item.label} — moderate usage` }));
    }
    expect(screen.getByRole('button', { name: /Rate all 7 processes/i })).toBeDisabled();
  });

  it('emits an MrqResponse with all 7 ratings and a numeric duration', () => {
    const onComplete = vi.fn();
    render(<MrqAssessment onComplete={onComplete} />);
    for (const item of MRQ_ITEMS) {
      fireEvent.click(screen.getByRole('radio', { name: `${item.label} — heavy usage` }));
    }
    fireEvent.click(screen.getByRole('button', { name: 'SUBMIT' }));

    expect(onComplete).toHaveBeenCalledTimes(1);
    const [response, durationMs] = onComplete.mock.calls[0];
    expect(Object.keys(response).sort()).toEqual([...MRQ_ITEMS.map(i => i.key)].sort());
    for (const item of MRQ_ITEMS) {
      expect(response[item.key]).toBe(3); // "heavy usage" === 3
    }
    expect(typeof durationMs).toBe('number');
  });
});
