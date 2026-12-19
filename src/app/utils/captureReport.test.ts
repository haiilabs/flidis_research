import { describe, expect, it } from 'vitest';
import { computeCaptureReport, type CaptureInputs } from './captureReport';

const ALL_OK: CaptureInputs = {
  trackingCount: 100, calloutCount: 3, dataEntryCount: 3,
  gazeEnabled: true, gazeSource: 'tobii', gazeLostDuringSession: false, gazeCount: 50,
  expectedAssessments: 1, assessmentResultsCount: 1,
};

describe('computeCaptureReport', () => {
  it('marks every captured source ok', () => {
    const r = computeCaptureReport(ALL_OK);
    expect(r.primaryControl.status).toBe('ok');
    expect(r.responses.status).toBe('ok');
    expect(r.gaze.status).toBe('ok');
    expect(r.assessments.status).toBe('ok');
  });

  it('marks expected-but-empty sources missing', () => {
    const r = computeCaptureReport({
      ...ALL_OK, trackingCount: 0, dataEntryCount: 0, gazeCount: 0, assessmentResultsCount: 0,
    });
    expect(r.primaryControl.status).toBe('missing');
    expect(r.responses.status).toBe('missing');
    expect(r.gaze.status).toBe('missing');
    expect(r.assessments.status).toBe('missing');
  });

  it('marks not-applicable sources na', () => {
    const r = computeCaptureReport({
      ...ALL_OK, calloutCount: 0, gazeEnabled: false, expectedAssessments: 0,
    });
    expect(r.responses.status).toBe('na');
    expect(r.gaze.status).toBe('na');
    expect(r.assessments.status).toBe('na');
    expect(r.primaryControl.status).toBe('ok');
  });

  it('marks gaze warn when captured but lost mid-session', () => {
    const r = computeCaptureReport({ ...ALL_OK, gazeLostDuringSession: true });
    expect(r.gaze.status).toBe('warn');
  });

  it('marks a source read_error when its read-error flag is set (overriding count logic)', () => {
    const r = computeCaptureReport({
      ...ALL_OK,
      trackingReadError: true,
      responsesReadError: true,
      gazeReadError: true,
      assessmentsReadError: true,
    });
    expect(r.primaryControl.status).toBe('read_error');
    expect(r.responses.status).toBe('read_error');
    expect(r.gaze.status).toBe('read_error');
    expect(r.assessments.status).toBe('read_error');
  });

  it('read_error overrides even when data would otherwise be ok', () => {
    // ALL_OK has counts > 0 for every source — read_error must still win.
    const r = computeCaptureReport({ ...ALL_OK, trackingReadError: true });
    expect(r.primaryControl.status).toBe('read_error');
    // unflagged sources are unaffected
    expect(r.responses.status).toBe('ok');
    expect(r.gaze.status).toBe('ok');
    expect(r.assessments.status).toBe('ok');
  });

  it('read_error overrides na (not-applicable) sources too', () => {
    const r = computeCaptureReport({
      ...ALL_OK, calloutCount: 0, gazeEnabled: false, expectedAssessments: 0,
      responsesReadError: true, gazeReadError: true, assessmentsReadError: true,
    });
    expect(r.responses.status).toBe('read_error');
    expect(r.gaze.status).toBe('read_error');
    expect(r.assessments.status).toBe('read_error');
  });
});
