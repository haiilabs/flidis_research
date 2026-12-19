import React, { useRef, useState } from 'react';
import {
  FlidisUsabilityAssessment,
} from '../components/assessments/FlidisUsabilityAssessment';
import type { FlidisUsabilityResponse } from '../assessments/types';
import { studyModalityLabel } from '../components/pfd/modalities';
import { ModalityRanking } from './ModalityRanking';

export interface EndBlockUsabilityProps {
  /** The 3 modality IDs to rate, in order. */
  modalityOrder: string[];
  /** Called once per modality with its FINAL usability response (see below). */
  onUsabilityForModality: (
    modalityId: string,
    response: unknown,
    durationMs: number,
  ) => Promise<void>;
  /** Called after the cross-modality ranking completes. */
  onComplete: (ranking: { ranks: Record<string, number> }) => Promise<void> | void;
}

interface StoredResponse {
  response:   FlidisUsabilityResponse;
  durationMs: number;
}

/**
 * End-of-block flow: render FlidisUsabilityAssessment once per modality
 * (in modalityOrder), then render ModalityRanking.
 *
 * State machine:
 *   index 0..N-1  → usability pass for modalityOrder[index]
 *   index N       → ranking screen
 *
 * Back navigation: the participant can step back to any earlier modality (or
 * back to the last modality from the ranking screen) to fix an answer. Answers
 * are held in local state and pre-filled on return, so nothing is lost.
 *
 * Persistence is DEFERRED to the very end (ranking submit): `onUsabilityForModality`
 * is called once per modality, in order, when the ranking is submitted. This is
 * deliberate — the assessment store is append-only, so persisting on every
 * forward step would write duplicate rows when a participant edits via Back, and
 * the stale row would win on read. One write per modality, with final values.
 *
 * Retries: if the submit fails part-way (a write rejects, or `onComplete`
 * throws, e.g. the completeness check), the next submit skips every modality
 * already written and writes only the rest. Re-writing them would leave two
 * rows per modality, which the completeness check (exactly one) rejects for
 * good. Once any rating is written, Back is disabled: an edit could no longer
 * be saved without a duplicate row.
 */
export const EndBlockUsability: React.FC<EndBlockUsabilityProps> = ({
  modalityOrder,
  onUsabilityForModality,
  onComplete,
}) => {
  const [index, setIndex] = useState(0);
  const [responses, setResponses] = useState<Record<string, StoredResponse>>({});
  const [isFlushing, setIsFlushing] = useState(false);
  const [flushError, setFlushError] = useState<string | null>(null);
  // Modalities whose rating has been written. A ref, not state, so a retry
  // in the same tick of a failed submit still sees every write that landed.
  const flushedRef = useRef<Set<string>>(new Set());
  const [anyFlushed, setAnyFlushed] = useState(false);

  // ── Ranking phase ───────────────────────────────────────────────────────────
  if (index >= modalityOrder.length) {
    const handleRankingComplete = async (ranking: { ranks: Record<string, number> }): Promise<void> => {
      if (isFlushing) return;
      setFlushError(null);
      setIsFlushing(true);
      try {
        // Flush each modality's FINAL response once, in modalityOrder, skipping
        // any already written by an earlier attempt, then finish.
        for (const id of modalityOrder) {
          if (flushedRef.current.has(id)) continue;
          const stored = responses[id];
          if (!stored) throw new Error(`Missing FLIDIS-Usability response for ${studyModalityLabel(id)}.`);
          await onUsabilityForModality(id, stored.response, stored.durationMs);
          flushedRef.current.add(id);
          setAnyFlushed(true);
        }
        await onComplete(ranking);
      } catch (err) {
        setFlushError(err instanceof Error ? err.message : 'Could not save all FLIDIS-Usability responses.');
      } finally {
        setIsFlushing(false);
      }
    };
    return (
      <div className="flex flex-col gap-4">
        {flushError && (
          <div role="alert" className="rounded-md border border-fds-error/60 bg-fds-error/10 p-3 text-sm text-fds-error">
            {flushError}
          </div>
        )}
        {isFlushing && (
          <p className="text-sm text-fds-text-muted">Saving usability ratings...</p>
        )}
        <div className={isFlushing ? 'pointer-events-none opacity-60' : undefined}>
          <ModalityRanking
            modalityIds={modalityOrder}
            onComplete={handleRankingComplete}
            onBack={anyFlushed ? undefined : () => { if (!isFlushing) setIndex(modalityOrder.length - 1); }}
          />
        </div>
      </div>
    );
  }

  // ── Usability pass ──────────────────────────────────────────────────────────
  const currentModalityId = modalityOrder[index];
  const label = studyModalityLabel(currentModalityId);

  const handleUsabilityComplete = (response: unknown, durationMs: number): void => {
    setResponses(prev => ({
      ...prev,
      [currentModalityId]: { response: response as FlidisUsabilityResponse, durationMs },
    }));
    setIndex(prev => prev + 1);
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="text-center">
        <p className="text-sm font-semibold text-fds-text-muted uppercase tracking-wide">
          Rating modality {index + 1} of {modalityOrder.length}
        </p>
      </div>
      <FlidisUsabilityAssessment
        key={currentModalityId}
        modalityLabel={label}
        initialResponse={responses[currentModalityId]?.response}
        onComplete={handleUsabilityComplete}
        onBack={index > 0 ? () => setIndex(prev => prev - 1) : undefined}
      />
    </div>
  );
};
