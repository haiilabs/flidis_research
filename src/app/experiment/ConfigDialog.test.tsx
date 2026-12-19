/**
 * ConfigDialog tests — TDD: RED written first, GREEN after implementation.
 *
 * useScenarios seam: the hook reads from DB, so we seed DB._resetForTests +
 * DB.saveScenario with a complete synthetic catalog (2 baselines + 6 "Set A/B/C
 * × low/high" scenarios with NO modality id in names — set-based catalog).
 *
 * Contract:
 *  - Begin is disabled before a valid participant number is entered
 *  - Entering participant 1 fills modality order = modalityOrderFor(1) = TJV
 *    and shows the rendered id "FLIDIS001"
 *  - The catalog-problems banner is NOT shown and Begin is ENABLED (regression)
 *  - The full MODALITY_ORDER_SQUARE (6 rows) is visible
 *  - Clicking Begin calls onBegin({ participantId: 'FLIDIS001', modalityOrder,
 *    trialSequence }) where trialSequence has 8 slots; first two are baselines
 *    low-first (P1 is odd)
 *  - An even participant (e.g. 2) yields high-first baselines
 */

import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ConfigDialog } from './ConfigDialog';
import { DB } from '../utils/db';
import { modalityOrderFor, MODALITY_ORDER_SQUARE } from './latinSquare';
import type { GeneratedScenario } from '../scenarios/types';

// ---------------------------------------------------------------------------
// Synthetic complete scenario catalog — set-labelled, NO modality id in names
// ---------------------------------------------------------------------------

function makeScenario(overrides: Partial<GeneratedScenario> & Pick<GeneratedScenario, 'id' | 'name' | 'scenarioType'>): GeneratedScenario {
  return {
    task_duration: 180,
    requireParticipantId: true,
    sensitivity: 3,
    autoSolverEnabled: false,
    autoSolverWindows: [],
    callOuts: [],
    events: [],
    disturbance: overrides.disturbance ?? { preset: 'low' },
    ...overrides,
  } as GeneratedScenario;
}

// Set-labelled catalog: 2 baselines + 3 sets × 2 loads = 8 scenarios
// Names use "Set A/B/C" + "low/high" — NO modality id in name
const CATALOG: GeneratedScenario[] = [
  // 2 baselines
  makeScenario({ id: 'bl-low',  name: 'Baseline Low',  scenarioType: 'baseline', disturbance: { preset: 'low'  } }),
  makeScenario({ id: 'bl-high', name: 'Baseline High', scenarioType: 'baseline', disturbance: { preset: 'high' } }),
  // Set A (will be assigned to touch.keypad by sorted bijection)
  makeScenario({ id: 'sa-low',  name: 'Scenario Set A Low',  scenarioType: 'experiment', disturbance: { preset: 'low'  } }),
  makeScenario({ id: 'sa-high', name: 'Scenario Set A High', scenarioType: 'experiment', disturbance: { preset: 'high' } }),
  // Set B (will be assigned to voice.handsfree)
  makeScenario({ id: 'sb-low',  name: 'Scenario Set B Low',  scenarioType: 'experiment', disturbance: { preset: 'low'  } }),
  makeScenario({ id: 'sb-high', name: 'Scenario Set B High', scenarioType: 'experiment', disturbance: { preset: 'high' } }),
  // Set C (will be assigned to physical.joystick.keypad)
  makeScenario({ id: 'sc-low',  name: 'Scenario Set C Low',  scenarioType: 'experiment', disturbance: { preset: 'low'  } }),
  makeScenario({ id: 'sc-high', name: 'Scenario Set C High', scenarioType: 'experiment', disturbance: { preset: 'high' } }),
];

let dbSeq = 0;

