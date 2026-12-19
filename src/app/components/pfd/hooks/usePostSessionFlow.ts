import { useCallback, useRef, useState } from 'react';
import { DB } from '../../../utils/db';
import { computeCaptureReport, type CaptureReport } from '../../../utils/captureReport';
import { persistCaptureReport } from '../../../utils/persistCaptureReport';
import type { AssessmentConfig } from '../../../assessments/types';
import type { GazeSource } from '../../../utils/gaze/gazeSource';

export interface PostSessionCtx {
  sessionId: string;
  gazeSource: GazeSource | null;
  gazeLost: boolean;
  expectedAssessments: number;
  hasAssessments: boolean;
  assessments: AssessmentConfig[];
}

export interface PostSessionFlow {
  showAssessments: boolean;
  assessmentSessionId: string | null;
  assessmentConfigs: AssessmentConfig[];
  checklist: { report: CaptureReport; sessionId: string } | null;
  dismissChecklist: () => void;
  startPostSession: (ctx: PostSessionCtx) => void;
  onAssessmentsComplete: () => void;
}

export function usePostSessionFlow(): PostSessionFlow {
  // ── Post-task assessments ─────────────────────────────────────────────────
  const [showAssessments, setShowAssessments]         = useState(false);
  const [assessmentSessionId, setAssessmentSessionId] = useState<string | null>(null);
  const [assessmentConfigs, setAssessmentConfigs]     = useState<AssessmentConfig[]>([]);

  // 4d session-complete checklist: { report, sessionId } once computed; the
  // completion context is captured at outcome time (before reset clears state).
  const [checklist, setChecklist] = useState<{ report: CaptureReport; sessionId: string } | null>(null);
  const completedCtxRef = useRef<{ sessionId: string; gazeSource: GazeSource | null; gazeLost: boolean; expectedAssessments: number } | null>(null);

  const runCaptureChecklist = useCallback(async (): Promise<void> => {
    const ctx = completedCtxRef.current;
    completedCtxRef.current = null;   // consume once — never re-run against a stale session
    if (!ctx) return;
    try {
      // STRICT reads under allSettled: a rejected read is a verification
      // FAILURE (the integrity read itself broke), not a confirmed-empty
      // source. We tag that source `read_error` rather than silently
      // persisting it as `missing` (✗ "no data") — a different research state.
      const [tracking, entries, intervals, gaze, assessmentResults] = await Promise.allSettled([
        DB.getTrackingSamples(ctx.sessionId, { strict: true }),
        DB.getDataEntries(ctx.sessionId, { strict: true }),
        DB.getTaskIntervals(ctx.sessionId, { strict: true }),
        DB.getGazeSamples(ctx.sessionId, { strict: true }),
        DB.getAssessmentResults(ctx.sessionId, { strict: true }),
      ]);
      const trackingCount = tracking.status === 'fulfilled' ? tracking.value.length : 0;
      const entryCount    = entries.status === 'fulfilled' ? entries.value.length : 0;
      const calloutCount  = intervals.status === 'fulfilled'
        ? intervals.value.filter(e => e.eventType === 'callout_issued').length : 0;
      const gazeCount     = gaze.status === 'fulfilled' ? gaze.value.length : 0;
      const assessmentCount = assessmentResults.status === 'fulfilled' ? assessmentResults.value.length : 0;
      // The "responses" source aggregates two reads (dataEntries + taskIntervals);
      // if EITHER failed, the source could not be verified.
      const responsesReadError = entries.status === 'rejected' || intervals.status === 'rejected';
      const report = computeCaptureReport({
        trackingCount,
        calloutCount,
        dataEntryCount: entryCount,
        gazeEnabled: ctx.gazeSource != null,
        gazeSource: ctx.gazeSource ?? undefined,
        gazeLostDuringSession: ctx.gazeLost,
        gazeCount,
        expectedAssessments: ctx.expectedAssessments,
        assessmentResultsCount: assessmentCount,
        trackingReadError: tracking.status === 'rejected',
        responsesReadError,
        gazeReadError: gaze.status === 'rejected',
        assessmentsReadError: assessmentResults.status === 'rejected',
      });
      await persistCaptureReport(ctx.sessionId, report);
      setChecklist({ report, sessionId: ctx.sessionId });
    } catch (err) {
      console.warn('[4d] capture checklist failed', err);
    }
  }, []);

  // Called by the finalise effect (or Task 4's lifecycle hook) after fullReset()
  // resolves — only for completed sessions. Stashes the completion context for
  // runCaptureChecklist, then either opens the assessment overlay or runs the
  // checklist directly (when there are no assessments to show).
  const startPostSession = useCallback((ctx: PostSessionCtx) => {
    completedCtxRef.current = {
      sessionId:           ctx.sessionId,
      gazeSource:          ctx.gazeSource,
      gazeLost:            ctx.gazeLost,
      expectedAssessments: ctx.expectedAssessments,
    };
    if (ctx.hasAssessments) {
      setAssessmentSessionId(ctx.sessionId);
      setAssessmentConfigs(ctx.assessments);
      setShowAssessments(true);
    } else {
      void runCaptureChecklist();
    }
  }, [runCaptureChecklist]);

  // Called by AssessmentOverlay's onAllComplete after all assessments are
  // submitted — closes the overlay and runs the data-integrity checklist.
  const onAssessmentsComplete = useCallback(() => {
    setShowAssessments(false);
    setAssessmentSessionId(null);
    setAssessmentConfigs([]);
    void runCaptureChecklist();
  }, [runCaptureChecklist]);

  // Called by SessionCompleteChecklist's onConfirm — persists the acknowledgement
  // timestamp and dismisses the dialog.
  const dismissChecklist = useCallback(() => {
    if (!checklist) return;
    void persistCaptureReport(checklist.sessionId, { ...checklist.report, acknowledgedAt: Date.now() });
    setChecklist(null);
  }, [checklist]);

  return {
    showAssessments,
    assessmentSessionId,
    assessmentConfigs,
    checklist,
    dismissChecklist,
    startPostSession,
    onAssessmentsComplete,
  };
}
