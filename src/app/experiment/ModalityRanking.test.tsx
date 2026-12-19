/**
 * ModalityRanking tests — TDD: RED written first, GREEN after implementation.
 *
 * Contract:
 *  - Renders one ranking control per modality ID provided
 *  - Assigning ranks and clicking Submit calls onComplete with
 *    { ranks: { [id]: number } } covering all provided modality IDs
 */

import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { ModalityRanking } from './ModalityRanking';

const IDS = ['touch.keypad', 'voice.handsfree', 'physical.joystick.keypad'];

describe('ModalityRanking', () => {
  it('renders one ranking control per modality', () => {
    render(<ModalityRanking modalityIds={IDS} onComplete={vi.fn()} />);

    for (const id of IDS) {
      // each modality gets a labelled select / spinbutton / combobox
      expect(screen.getByTestId(`rank-select-${id}`)).toBeInTheDocument();
    }
  });

  it('Submit emits { ranks } covering all modality IDs', () => {
    const onComplete = vi.fn();
    render(<ModalityRanking modalityIds={IDS} onComplete={onComplete} />);

    // Assign rank 2 to the first, 1 to the second, 3 to the third
    fireEvent.change(screen.getByTestId('rank-select-touch.keypad'), { target: { value: '2' } });
    fireEvent.change(screen.getByTestId('rank-select-voice.handsfree'), { target: { value: '1' } });
    fireEvent.change(screen.getByTestId('rank-select-physical.joystick.keypad'), { target: { value: '3' } });

    fireEvent.click(screen.getByRole('button', { name: /submit/i }));

    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete).toHaveBeenCalledWith({
      ranks: {
        'touch.keypad': 2,
        'voice.handsfree': 1,
        'physical.joystick.keypad': 3,
      },
    });
  });

  it('Submit covers all provided modality IDs even with default values', () => {
    const onComplete = vi.fn();
    render(<ModalityRanking modalityIds={IDS} onComplete={onComplete} />);

    // Do not change any selects — just submit with defaults
    fireEvent.click(screen.getByRole('button', { name: /submit/i }));

    expect(onComplete).toHaveBeenCalledTimes(1);
    const { ranks } = onComplete.mock.calls[0][0] as { ranks: Record<string, number> };
    for (const id of IDS) {
      expect(typeof ranks[id]).toBe('number');
    }
  });
});