describe('ConfigDialog', () => {
  beforeEach(async () => {
    await DB._resetForTests({ name: `flidis-config-dialog-test-${++dbSeq}-${Date.now()}` });
    for (const s of CATALOG) await DB.saveScenario(s);
  });

  // ── Begin disabled before valid participant number ──────────────────

  it('Begin is disabled before a valid participant number is entered', async () => {
    const onBegin = vi.fn();
    render(<ConfigDialog onBegin={onBegin} />);

    const beginBtn = await screen.findByRole('button', { name: /begin/i });
    expect(beginBtn).toBeDisabled();
  });

  // ── Participant 1 fills the correct modality order ──────────────────

  it('entering participant 1 fills modalityOrder = modalityOrderFor(1) (TJV)', async () => {
    const onBegin = vi.fn();
    render(<ConfigDialog onBegin={onBegin} />);

    const input = await screen.findByLabelText(/participant/i);
    fireEvent.change(input, { target: { value: '1' } });

    const expectedOrder = modalityOrderFor(1); // TJV = ['touch.keypad','physical.joystick.keypad','voice.handsfree']
    // Each modality in the order should appear somewhere in the document
    await waitFor(() => {
      for (const m of expectedOrder) {
        expect(screen.getByTestId(`modality-order-item-${m}`)).toBeInTheDocument();
      }
    });
  });

  // ── Formatted FLIDIS id displayed ──────────────────────────────────

  it('entering participant 1 shows the formatted id FLIDIS001', async () => {
    render(<ConfigDialog onBegin={vi.fn()} />);

    const input = await screen.findByLabelText(/participant/i);
    fireEvent.change(input, { target: { value: '1' } });

    await waitFor(() => {
      expect(screen.getByText(/FLIDIS001/)).toBeInTheDocument();
    });
  });

  // ── No catalog-problems banner + Begin enabled (regression) ────────

  it('no catalog-problems banner is shown and Begin is enabled for a valid catalog', async () => {
    render(<ConfigDialog onBegin={vi.fn()} />);

    const input = await screen.findByLabelText(/participant/i);
    fireEvent.change(input, { target: { value: '1' } });

    // Wait for begin to be enabled
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /begin/i })).not.toBeDisabled();
    }, { timeout: 5_000 });

    // Problems banner must not be present
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  // ── 8-slot sequence with baselines first (odd P1 → low-first) ──────

  it('entering participant 1 shows an 8-slot sequence with 2 baselines first (low-first)', async () => {
    const onBegin = vi.fn();
    render(<ConfigDialog onBegin={onBegin} />);

    const input = await screen.findByLabelText(/participant/i);
    fireEvent.change(input, { target: { value: '1' } });

    await waitFor(() => {
      const rows = screen.getAllByTestId(/^trial-slot-/);
      expect(rows).toHaveLength(8);
    });

    // First 2 slots are baselines (scenarioType = 'baseline')
    const firstSlot  = screen.getByTestId('trial-slot-0');
    const secondSlot = screen.getByTestId('trial-slot-1');
    expect(firstSlot.textContent).toMatch(/baseline/i);
    expect(secondSlot.textContent).toMatch(/baseline/i);

    // First baseline is low (P1 is odd → low-first)
    expect(firstSlot.textContent).toMatch(/low/i);
  });

  // ── Latin square (6 rows) is visible ───────────────────────────────

  it('shows the full MODALITY_ORDER_SQUARE (6 rows)', async () => {
    render(<ConfigDialog onBegin={vi.fn()} />);

    await waitFor(() => {
      const rows = screen.getAllByTestId(/^square-row-/);
      expect(rows).toHaveLength(MODALITY_ORDER_SQUARE.length); // 6
    });
  });

  // ── Square row labels use permutationParticipantsLabel format ──────

  it('square row 0 shows participant group label P01–04', async () => {
    render(<ConfigDialog onBegin={vi.fn()} />);

    await waitFor(() => {
      const row0 = screen.getByTestId('square-row-0');
      expect(row0.textContent).toMatch(/P01/);
    });
  });

  // ── Begin emits participantId FLIDIS001 + 8-slot trialSequence ─────

  it('clicking Begin calls onBegin with participantId FLIDIS001 and 8-slot trialSequence (baselines low-first for P1)', async () => {
    const onBegin = vi.fn();
    render(<ConfigDialog onBegin={onBegin} />);

    const input = await screen.findByLabelText(/participant/i);
    fireEvent.change(input, { target: { value: '1' } });

    const beginBtn = await screen.findByRole('button', { name: /begin/i });
    await waitFor(() => expect(beginBtn).not.toBeDisabled(), { timeout: 5_000 });

    fireEvent.click(beginBtn);

    expect(onBegin).toHaveBeenCalledTimes(1);
    const config = onBegin.mock.calls[0][0] as {
      participantId: string;
      modalityOrder: string[];
      trialSequence: { trialIndex: number; scenarioId: string; load: string; scenarioType: string }[];
    };
    // Regression: participantId must be the FLIDIS string, not '1'
    expect(config.participantId).toBe('FLIDIS001');
    expect(config.modalityOrder).toEqual(modalityOrderFor(1));
    expect(config.trialSequence).toHaveLength(8);
    // First two slots are baselines in low-first order (P1 odd)
    expect(config.trialSequence[0].scenarioType).toBe('baseline');
    expect(config.trialSequence[0].load).toBe('low');
    expect(config.trialSequence[1].scenarioType).toBe('baseline');
    expect(config.trialSequence[1].load).toBe('high');
  });

  // ── Even participant yields high-first sequence (optional) ─────────

  it('entering participant 2 (even) yields high-first baseline order', async () => {
    const onBegin = vi.fn();
    render(<ConfigDialog onBegin={onBegin} />);

    const input = await screen.findByLabelText(/participant/i);
    fireEvent.change(input, { target: { value: '2' } });

    const beginBtn = await screen.findByRole('button', { name: /begin/i });
    await waitFor(() => expect(beginBtn).not.toBeDisabled(), { timeout: 5_000 });

    fireEvent.click(beginBtn);

    expect(onBegin).toHaveBeenCalledTimes(1);
    const config = onBegin.mock.calls[0][0] as {
      participantId: string;
      trialSequence: { load: string; scenarioType: string }[];
    };
    expect(config.participantId).toBe('FLIDIS002');
    // P2 is even → high-first
    expect(config.trialSequence[0].scenarioType).toBe('baseline');
    expect(config.trialSequence[0].load).toBe('high');
    expect(config.trialSequence[1].load).toBe('low');
  });
});
