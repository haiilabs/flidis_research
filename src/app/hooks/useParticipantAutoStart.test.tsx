import React from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import type { Scenario } from '../scenarios';
import type { SessionConfig } from '../components/pfd/SessionBar';
import { useParticipantAutoStart } from './useParticipantAutoStart';

const SCENARIOS: Scenario[] = [
  {
    id: 'scenario-1',
    name: 'Scenario 1',
    scenarioType: 'practice',
    task_duration: 60,
    events: [],
  },
];

function wrapperFor(url: string): React.FC<{ children: React.ReactNode }> {
  return ({ children }) => (
    <MemoryRouter initialEntries={[url]}>
      {children}
    </MemoryRouter>
  );
}

describe('useParticipantAutoStart', () => {
  it('seeds scenario, session, and participant id from URL params', async () => {
    const setSessionConfig = vi.fn<(config: SessionConfig) => void>();
    const sessionIdRef = { current: null as string | null };

    renderHook(
      () => useParticipantAutoStart({
        scenarios: SCENARIOS,
        sessionIdRef,
        setSessionConfig,
      }),
      {
        wrapper: wrapperFor('/pfd/touch.keypad?scenario=scenario-1&session=session-1&pid=P01'),
      },
    );

    await waitFor(() => {
      expect(setSessionConfig).toHaveBeenCalledWith({
        scenarioId:     'scenario-1',
        participantId: 'P01',
      });
    });
    expect(sessionIdRef.current).toBe('session-1');
  });

  it('omits participant id when the pid param is absent or blank', async () => {
    const setSessionConfig = vi.fn<(config: SessionConfig) => void>();
    const sessionIdRef = { current: null as string | null };

    renderHook(
      () => useParticipantAutoStart({
        scenarios: SCENARIOS,
        sessionIdRef,
        setSessionConfig,
      }),
      {
        wrapper: wrapperFor('/pfd/touch.keypad?scenario=scenario-1&pid=%20%20'),
      },
    );

    await waitFor(() => {
      expect(setSessionConfig).toHaveBeenCalledWith({ scenarioId: 'scenario-1' });
    });
    expect(sessionIdRef.current).toBeNull();
  });
});
