import React, { useState, useCallback, useEffect, useRef } from 'react';
import { Check } from 'lucide-react';
import * as S from '../../styles';
import { ASSESSMENT_REGISTRY } from '../../assessments/registry';
import { DB } from '../../utils/db';
import type { AssessmentConfig, AssessmentType } from '../../assessments/types';

interface AssessmentOverlayProps {
  assessments:    AssessmentConfig[];
  sessionId:      string;
  onAllComplete:  () => void;
}

export const AssessmentOverlay: React.FC<AssessmentOverlayProps> = ({
  assessments,
  sessionId,
  onAllComplete,
}) => {
  const [phase, setPhase]           = useState<'complete' | 'assessing'>('complete');
  const [currentIdx, setCurrentIdx] = useState(0);
  const submittingRef               = useRef(false);

  useEffect(() => {
    const timer = setTimeout(() => setPhase('assessing'), 2500);
    return () => clearTimeout(timer);
  }, []);

  const current = assessments[currentIdx];
  const entry   = current ? ASSESSMENT_REGISTRY[current.type] : null;

  const handleComplete = useCallback(async (response: unknown, durationMs: number) => {
    if (submittingRef.current || !current) return;
    submittingRef.current = true;
    try {
      await DB.submitAssessmentResult(sessionId, {
        assessmentType: current.type as AssessmentType,
        response:       response as any,
        completedAt:    new Date().toISOString(),
        durationMs,
      });
    } catch (err) {
      // Do not stall a driven run on a transient persistence error; serverDbClient
      // already flips persistence status offline and the capture checklist flags
      // the missing assessment row for researcher follow-up.
      console.warn('[AssessmentOverlay] Failed to persist assessment result; advancing session', err);
    } finally {
      submittingRef.current = false;
    }

    const nextIdx = currentIdx + 1;
    if (nextIdx >= assessments.length) {
      onAllComplete();
    } else {
      setCurrentIdx(nextIdx);
    }
  }, [currentIdx, assessments, sessionId, current, onAllComplete]);

  if (phase === 'complete') {
    return (
      <div className={S.assessmentOverlay}>
        <div className="flex flex-col items-center gap-6 text-center px-8 max-w-sm">
          <div className="w-16 h-16 rounded-full bg-fds-success/20 border border-fds-success/50 flex items-center justify-center">
            <Check className="w-8 h-8 text-fds-success" />
          </div>
          <div className="flex flex-col gap-2">
            <h2 className="text-xl font-semibold text-fds-text">Session Complete</h2>
            <p className="text-sm text-fds-text-secondary">
              Please answer the following questions about your experience.
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (!entry) return null;

  const { Component } = entry;

  return (
    <div className={S.assessmentOverlay}>
      <div className={S.assessmentCard}>
        {assessments.length > 1 && (
          <div className="flex items-center justify-center gap-2 mb-2">
            {assessments.map((_, i) => (
              <div
                key={i}
                className={`h-1.5 rounded-full transition-all ${
                  i < currentIdx
                    ? 'w-8 bg-fds-success'
                    : i === currentIdx
                    ? 'w-8 bg-fds-accent'
                    : 'w-4 bg-fds-surface-raised'
                }`}
              />
            ))}
            <span className="text-xs text-fds-text-muted ml-2">
              {currentIdx + 1} of {assessments.length}
            </span>
          </div>
        )}

        <Component onComplete={handleComplete} />
      </div>
    </div>
  );
};
