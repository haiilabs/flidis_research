/**
 * Intermission tests — TDD: RED written first, GREEN after implementation.
 *
 * Contract:
 *  - Renders "trial 3 of 8" (interpolates trialNumber/totalTrials)
 *  - Begin button calls onBegin when clicked
 *  - When disabled=true, Begin is disabled and clicking does NOT call onBegin
 */

import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { Intermission } from './Intermission';

describe('Intermission', () => {
  it('renders the trial count string "trial 3 of 8"', () => {
    render(
      <Intermission
        trialNumber={3}
        totalTrials={8}
        onBegin={vi.fn()}
      />,
    );
    expect(screen.getByText(/trial 3 of 8/i)).toBeInTheDocument();
  });

  it('Begin button calls onBegin when clicked', () => {
    const onBegin = vi.fn();
    render(
      <Intermission
        trialNumber={1}
        totalTrials={5}
        onBegin={onBegin}
      />,
    );
    const btn = screen.getByRole('button', { name: /begin/i });
    fireEvent.click(btn);
    expect(onBegin).toHaveBeenCalledTimes(1);
  });

  it('Begin is disabled and click does not call onBegin when disabled=true', () => {
    const onBegin = vi.fn();
    render(
      <Intermission
        trialNumber={2}
        totalTrials={5}
        onBegin={onBegin}
        disabled
      />,
    );
    const btn = screen.getByRole('button', { name: /begin/i });
    expect(btn).toBeDisabled();
    fireEvent.click(btn);
    expect(onBegin).not.toHaveBeenCalled();
  });

  it('does not render an abandon button when onAbandon is absent', () => {
    render(<Intermission trialNumber={1} totalTrials={8} onBegin={vi.fn()} />);
    expect(screen.queryByRole('button', { name: /abandon/i })).not.toBeInTheDocument();
  });

  it('abandons via a two-step confirm: click Abandon → Confirm fires onAbandon', () => {
    const onAbandon = vi.fn();
    render(
      <Intermission trialNumber={3} totalTrials={8} onBegin={vi.fn()} onAbandon={onAbandon} />,
    );
    // Step 1: the abandon affordance is shown and has NOT fired yet.
    fireEvent.click(screen.getByRole('button', { name: /^abandon experiment$/i }));
    expect(onAbandon).not.toHaveBeenCalled();
    // Step 2: a confirm step appears; confirming fires onAbandon.
    fireEvent.click(screen.getByRole('button', { name: /confirm abandon/i }));
    expect(onAbandon).toHaveBeenCalledTimes(1);
  });

  it('cancelling the abandon confirm does not call onAbandon and restores Begin', () => {
    const onAbandon = vi.fn();
    render(
      <Intermission trialNumber={3} totalTrials={8} onBegin={vi.fn()} onAbandon={onAbandon} />,
    );
    fireEvent.click(screen.getByRole('button', { name: /^abandon experiment$/i }));
    fireEvent.click(screen.getByRole('button', { name: /cancel/i }));
    expect(onAbandon).not.toHaveBeenCalled();
    // Back to the normal state: Begin is shown again.
    expect(screen.getByRole('button', { name: /begin/i })).toBeInTheDocument();
  });
});
