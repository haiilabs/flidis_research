import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, fireEvent, act, waitFor } from '@testing-library/react';
import { AssessmentOverlay } from './AssessmentOverlay';
import { DB } from '../../utils/db';

describe('AssessmentOverlay', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('advances instead of stalling when submitAssessmentResult rejects', async () => {
    vi.useFakeTimers();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(DB, 'submitAssessmentResult').mockRejectedValueOnce(new Error('API offline'));
    const onAllComplete = vi.fn();

    const { getByRole, getAllByRole } = render(
      <AssessmentOverlay
        assessments={[{ type: 'nasa-tlx' }]}
        sessionId="s-err"
        onAllComplete={onAllComplete}
      />,
    );

    await act(async () => {
      vi.advanceTimersByTime(2500);
    });
    vi.useRealTimers();

    for (const slider of getAllByRole('slider')) {
      fireEvent.change(slider, { target: { value: '60' } });
    }
    const submitBtn = getByRole('button', { name: /submit/i });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(onAllComplete).toHaveBeenCalledTimes(1);
    });
    expect(warnSpy).toHaveBeenCalled();
  });
});
