import React, { useState, useRef } from 'react';
import * as S from '../../styles';
import { SUS_QUESTIONS, computeSusScore } from '../../assessments/types';
import type { SusResponse } from '../../assessments/types';
import type { AssessmentComponentProps } from '../../assessments/registry';

const LIKERT_LABELS = ['Strongly Disagree', 'Disagree', 'Neutral', 'Agree', 'Strongly Agree'];

export const SusAssessment: React.FC<AssessmentComponentProps> = ({ onComplete }) => {
  const [answers, setAnswers] = useState<(number | null)[]>(Array(10).fill(null));
  const startTime = useRef(Date.now());

  const handleSelect = (qIdx: number, value: number) => {
    setAnswers(prev => {
      const next = [...prev];
      next[qIdx] = value;
      return next;
    });
  };

  const allAnswered = answers.every(a => a !== null);

  const handleSubmit = () => {
    if (!allAnswered) return;
    const durationMs = Date.now() - startTime.current;
    const responses = answers as number[];
    const score = computeSusScore(responses);

    const result: SusResponse = {
      q1: responses[0], q2: responses[1], q3: responses[2], q4: responses[3],
      q5: responses[4], q6: responses[5], q7: responses[6], q8: responses[7],
      q9: responses[8], q10: responses[9],
      score,
    };
    onComplete(result, durationMs);
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="text-center">
        <h2 className="text-xl font-bold text-fds-text">System Usability Scale</h2>
        <p className="text-sm text-fds-text-muted mt-1">
          Please rate your level of agreement with each statement.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-4">
        {SUS_QUESTIONS.map((question, qIdx) => {
          const selected = answers[qIdx];
          return (
            <div key={qIdx} className={S.assessmentRow}>
              <p className="text-sm text-fds-text leading-relaxed">
                <span className="text-fds-text-muted font-bold mr-2">{qIdx + 1}.</span>
                {question}
              </p>
              <div className="flex items-center justify-between gap-1 mt-2">
                {LIKERT_LABELS.map((label, lIdx) => {
                  const value = lIdx + 1;
                  const isSelected = selected === value;
                  return (
                    <button
                      key={value}
                      type="button"
                      onClick={() => handleSelect(qIdx, value)}
                      className="flex flex-col items-center gap-1.5 flex-1 group"
                    >
                      <div className={`w-10 h-10 rounded-full border-2 font-bold text-sm transition-all flex items-center justify-center ${
                        isSelected
                          ? 'bg-fds-accent-strong border-fds-accent text-white shadow-fds-accent-glow'
                          : 'bg-fds-surface border-fds-border text-fds-text-dim hover:border-fds-text-muted hover:text-fds-text-secondary group-hover:bg-fds-surface-raised'
                      }`}>
                        {value}
                      </div>
                      <span className="text-[9px] text-fds-text-dim text-center leading-tight hidden sm:block">
                        {label}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      <button
        type="button"
        onClick={handleSubmit}
        disabled={!allAnswered}
        className={S.assessmentSubmitBtn(allAnswered)}
      >
        {allAnswered ? 'SUBMIT' : `Answer all ${SUS_QUESTIONS.length} questions to continue`}
      </button>
    </div>
  );
};
