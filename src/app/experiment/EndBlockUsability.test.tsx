/**
 * EndBlockUsability tests.
 *
 * Contract:
 *  - Renders FlidisUsabilityAssessment once per modality (in modalityOrder),
 *    labeled with the modality's participant-facing study name.
 *  - Persistence is DEFERRED: onUsabilityForModality fires once per modality,
 *    in order, only AFTER the ranking screen is submitted (append-only store —
 *    one write per modality with final values; see EndBlockUsability docstring).
 *  - A retried submit never re-writes a modality that was already saved.
 *  - Back navigation steps to earlier modalities and preserves prior answers.
 *  - Completing ModalityRanking calls onComplete with { ranks }.
 */

import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { EndBlockUsability } from './EndBlockUsability';
import { FLIDIS_USABILITY_ITEMS } from '../assessments/types';

const MODALITY_ORDER = ['touch.keypad', 'voice.handsfree', 'physical.joystick.keypad'];

/** Complete the currently-rendered FlidisUsabilityAssessment by setting
 *  all 5 Likert sliders to `value` then clicking SUBMIT. */
function completeUsabilityForm(value = '4'): void {
  for (const item of FLIDIS_USABILITY_ITEMS) {
    fireEvent.change(screen.getByRole('slider', { name: item.label }), {
      target: { value },
    });
  }
  fireEvent.click(screen.getByRole('button', { name: 'SUBMIT' }));
}

