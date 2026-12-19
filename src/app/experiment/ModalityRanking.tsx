import React, { useState } from 'react';
import * as S from '../styles';
import { studyModalityLabel } from '../components/pfd/modalities';

export interface ModalityRankingProps {
  /**
   * The modality IDs to rank (e.g. ['touch.keypad', 'voice.handsfree']).
   * Order determines the display order.
   */
  modalityIds: string[];
  /** Called on Submit with the assigned ranks — ties allowed. */
  onComplete: (ranking: { ranks: Record<string, number> }) => Promise<void> | void;
  /** When provided, renders a Back button (e.g. to return to the last modality). */
  onBack?: () => void;
}

/**
 * End-of-block cross-modality ranking screen.
 * The participant assigns a rank (1..N) to each modality; ties are allowed.
 * Submitting calls `onComplete({ ranks })` where `ranks` maps each
 * modalityId to its assigned numeric rank.
 */
export const ModalityRanking: React.FC<ModalityRankingProps> = ({
  modalityIds,
  onComplete,
  onBack,
}) => {
  const n = modalityIds.length;

  const [ranks, setRanks] = useState<Record<string, number>>(() =>
    Object.fromEntries(modalityIds.map(id => [id, 1])),
  );

  const handleChange = (id: string, value: number): void => {
    setRanks(prev => ({ ...prev, [id]: value }));
  };

  const handleSubmit = (): void => {
    onComplete({ ranks });
  };

  const rankOptions = Array.from({ length: n }, (_, i) => i + 1);

  return (
    <div className="flex flex-col gap-6 p-6">
      <div className="text-center">
        <h2 className="text-xl font-bold text-fds-text">Rank the Control Methods</h2>
        <p className="text-sm text-fds-text-muted mt-1">
          Assign a rank (1 = best) to each method. Ties are allowed.
        </p>
      </div>

      <div className="flex flex-col gap-3">
        {modalityIds.map(id => {
          const label = studyModalityLabel(id);
          return (
            <div key={id} className={S.assessmentRow + ' flex-row items-center justify-between'}>
              <span className="text-sm font-bold text-fds-text flex-1">{label}</span>
              <select
                data-testid={`rank-select-${id}`}
                aria-label={`Rank for ${label}`}
                value={ranks[id]}
                onChange={event => handleChange(id, Number(event.target.value))}
                className={S.select}
              >
                {rankOptions.map(r => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>
          );
        })}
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
          className={`flex-1 ${S.assessmentSubmitBtn(true)}`}
        >
          Submit
        </button>
      </div>
    </div>
  );
};
