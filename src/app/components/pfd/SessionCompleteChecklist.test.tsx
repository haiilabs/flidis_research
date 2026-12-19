import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { SessionCompleteChecklist } from './SessionCompleteChecklist';
import type { CaptureReport } from '../../utils/captureReport';

afterEach(cleanup);

const REPORT: CaptureReport = {
  primaryControl: { status: 'ok' },
  responses:      { status: 'na' },
  gaze:           { status: 'warn' },
  assessments:    { status: 'missing' },
};

describe('SessionCompleteChecklist', () => {
  it('renders a sign per source and a "check the flagged inputs" banner when any is missing/warn', () => {
    render(<SessionCompleteChecklist report={REPORT} onConfirm={vi.fn()} />);
    expect(screen.getByText(/session complete — data check/i)).toBeTruthy();
    expect(screen.getByText(/check the flagged inputs/i)).toBeTruthy();
    expect(screen.getByRole('img', { name: 'captured' })).toBeTruthy();
    expect(screen.getByRole('img', { name: 'not applicable' })).toBeTruthy();
    expect(screen.getByRole('img', { name: 'check' })).toBeTruthy();
    expect(screen.getByRole('img', { name: 'no data' })).toBeTruthy();
  });

  it('shows the all-captured banner when no source is missing/warn', () => {
    render(<SessionCompleteChecklist
      report={{ primaryControl: { status: 'ok' }, responses: { status: 'ok' }, gaze: { status: 'na' }, assessments: { status: 'ok' } }}
      onConfirm={vi.fn()} />);
    expect(screen.getByText(/all expected inputs captured/i)).toBeTruthy();
  });

  it('renders a distinct "read failed" sign for read_error and flags the banner', () => {
    render(<SessionCompleteChecklist
      report={{
        primaryControl: { status: 'read_error' },
        responses:      { status: 'ok' },
        gaze:           { status: 'na' },
        assessments:    { status: 'ok' },
      }}
      onConfirm={vi.fn()} />);
    // A read_error must NOT show as "no data" (✗ missing) — it gets its own sign.
    expect(screen.getByRole('img', { name: /read failed — could not verify/i })).toBeTruthy();
    expect(screen.queryByRole('img', { name: 'no data' })).toBeNull();
    // It still flags the banner so the researcher re-checks.
    expect(screen.getByText(/check the flagged inputs/i)).toBeTruthy();
  });

  it('Confirm calls onConfirm', () => {
    const onConfirm = vi.fn();
    render(<SessionCompleteChecklist report={REPORT} onConfirm={onConfirm} />);
    fireEvent.click(screen.getByRole('button', { name: /confirm/i }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});
