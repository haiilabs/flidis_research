/**
 * Integration tests for /results/participants/:pid. Seeds sessions into a
 * fresh IndexedDB, renders the routed page, and asserts the matrix +
 * comparison strip surface the right user-visible content end-to-end.
 *
 * Adaptation note: DB.createSession does NOT accept an `{ id, createdAt }`
 * override; the plan's template assumed it did. We use the returned
 * sessionId and let the DB stamp createdAt naturally. Tests assert on
 * textual content (which is the load-bearing part), not on timestamps.
 */

import React from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';

import { DB } from '../utils/db';
import { ParticipantSummaryPage } from './ParticipantSummaryPage';

function freshDbName(label: string): string {
  return `flidis-participant-summary-test-${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

async function seedSession(opts: {
  interactionStyle: 'keypad' | 'physical-keypad' | 'hands-free';
  disturbancePreset: 'low' | 'high';
  participantId: string;
  rmseMean: number;
}): Promise<string> {
  const id = await DB.createSession({
    sessionType: 'experiment',
    interactionStyle: opts.interactionStyle,
    scenarioName: `scn-${opts.interactionStyle}-${opts.disturbancePreset}`,
    participantId: opts.participantId,
    disturbancePreset: opts.disturbancePreset,
  });
  await DB.finaliseSession(id, {
    endedAt: new Date(),
    durationS: 240,
    outcome: 'completed',
    rmseMean: opts.rmseMean,
  });
  return id;
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/results/participants/:pid" element={<ParticipantSummaryPage />} />
        <Route path="/results/:sessionId" element={<div>SESSION DRILLDOWN</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('ParticipantSummaryPage', () => {
  beforeEach(async () => {
    await DB._resetForTests({ name: freshDbName('page') });
  });

  it('renders the 3×2 matrix with cells populated from a 6-session participant', async () => {
    const styles = ['keypad', 'physical-keypad', 'hands-free'] as const;
    const loads  = ['low', 'high'] as const;
    let idx = 0;
    for (const style of styles) {
      for (const load of loads) {
        idx += 1;
        await seedSession({
          interactionStyle: style,
          disturbancePreset: load,
          participantId: 'P01',
          rmseMean: 0.5 + idx * 0.1,
        });
      }
    }
    await DB.flushTracking();

    const { container } = renderAt('/results/participants/P01');
    await waitFor(() => expect(container.textContent).toContain('Modality × Load'));

    // Modality labels come from MODALITY_REGISTRY (touch.keypad → 'Keypad',
    // physical.joystick.keypad → 'Joystick', voice.handsfree → 'Hands-Free').
    expect(container.textContent).toContain('Keypad');
    expect(container.textContent).toContain('Joystick');
    expect(container.textContent).toContain('Hands-Free');
    expect(container.textContent).toContain('6 sessions');
    expect(container.textContent).toContain('6 completed');
  });

  it('renders a placeholder for empty cells', async () => {
    await seedSession({
      interactionStyle: 'keypad',
      disturbancePreset: 'low',
      participantId: 'P02',
      rmseMean: 0.7,
    });
    await DB.flushTracking();

    const { container } = renderAt('/results/participants/P02');
    await waitFor(() => expect(container.textContent).toContain('Modality × Load'));
    expect(container.textContent).toContain('No session');
  });

  it('renders an empty-state when the participant has no sessions', async () => {
    const { container } = renderAt('/results/participants/P99');
    await waitFor(() => expect(container.textContent).toContain('No sessions recorded'));
  });

  it('comparison strip exposes the metric picker and defaults to RMSE', async () => {
    await seedSession({
      interactionStyle: 'keypad',
      disturbancePreset: 'low',
      participantId: 'P03',
      rmseMean: 0.5,
    });
    await seedSession({
      interactionStyle: 'keypad',
      disturbancePreset: 'high',
      participantId: 'P03',
      rmseMean: 1.1,
    });
    await DB.flushTracking();

    const { container, getByLabelText } = renderAt('/results/participants/P03');
    await waitFor(() => expect(container.textContent).toContain('Comparison'));

    const select = getByLabelText('comparison metric') as HTMLSelectElement;
    expect(select.value).toBe('rmseMean');
    // Switch to NASA-TLX and confirm the chart re-renders without crashing.
    fireEvent.change(select, { target: { value: 'tlxOverall' } });
    expect(container.textContent).toContain('NASA-TLX overall');
  });
});
