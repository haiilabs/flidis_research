/**
 * Pure classification for the session-complete data-integrity checklist (4d).
 * Each input source becomes one sign: ok (✓) / missing (✗, expected-but-empty) /
 * na (—, not expected this run) / warn (⚠, captured but flagged — gaze lost) /
 * read_error (⚠ "read failed", the integrity read itself failed so the source
 * could NOT be verified — distinct from a confirmed-empty `missing`).
 * No count text — the sign is an FYI prompt for the researcher. See the 4d spec.
 */

export type CaptureStatus = 'ok' | 'missing' | 'na' | 'warn' | 'read_error';

/** Just the sign — it's an FYI prompt; no count text. */
export interface SourceCapture {
  status: CaptureStatus;
}

export interface CaptureReport {
  primaryControl: SourceCapture;
  responses:      SourceCapture;
  gaze:           SourceCapture;
  assessments:    SourceCapture;
  acknowledgedAt?: number;   // epoch ms, stamped by the caller at Confirm
}

export interface CaptureInputs {
  trackingCount: number;
  calloutCount: number;            // callouts issued → responses expected if > 0
  dataEntryCount: number;
  gazeEnabled: boolean;            // gazeSource present on the summary
  gazeSource?: 'tobii' | 'webcam';
  gazeLostDuringSession?: boolean;
  gazeCount: number;
  expectedAssessments: number;
  assessmentResultsCount: number;
  // Per-source integrity-read failure flags. When true, the source's read
  // itself failed (e.g. a transient API error), so its data could NOT be
  // verified → status is `read_error`, overriding the count-based logic. The
  // counts are then meaningless (the read returned nothing because it threw,
  // not because the source is empty). Absent/false → behaviour unchanged.
  trackingReadError?: boolean;
  /** True if EITHER the dataEntries OR the taskIntervals read failed. */
  responsesReadError?: boolean;
  gazeReadError?: boolean;
  assessmentsReadError?: boolean;
}

export function computeCaptureReport(i: CaptureInputs): CaptureReport {
  const primaryControl: SourceCapture = {
    status: i.trackingReadError
      ? 'read_error'
      : i.trackingCount > 0 ? 'ok' : 'missing',
  };
  const responses: SourceCapture = {
    status: i.responsesReadError
      ? 'read_error'
      : i.calloutCount === 0 ? 'na' : (i.dataEntryCount > 0 ? 'ok' : 'missing'),
  };
  const gaze: SourceCapture = {
    status: i.gazeReadError
      ? 'read_error'
      : !i.gazeEnabled
        ? 'na'
        : i.gazeCount === 0
          ? 'missing'
          : i.gazeLostDuringSession
            ? 'warn'
            : 'ok',
  };
  const assessments: SourceCapture = {
    status: i.assessmentsReadError
      ? 'read_error'
      : i.expectedAssessments === 0
        ? 'na'
        : (i.assessmentResultsCount >= i.expectedAssessments ? 'ok' : 'missing'),
  };
  return { primaryControl, responses, gaze, assessments };
}
