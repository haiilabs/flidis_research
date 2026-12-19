import { afterEach, describe, expect, it, vi } from 'vitest';
import { persistCaptureReport } from './persistCaptureReport';
import { DB } from './db';
import type { CaptureReport } from './captureReport';

const REPORT: CaptureReport = {
  primaryControl: { status: 'ok' }, responses: { status: 'na' },
  gaze: { status: 'warn' }, assessments: { status: 'ok' },
};

afterEach(() => vi.restoreAllMocks());

describe('persistCaptureReport', () => {
  it('merges the report onto the existing summary, preserving other fields', async () => {
    const existingSummary = { endedAt: new Date(), durationS: 60, outcome: 'completed' as const, rmseMean: 1.2 };
    vi.spyOn(DB, 'getSession').mockResolvedValue({ id: 's1', summary: existingSummary } as never);
    const finalise = vi.spyOn(DB, 'finaliseSession').mockResolvedValue(undefined as never);

    await persistCaptureReport('s1', REPORT);

    expect(finalise).toHaveBeenCalledWith('s1', { ...existingSummary, captureReport: REPORT });
  });

  it('no-ops when the session row or summary is absent', async () => {
    vi.spyOn(DB, 'getSession').mockResolvedValue(undefined as never);
    const finalise = vi.spyOn(DB, 'finaliseSession').mockResolvedValue(undefined as never);
    await persistCaptureReport('missing', REPORT);
    expect(finalise).not.toHaveBeenCalled();
  });
});
