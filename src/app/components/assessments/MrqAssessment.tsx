import React, { useRef, useState } from 'react';
import * as S from '../../styles';
import { MRQ_ITEMS, MRQ_SCALE, type MrqResponse } from '../../assessments/types';
import type { AssessmentComponentProps } from '../../assessments/registry';

type MrqKey = (typeof MRQ_ITEMS)[number]['key'];

const INITIAL: Record<MrqKey, number | null> =
  Object.fromEntries(MRQ_ITEMS.map(i => [i.key, null])) as Record<MrqKey, number | null>;

export const MrqAssessment: React.FC<AssessmentComponentProps> = ({ onComplete }) => {
  const [values, setValues] = useState<Record<MrqKey, number | null>>(INITIAL);
  const startTime = useRef(Date.now());

  const setRating = (key: MrqKey, value: number): void => {
    setValues(prev => ({ ...prev, [key]: value }));
  };

  const allRated = MRQ_ITEMS.every(i => values[i.key] !== null);

  const handleSubmit = (): void => {
    if (!allRated) return;
    const response = Object.fromEntries(
      MRQ_ITEMS.map(i => [i.key, values[i.key] as number]),
    ) as unknown as MrqResponse;
    onComplete(response, Date.now() - startTime.current);
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="text-center">
        <h2 className="text-xl font-bold text-fds-text">Multiple Resources Questionnaire</h2>
        <p className="text-sm text-fds-text-muted mt-1">
          Rate how much the task you just completed used each mental process.
        </p>
      </div>

      <div className="rounded-md border border-fds-border-subtle bg-fds-surface-base px-4 py-3 text-xs text-fds-text-muted leading-relaxed">
        <p className="mb-2">
          <span className="font-bold text-fds-text">All parts</span> of a process
          description must apply for you to rate it above zero — recognising figures
          by sight, for example, is not a use of touch.
        </p>
        <p>
          Judge the task{' '}
          <span className="font-bold text-fds-text">as a whole, averaged</span> over
          the time you performed it — not the single hardest moment.
        </p>
      </div>

      <div className="flex flex-col gap-3">
        {MRQ_ITEMS.map(item => (
          <div key={item.key} className={S.assessmentRow}>
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-sm font-bold text-fds-text">{item.label}</span>
              <span className="text-[10px] uppercase font-bold text-fds-text-dim">{item.resourceClass}</span>
            </div>
            <p className="text-xs text-fds-text-muted leading-relaxed">{item.definition}</p>
            <div className="flex items-stretch gap-2 mt-1" role="radiogroup" aria-label={item.label}>
              {MRQ_SCALE.map(step => {
                const selected = values[item.key] === step.value;
                return (
                  <button
                    key={step.value}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    aria-label={`${item.label} — ${step.label}`}
                    onClick={() => setRating(item.key, step.value)}
                    className={`flex-1 flex flex-col items-center gap-0.5 rounded-md border px-2 py-1.5 transition-colors ${
                      selected
                        ? 'border-fds-accent bg-fds-accent/15 text-fds-accent font-bold'
                        : 'border-fds-border-subtle bg-fds-surface-raised text-fds-text-muted hover:border-fds-accent/50'
                    }`}
                  >
                    <span className="font-mono font-bold text-sm">{step.value}</span>
                    <span className="text-[10px] uppercase leading-tight text-center">{step.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      <button
        type="button"
        onClick={handleSubmit}
        disabled={!allRated}
        className={S.assessmentSubmitBtn(allRated)}
      >
        {allRated ? 'SUBMIT' : `Rate all ${MRQ_ITEMS.length} processes to continue`}
      </button>
    </div>
  );
};