describe('EndBlockUsability', () => {
  it('labels each modality with its study name, then persists once-per-modality after ranking', async () => {
    const onUsabilityForModality = vi.fn().mockResolvedValue(undefined);
    const onComplete = vi.fn();

    render(
      <EndBlockUsability
        modalityOrder={MODALITY_ORDER}
        onUsabilityForModality={onUsabilityForModality}
        onComplete={onComplete}
      />,
    );

    // ── Pass 1: touch.keypad → 'Touch Keypad' ───────────────────────────────
    expect(screen.getByRole('slider', { name: FLIDIS_USABILITY_ITEMS[0].label })).toBeTruthy();
    expect(screen.getByText('Touch Keypad')).toBeTruthy();
    completeUsabilityForm();
    // Deferred — nothing persisted yet.
    expect(onUsabilityForModality).not.toHaveBeenCalled();

    // ── Pass 2: voice.handsfree → 'Voice Handsfree' ─────────────────────────
    expect(screen.getByText('Voice Handsfree')).toBeTruthy();
    completeUsabilityForm();
    expect(onUsabilityForModality).not.toHaveBeenCalled();

    // ── Pass 3: physical.joystick.keypad → 'Joystick Keypad' ────────────────
    expect(screen.getByText('Joystick Keypad')).toBeTruthy();
    completeUsabilityForm();
    expect(onUsabilityForModality).not.toHaveBeenCalled();

    // ── Ranking screen ──────────────────────────────────────────────────────
    expect(screen.queryByRole('slider', { name: FLIDIS_USABILITY_ITEMS[0].label })).toBeNull();
    for (const id of MODALITY_ORDER) {
      expect(screen.getByTestId(`rank-select-${id}`)).toBeTruthy();
    }

    // Submit the ranking → flush all three usabilities, in order, then complete.
    fireEvent.click(screen.getByRole('button', { name: /submit/i }));

    await waitFor(() => expect(onUsabilityForModality).toHaveBeenCalledTimes(3));
    expect(onUsabilityForModality.mock.calls.map(c => c[0])).toEqual(MODALITY_ORDER);
    const [modalityId, response, durationMs] = onUsabilityForModality.mock.calls[0];
    expect(modalityId).toBe('touch.keypad');
    expect(response).toMatchObject({ overallEase: 4 });
    expect(typeof durationMs).toBe('number');

    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));
    const { ranks } = onComplete.mock.calls[0][0] as { ranks: Record<string, number> };
    for (const id of MODALITY_ORDER) {
      expect(typeof ranks[id]).toBe('number');
    }
  });

  it('Back preserves the prior answer and persists the corrected value', async () => {
    const onUsabilityForModality = vi.fn().mockResolvedValue(undefined);
    const onComplete = vi.fn();

    render(
      <EndBlockUsability
        modalityOrder={MODALITY_ORDER}
        onUsabilityForModality={onUsabilityForModality}
        onComplete={onComplete}
      />,
    );

    // No Back button on the first modality.
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    // Pass 1: rate touch.keypad at 2, advance.
    completeUsabilityForm('2');

    // Pass 2: Back → returns to touch.keypad, pre-filled (submit already enabled).
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByText('Touch Keypad')).toBeTruthy();
    const sliderAfterBack = screen.getByRole('slider', {
      name: FLIDIS_USABILITY_ITEMS[0].label,
    }) as HTMLInputElement;
    expect(sliderAfterBack.value).toBe('2'); // answer preserved

    // Correct it to 5, re-submit through the rest, reach ranking, submit.
    completeUsabilityForm('5'); // touch.keypad now 5
    completeUsabilityForm('4'); // voice.handsfree
    completeUsabilityForm('4'); // physical.joystick.keypad
    fireEvent.click(screen.getByRole('button', { name: /submit/i }));

    // Persisted exactly once per modality, with the CORRECTED touch.keypad value.
    await waitFor(() => expect(onUsabilityForModality).toHaveBeenCalledTimes(3));
    const keypadCall = onUsabilityForModality.mock.calls.find(c => c[0] === 'touch.keypad');
    expect(keypadCall?.[1]).toMatchObject({ overallEase: 5 });
  });

  it('does not complete when a usability write rejects', async () => {
    const onUsabilityForModality = vi.fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('write failed'));
    const onComplete = vi.fn();

    render(
      <EndBlockUsability
        modalityOrder={MODALITY_ORDER}
        onUsabilityForModality={onUsabilityForModality}
        onComplete={onComplete}
      />,
    );

    completeUsabilityForm('4');
    completeUsabilityForm('4');
    completeUsabilityForm('4');
    fireEvent.click(screen.getByRole('button', { name: /submit/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/write failed/i);
    expect(onComplete).not.toHaveBeenCalled();
    expect(screen.getByText(/rank the control methods/i)).toBeInTheDocument();
  });

  it('on retry after a failed write, writes only the modalities not yet saved (B2)', async () => {
    const onUsabilityForModality = vi.fn()
      .mockResolvedValueOnce(undefined)                  // touch.keypad saved
      .mockRejectedValueOnce(new Error('write failed'))  // voice.handsfree fails
      .mockResolvedValue(undefined);
    const onComplete = vi.fn();
    render(
      <EndBlockUsability
        modalityOrder={MODALITY_ORDER}
        onUsabilityForModality={onUsabilityForModality}
        onComplete={onComplete}
      />,
    );
    completeUsabilityForm(); completeUsabilityForm(); completeUsabilityForm();
    fireEvent.click(screen.getByRole('button', { name: /submit/i }));
    await screen.findByRole('alert');

    fireEvent.click(screen.getByRole('button', { name: /submit/i }));
    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));
    expect(onUsabilityForModality.mock.calls.map(c => c[0])).toEqual([
      'touch.keypad', 'voice.handsfree', 'voice.handsfree', 'physical.joystick.keypad',
    ]);
  });

  it('does not re-write any rating when only onComplete failed, and locks Back (B2)', async () => {
    const onUsabilityForModality = vi.fn().mockResolvedValue(undefined);
    const onComplete = vi.fn()
      .mockRejectedValueOnce(new Error('Missing MRQ for trial(s): 3.'))
      .mockResolvedValue(undefined);
    render(
      <EndBlockUsability
        modalityOrder={MODALITY_ORDER}
        onUsabilityForModality={onUsabilityForModality}
        onComplete={onComplete}
      />,
    );
    completeUsabilityForm(); completeUsabilityForm(); completeUsabilityForm();
    expect(screen.getByRole('button', { name: 'Back' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /submit/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/missing mrq/i);
    // Ratings are written; editing one now could not be saved without a duplicate.
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /submit/i }));
    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(2));
    expect(onUsabilityForModality).toHaveBeenCalledTimes(3);
  });

});
