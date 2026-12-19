import React, { useState } from 'react';
import * as S from '../styles';

export interface IntermissionProps {
  trialNumber: number;
  totalTrials: number;
  onBegin: () => void;
  disabled?: boolean;
  /**
   * When provided, render a run-level "Abandon experiment" affordance (with a
   * two-step inline confirm). Abandoning marks the run abandoned; already-
   * completed trials stay persisted. Omit to hide the affordance entirely.
   */
  onAbandon?: () => void;
}

/**
 * Between-trial intermission screen.
 * Shown to the participant before each trial begins; the runner passes
 * `disabled` while persistence is offline to prevent the trial from starting.
 */
export const Intermission: React.FC<IntermissionProps> = ({
  trialNumber,
  totalTrials,
  onBegin,
  disabled = false,
  onAbandon,
}) => {
  const [confirming, setConfirming] = useState(false);

  return (
    <div className="flex flex-col items-center justify-center gap-8 p-8 text-center">
      <div className="flex flex-col gap-2">
        <p className={S.label}>Experiment</p>
        <h2 className="text-2xl font-bold text-fds-text">
          Ready to begin trial {trialNumber} of {totalTrials}?
        </h2>
      </div>

      {disabled && (
        <p className="text-sm text-fds-text-muted">
          Waiting for data persistence to come online…
        </p>
      )}

      <button
        type="button"
        onClick={disabled ? undefined : onBegin}
        disabled={disabled}
        className={S.assessmentSubmitBtn(!disabled) + ' max-w-xs w-full'}
      >
        Begin
      </button>

      {onAbandon && (
        confirming ? (
          <div className="flex flex-col items-center gap-3">
            <p className="text-sm text-fds-text-muted">
              Abandon this experiment run? Completed trials stay saved; the run is marked abandoned.
            </p>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => { setConfirming(false); onAbandon(); }}
                className="px-4 py-2 rounded-md border border-fds-error/60 text-fds-error text-sm font-semibold hover:bg-fds-error/10"
              >
                Confirm abandon
              </button>
              <button
                type="button"
                onClick={() => setConfirming(false)}
                className="px-4 py-2 rounded-md border border-fds-border text-fds-text-muted text-sm font-semibold hover:text-fds-text"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setConfirming(true)}
            className="text-sm font-semibold text-fds-text-muted hover:text-fds-error underline underline-offset-4"
          >
            Abandon experiment
          </button>
        )
      )}
    </div>
  );
};
