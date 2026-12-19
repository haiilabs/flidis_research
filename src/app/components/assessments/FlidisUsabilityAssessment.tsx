import React, { useRef, useState } from 'react';
import * as S from '../../styles';
import {
  FLIDIS_USABILITY_ITEMS,
  type FlidisUsabilityResponse,
} from '../../assessments/types';
import type { AssessmentComponentProps } from '../../assessments/registry';

type LikertKeys = 'overallEase' | 'confidence' | 'useWhileFlying' | 'errorRecovery' | 'perceivedSpeed';

const INITIAL_LIKERT: Pick<FlidisUsabilityResponse, LikertKeys> = {
  overallEase:    3,
  confidence:     3,
  useWhileFlying: 3,
  errorRecovery:  3,
  perceivedSpeed: 3,
};

const LIKERT_KEYS = FLIDIS_USABILITY_ITEMS.map(item => item.key) as readonly LikertKeys[];

export interface FlidisUsabilityAssessmentProps extends AssessmentComponentProps {
  /** Full participant-facing modality name shown in the header (e.g. 'Touch Keypad'). */
  modalityLabel?: string;
  /**
   * Pre-fill from a prior submission so Back navigation preserves answers.
   * When supplied, every Likert item starts marked as already-rated.
   */
  initialResponse?: FlidisUsabilityResponse;
  /** When provided, renders a Back button beside Submit for sequence navigation. */
  onBack?: () => void;
}

export const FlidisUsabilityAssessment: React.FC<FlidisUsabilityAssessmentProps> = ({
  onComplete,
  modalityLabel,
  initialResponse,
  onBack,
}) => {
  const [values, setValues] = useState<Pick<FlidisUsabilityResponse, LikertKeys>>(() =>
    initialResponse
      ? {
          overallEase:    initialResponse.overallEase,
          confidence:     initialResponse.confidence,
          useWhileFlying: initialResponse.useWhileFlying,
          errorRecovery:  initialResponse.errorRecovery,
          perceivedSpeed: initialResponse.perceivedSpeed,
        }
      : INITIAL_LIKERT,
  );
  // A pre-filled form (Back navigation) counts every item as already rated.
  const [touched, setTouched] = useState<Set<string>>(() =>
    initialResponse ? new Set<string>(LIKERT_KEYS) : new Set<string>(),
  );
  const [likedFeatures, setLikedFeatures] = useState(initialResponse?.likedFeatures ?? '');
  const [dislikedFeatures, setDislikedFeatures] = useState(initialResponse?.dislikedFeatures ?? '');
  const startTime = useRef(Date.now());

  const handleLikert = (key: keyof typeof INITIAL_LIKERT, value: number): void => {
    setValues(prev => ({ ...prev, [key]: value }));
    setTouched(prev => new Set(prev).add(key));
  };

  const allLikertTouched = FLIDIS_USABILITY_ITEMS.every(item => touched.has(item.key));

  const handleSubmit = (): void => {
    if (!allLikertTouched) return;
    const response: FlidisUsabilityResponse = {
      ...values,
      likedFeatures: likedFeatures.trim(),
      dislikedFeatures: dislikedFeatures.trim(),
    };
    onComplete(response, Date.now() - startTime.current);
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="text-center">
        <h2 className="text-xl font-bold text-fds-text">Control-Method Usability</h2>
        {modalityLabel && (
          <p className="text-base font-bold text-fds-accent mt-1">{modalityLabel}</p>
        )}
        <p className="text-sm text-fds-text-muted mt-1">
          Rate the data-entry control method you just used.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {FLIDIS_USABILITY_ITEMS.map(item => {
          const key = item.key as keyof typeof INITIAL_LIKERT;
          const value = values[key];
          const isTouched = touched.has(item.key);
          return (
            <div key={item.key} className={S.assessmentRow}>
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold text-fds-text">{item.label}</span>
                <span className={`text-sm font-mono font-bold ${isTouched ? 'text-fds-accent' : 'text-fds-text-dim'}`}>
                  {value}
                </span>
              </div>
              <p className="text-xs text-fds-text-muted leading-relaxed">{item.prompt}</p>
              <input
                type="range"
                min={1}
                max={5}
                step={1}
                value={value}
                aria-label={item.label}
                onChange={event => handleLikert(key, Number(event.target.value))}
                className="w-full h-2 mt-1 rounded-full appearance-none cursor-pointer"
                style={{
                  background: `linear-gradient(to right, var(--fds-accent) ${(value - 1) * 25}%, var(--fds-surface-raised) ${(value - 1) * 25}%)`,
                }}
              />
              <div className="flex items-start justify-between gap-3 mt-1">
                <span className="text-[10px] font-bold text-fds-text-muted uppercase text-left max-w-[45%] leading-tight">
                  {item.low}
                </span>
                <span className="text-[10px] font-bold text-fds-text-muted uppercase text-right max-w-[45%] leading-tight">
                  {item.high}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <label className={S.assessmentRow}>
          <span className="text-sm font-bold text-fds-text">Liked features</span>
          <textarea
            aria-label="liked-features"
            value={likedFeatures}
            onChange={event => setLikedFeatures(event.target.value)}
            className="min-h-24 rounded-md border border-fds-border-subtle bg-fds-surface-base px-3 py-2 text-sm text-fds-text focus:border-fds-accent focus:outline-none"
            placeholder="Optional notes"
          />
        </label>
        <label className={S.assessmentRow}>
          <span className="text-sm font-bold text-fds-text">Disliked features</span>
          <textarea
            aria-label="disliked-features"
            value={dislikedFeatures}
            onChange={event => setDislikedFeatures(event.target.value)}
            className="min-h-24 rounded-md border border-fds-border-subtle bg-fds-surface-base px-3 py-2 text-sm text-fds-text focus:border-fds-accent focus:outline-none"
            placeholder="Optional notes"
          />
        </label>
      </div>

      <div className="flex items-center gap-3">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className="shrink-0 px-5 py-4 rounded-xl font-bold text-sm text-fds-text-secondary border border-fds-border-subtle bg-fds-surface-raised hover:border-fds-text-muted transition-colors"
          >
            Back
          </button>
        )}
        <button
          type="button"
          onClick={handleSubmit}
          disabled={!allLikertTouched}
          className={`flex-1 ${S.assessmentSubmitBtn(allLikertTouched)}`}
        >
          {allLikertTouched ? 'SUBMIT' : `Rate all ${FLIDIS_USABILITY_ITEMS.length} factors to continue`}
        </button>
      </div>
    </div>
  );
};
