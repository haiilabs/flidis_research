import { describe, expect, it, vi } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import { FlidisUsabilityAssessment } from './FlidisUsabilityAssessment';
import { FLIDIS_USABILITY_ITEMS } from '../../assessments/types';

describe('FlidisUsabilityAssessment', () => {
  it('renders the five load-focused Likert items and disables submit until all are rated', () => {
    const onComplete = vi.fn();
    const { getByRole, getByText } = render(<FlidisUsabilityAssessment onComplete={onComplete} />);

    for (const item of FLIDIS_USABILITY_ITEMS) {
      expect(getByRole('slider', { name: item.label })).toBeTruthy();
    }
    // Submit is gated until every Likert item is touched.
    expect(getByText(/Rate all 5 factors to continue/)).toBeTruthy();
  });

  it('submits a complete FlidisUsabilityResponse once every item is rated', () => {
    const onComplete = vi.fn();
    const { getByRole, getByLabelText } = render(<FlidisUsabilityAssessment onComplete={onComplete} />);

    for (const item of FLIDIS_USABILITY_ITEMS) {
      fireEvent.change(getByRole('slider', { name: item.label }), { target: { value: '4' } });
    }
    fireEvent.change(getByLabelText('liked-features'), { target: { value: 'fast' } });

    fireEvent.click(getByRole('button', { name: 'SUBMIT' }));

    expect(onComplete).toHaveBeenCalledTimes(1);
    const [response] = onComplete.mock.calls[0];
    expect(response).toMatchObject({
      overallEase: 4,
      confidence: 4,
      useWhileFlying: 4,
      errorRecovery: 4,
      perceivedSpeed: 4,
      likedFeatures: 'fast',
    });
  });

  it('shows the modality label and pre-fills from initialResponse (Back navigation)', () => {
    const onComplete = vi.fn();
    const initialResponse = {
      overallEase: 2,
      confidence: 3,
      useWhileFlying: 4,
      errorRecovery: 5,
      perceivedSpeed: 1,
      likedFeatures: 'kept',
      dislikedFeatures: '',
    };
    const { getByText, getByRole } = render(
      <FlidisUsabilityAssessment
        onComplete={onComplete}
        modalityLabel="Touch Keypad"
        initialResponse={initialResponse}
      />,
    );

    expect(getByText('Touch Keypad')).toBeTruthy();
    // Pre-filled ⇒ submit is immediately enabled and sliders carry prior values.
    const submit = getByRole('button', { name: 'SUBMIT' }) as HTMLButtonElement;
    expect(submit.disabled).toBe(false);
    expect((getByRole('slider', { name: FLIDIS_USABILITY_ITEMS[0].label }) as HTMLInputElement).value).toBe('2');

    fireEvent.click(submit);
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete.mock.calls[0][0]).toMatchObject({ overallEase: 2, likedFeatures: 'kept' });
  });

  it('renders a Back button only when onBack is provided', () => {
    const onBack = vi.fn();
    const { getByRole, rerender, queryByRole } = render(
      <FlidisUsabilityAssessment onComplete={vi.fn()} onBack={onBack} />,
    );
    fireEvent.click(getByRole('button', { name: 'Back' }));
    expect(onBack).toHaveBeenCalledTimes(1);

    rerender(<FlidisUsabilityAssessment onComplete={vi.fn()} />);
    expect(queryByRole('button', { name: 'Back' })).toBeNull();
  });
});
