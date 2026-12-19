import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { resolveSessionType, SessionBar } from './SessionBar';
import type { Scenario } from '../../scenarios';

afterEach(cleanup);

describe('resolveSessionType', () => {
  const practice: Scenario = {
    id: 'p1', name: 'Practice 1', scenarioType: 'practice',
    task_duration: 60, events: [],
  };
  const experiment: Scenario = {
    id: 'e1', name: 'Experiment 1', scenarioType: 'experiment',
    task_duration: 120, events: [],
  };

  it('falls back to "experiment" when no scenarioId is selected', () => {
    expect(resolveSessionType(null, [practice, experiment])).toBe('experiment');
    expect(resolveSessionType({}, [practice, experiment])).toBe('experiment');
  });

  it('returns the matched scenario type when scenarioId is set', () => {
    expect(resolveSessionType({ scenarioId: 'p1' }, [practice, experiment])).toBe('practice');
    expect(resolveSessionType({ scenarioId: 'e1' }, [practice, experiment])).toBe('experiment');
  });

  it('falls back to "experiment" when the id is unknown', () => {
    expect(resolveSessionType({ scenarioId: 'missing' }, [practice])).toBe('experiment');
  });
});

describe('SessionBar (empty scenarios)', () => {
  it('renders the "No scenarios" placeholder when none are available', () => {
    render(
      <SessionBar
        sessionConfig={{}}
        onChange={vi.fn()}
        availableScenarios={[]}
        timeElapsed={0}
        isRunning={false}
        outcome={null}
        onStart={vi.fn()}
        onAbandon={vi.fn()}
      />,
    );
    expect(screen.getByText(/No scenarios available/i)).toBeInTheDocument();
  });

  it('formats the timer as MM:SS', () => {
    render(
      <SessionBar
        sessionConfig={{}}
        onChange={vi.fn()}
        availableScenarios={[]}
        timeElapsed={75}
        isRunning={false}
        outcome={null}
        onStart={vi.fn()}
        onAbandon={vi.fn()}
      />,
    );
    expect(screen.getByText('01:15')).toBeInTheDocument();
  });
});

const base = {
  sessionConfig: { scenarioId: undefined, participantId: '' },
  onChange: vi.fn(),
  availableScenarios: [],
  timeElapsed: 0,
  isRunning: false,
  outcome: null,
  onStart: vi.fn(),
  onAbandon: vi.fn(),
  onGazeToggle: vi.fn(),
};

describe('SessionBar gaze pill', () => {
  it('shows the Tobii icon + a green dot when source is tobii and connected', () => {
    render(<SessionBar {...base} gazeRunning gazeSource="tobii" gazeHealth="connected" />);
    const pill = screen.getByLabelText('toggle-eye-tracking');
    expect(pill.querySelector('svg')).not.toBeNull();
    expect(pill.querySelector('[data-gaze-dot="connected"]')).not.toBeNull();
  });

  it('shows a red dot when health is lost', () => {
    render(<SessionBar {...base} gazeRunning gazeSource="tobii" gazeHealth="lost" />);
    const pill = screen.getByLabelText('toggle-eye-tracking');
    expect(pill.querySelector('[data-gaze-dot="lost"]')).not.toBeNull();
  });

  it('renders no dot when gaze is off (no source)', () => {
    render(<SessionBar {...base} gazeRunning={false} gazeSource={null} gazeHealth={null} />);
    const pill = screen.getByLabelText('toggle-eye-tracking');
    expect(pill.querySelector('[data-gaze-dot]')).toBeNull();
  });
});

describe('SessionBar bench-telemetry pill', () => {
  it('renders the BENCH REC pill when benchTelemetryOn is true', () => {
    render(<SessionBar {...base} benchTelemetryOn />);
    expect(screen.getByText('BENCH REC')).toBeInTheDocument();
  });

  it('renders nothing when benchTelemetryOn is false', () => {
    render(<SessionBar {...base} benchTelemetryOn={false} />);
    expect(screen.queryByText('BENCH REC')).toBeNull();
  });

  it('renders nothing when benchTelemetryOn is absent', () => {
    render(<SessionBar {...base} />);
    expect(screen.queryByText('BENCH REC')).toBeNull();
  });
});

describe('SessionBar participant-mode toggle', () => {
  it('reflects participantMode via aria-pressed and fires the callback', () => {
    const onToggle = vi.fn();
    const { rerender } = render(
      <SessionBar {...base} participantMode={false} onParticipantModeToggle={onToggle} />,
    );
    const toggle = screen.getByLabelText('toggle-participant-mode');
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(toggle);
    expect(onToggle).toHaveBeenCalledTimes(1);
    rerender(<SessionBar {...base} participantMode onParticipantModeToggle={onToggle} />);
    expect(screen.getByLabelText('toggle-participant-mode').getAttribute('aria-pressed')).toBe('true');
  });

  it('no longer renders a launch-participant control', () => {
    render(<SessionBar {...base} participantMode={false} onParticipantModeToggle={vi.fn()} />);
    expect(screen.queryByLabelText('launch-participant-window')).toBeNull();
  });
});
