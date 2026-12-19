import React, { useState, useRef } from 'react';
import * as S from '../../styles';
import { NASA_TLX_SUBSCALES } from '../../assessments/types';
import type { NasaTlxResponse } from '../../assessments/types';
import type { AssessmentComponentProps } from '../../assessments/registry';

const INITIAL: NasaTlxResponse = {
  mentalDemand:   50,
  physicalDemand: 50,
  temporalDemand: 50,
  performance:    50,
  effort:         50,
  frustration:    50,
};

export const NasaTlxAssessment: React.FC<AssessmentComponentProps> = ({ onComplete }) => {
  const [values, setValues] = useState<NasaTlxResponse>({ ...INITIAL });
  const [touched, setTouched] = useState<Set<string>>(new Set());
  const startTime = useRef(Date.now());

  const handleChange = (key: string, value: number) => {
    setValues(prev => ({ ...prev, [key]: value }));
    setTouched(prev => new Set(prev).add(key));
  };

  const allTouched = NASA_TLX_SUBSCALES.every(s => touched.has(s.key));

  const handleSubmit = () => {
    if (!allTouched) return;
    const durationMs = Date.now() - startTime.current;
    onComplete(values, durationMs);
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="text-center">
        <h2 className="text-xl font-bold text-fds-text">NASA Task Load Index</h2>
        <p className="text-sm text-fds-text-muted mt-1">
          Rate each factor on a scale from Low to High (or Good to Poor for Performance).
        </p>
      </div>

      <div className="grid grid-cols-2 gap-4">
        {NASA_TLX_SUBSCALES.map(subscale => {
          const val = values[subscale.key as keyof NasaTlxResponse];
          const isTouched = touched.has(subscale.key);
          return (
            <div key={subscale.key} className={S.assessmentRow}>
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold text-fds-text">{subscale.label}</span>
                <span className={`text-sm font-mono font-bold transition-colors ${
                  isTouched ? 'text-fds-accent' : 'text-fds-text-dim'
                }`}>
                  {val}
                </span>
              </div>
              <p className="text-xs text-fds-text-muted leading-relaxed">{subscale.description}</p>
              <div className="flex items-center gap-3 mt-1">
                <span className="text-[10px] font-bold text-fds-text-muted uppercase w-10 text-right shrink-0">
                  {subscale.low}
                </span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={val}
                  onChange={e => handleChange(subscale.key, Number(e.target.value))}
                  className="flex-1 h-2 rounded-full appearance-none cursor-pointer"
                  style={{
                    background: `linear-gradient(to right, var(--fds-accent) ${val}%, var(--fds-surface-raised) ${val}%)`,
                  }}
                />
                <span className="text-[10px] font-bold text-fds-text-muted uppercase w-10 shrink-0">
                  {subscale.high}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      <button
        type="button"
        onClick={handleSubmit}
        disabled={!allTouched}
        className={S.assessmentSubmitBtn(allTouched)}
      >
        {allTouched ? 'SUBMIT' : `Rate all ${NASA_TLX_SUBSCALES.length} factors to continue`}
      </button>
    </div>
  );
};
