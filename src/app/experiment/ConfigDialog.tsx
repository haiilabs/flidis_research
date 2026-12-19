/**
 * ConfigDialog — the experiment runner's first screen.
 *
 * The researcher enters a participant number; the dialog auto-fills:
 *   - The Latin-square modality order (editable via up/down buttons)
 *   - An 8-slot trial sequence derived from modalityOrder + parity loadOrder
 *
 * Clicking **Begin** calls `onBegin` with the final configuration.
 *
 * Begin is disabled until:
 *   - The participant number is a valid positive integer
 *   - The scenario assignment has no problems (complete catalog)
 *   - The sequence has 8 slots with all scenarios assigned
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { TrialSlot } from './experimentRun';
import { modalityOrderFor, MODALITY_ORDER_SQUARE, STUDY_MODALITIES, permutationParticipantsLabel } from './latinSquare';
import { buildTrialSequence } from './buildTrialSequence';
import type { LoadOrder } from './buildTrialSequence';
import { buildScenarioAssignment } from './scenarioAssignment';
import { formatParticipantId } from './participantId';
import { useScenarios } from '../hooks/useScenarios';
import * as S from '../styles';

// ---------------------------------------------------------------------------
// Modality label helper
// ---------------------------------------------------------------------------

function labelFor(modalityId: string): string {
  const map: Record<string, string> = {
    'touch.keypad':              'Touch Keypad',
    'voice.handsfree':           'Voice Hands-Free',
    'physical.joystick.keypad':  'Joystick Keypad',
  };
  return map[modalityId] ?? modalityId;
}

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

export interface ConfigDialogProps {
  onBegin(config: {
    participantId: string;
    modalityOrder: string[];
    trialSequence: TrialSlot[];
  }): void;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function ConfigDialog({ onBegin }: ConfigDialogProps): React.ReactElement {
  const scenarios = useScenarios();

  // Participant number raw input
  const [participantInput, setParticipantInput] = useState('');

  // Derived participant number (positive integer or null)
  const participantNumber = useMemo(() => {
    const n = parseInt(participantInput, 10);
    return Number.isInteger(n) && n >= 1 ? n : null;
  }, [participantInput]);

  // Edit 2: Derive loadOrder from parity (odd → low-first, even → high-first)
  const loadOrder: LoadOrder =
    participantNumber != null && participantNumber % 2 === 1 ? 'low-first' : 'high-first';

  // Modality order — auto-filled from latin square, editable
  const [modalityOrder, setModalityOrder] = useState<string[]>([]);

  // Scenario assignment + problems — derived from the catalog
  const { assignment, problems } = useMemo(
    () => buildScenarioAssignment(scenarios),
    [scenarios],
  );

  // Edit 3: Trial sequence — built with parity loadOrder passed explicitly
  const trialSequence = useMemo<TrialSlot[] | null>(() => {
    if (!assignment || modalityOrder.length === 0) return null;
    try {
      return buildTrialSequence(modalityOrder, assignment, loadOrder);
    } catch {
      return null;
    }
  }, [modalityOrder, assignment, loadOrder]);

  // When participant number changes, update modality order
  useEffect(() => {
    if (participantNumber !== null) {
      setModalityOrder(modalityOrderFor(participantNumber));
    } else {
      setModalityOrder([]);
    }
  }, [participantNumber]);

  // ---------------------------------------------------------------------------
  // Modality order reorder handlers
  // ---------------------------------------------------------------------------

  const moveModalityUp = useCallback((index: number) => {
    if (index === 0) return;
    setModalityOrder(prev => {
      const next = [...prev];
      [next[index - 1], next[index]] = [next[index], next[index - 1]];
      return next;
    });
  }, []);

  const moveModalityDown = useCallback((index: number) => {
    setModalityOrder(prev => {
      if (index >= prev.length - 1) return prev;
      const next = [...prev];
      [next[index], next[index + 1]] = [next[index + 1], next[index]];
      return next;
    });
  }, []);

  // ---------------------------------------------------------------------------
  // Begin gate
  // ---------------------------------------------------------------------------

  const canBegin =
    participantNumber !== null &&
    problems.length === 0 &&
    assignment !== null &&
    trialSequence !== null &&
    trialSequence.length === 8 &&
    trialSequence.every(slot => slot.scenarioId.length > 0);

  // Edit 4: onBegin emits formatParticipantId(participantNumber), not String(participantNumber)
  const handleBegin = useCallback(() => {
    if (!canBegin || participantNumber === null) return;
    onBegin({
      participantId: formatParticipantId(participantNumber),
      modalityOrder: [...modalityOrder],
      trialSequence: trialSequence!,
    });
  }, [canBegin, onBegin, participantNumber, modalityOrder, trialSequence]);

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  return (
    <div className="flex flex-col gap-6 p-6 max-w-3xl mx-auto">
      <h1 className="text-xl font-bold text-fds-text">Experiment Configuration</h1>

      {/* ── Participant number ── */}
      <section className="flex flex-col gap-2">
        <label htmlFor="participant-number" className={S.label}>
          Participant number
        </label>
        <input
          id="participant-number"
          aria-label="Participant number"
          type="number"
          min={1}
          step={1}
          value={participantInput}
          onChange={e => setParticipantInput(e.target.value)}
          className="w-32 bg-fds-surface-card border border-fds-border-subtle text-fds-text text-sm rounded-md px-3 py-2 focus:outline-none focus:border-fds-accent-strong"
          placeholder="e.g. 1"
        />
        {/* Edit 6: Show formatted FLIDIS id + parity load order */}
        {participantNumber !== null && (
          <p className="text-xs text-fds-text-muted">
            <span className="font-mono font-semibold text-fds-text">
              {formatParticipantId(participantNumber)}
            </span>
            {' · '}
            {loadOrder === 'low-first' ? 'odd → low-then-high' : 'even → high-then-low'}
          </p>
        )}
      </section>

      {/* ── Problems banner (Edit 8: only renders when there are real problems) ── */}
      {problems.length > 0 && (
        <div
          role="alert"
          className="rounded-xl border border-red-500/40 bg-red-500/10 p-4 flex flex-col gap-1"
        >
          <p className="text-xs font-bold text-red-400 uppercase tracking-widest mb-1">
            Catalog problems — fix before running
          </p>
          {problems.map((p, i) => (
            <p key={i} className="text-xs text-red-300">{p}</p>
          ))}
        </div>
      )}

      {/* ── Latin square reference ── */}
      <section className="flex flex-col gap-2">
        <p className={S.sectionHeader}>Full modality-order square</p>
        <div className="rounded-xl border border-fds-border bg-fds-surface-card overflow-hidden">
          <table className="w-full text-xs">
            <thead>
              <tr>
                <th className={S.thBase}>Participants</th>
                {STUDY_MODALITIES.map(m => (
                  <th key={m} className={S.thBase}>{labelFor(m)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {MODALITY_ORDER_SQUARE.map((row, ri) => (
                <tr
                  key={ri}
                  data-testid={`square-row-${ri}`}
                  className={
                    /* Edit 5: highlight row using 4-per-permutation grouping */
                    participantNumber !== null &&
                    Math.floor((participantNumber - 1) / 4) % 6 === ri
                      ? 'bg-fds-accent-strong/10'
                      : ''
                  }
                >
                  {/* Edit 5: render permutationParticipantsLabel(ri) as group label */}
                  <td className={S.tdBase}>{permutationParticipantsLabel(ri)}</td>
                  {row.map((m, ci) => (
                    <td key={ci} className={S.tdBase}>{labelFor(m)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* ── Modality order (editable) ── */}
      {modalityOrder.length > 0 && (
        <section className="flex flex-col gap-2">
          <p className={S.sectionHeader}>
            Modality order for participant {participantNumber}
          </p>
          <div className="flex flex-col gap-1">
            {modalityOrder.map((m, i) => (
              <div
                key={m}
                data-testid={`modality-order-item-${m}`}
                className="flex items-center gap-2 rounded-lg border border-fds-border-subtle bg-fds-surface-card px-3 py-2"
              >
                <span className="w-4 text-fds-text-muted text-xs">{i + 1}.</span>
                <span className="flex-1 text-sm text-fds-text">{labelFor(m)}</span>
                <button
                  type="button"
                  aria-label={`Move ${labelFor(m)} up`}
                  disabled={i === 0}
                  onClick={() => moveModalityUp(i)}
                  className="text-xs px-2 py-0.5 rounded border border-fds-border-subtle disabled:opacity-30 hover:border-fds-text-muted"
                >
                  ▲
                </button>
                <button
                  type="button"
                  aria-label={`Move ${labelFor(m)} down`}
                  disabled={i === modalityOrder.length - 1}
                  onClick={() => moveModalityDown(i)}
                  className="text-xs px-2 py-0.5 rounded border border-fds-border-subtle disabled:opacity-30 hover:border-fds-text-muted"
                >
                  ▼
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* ── Trial sequence (Edit 7: derived display — no per-slot swap/reorder) ── */}
      {trialSequence !== null && trialSequence.length > 0 && (
        <section className="flex flex-col gap-2">
          <p className={S.sectionHeader}>Trial sequence ({trialSequence.length} slots)</p>
          <div className="flex flex-col gap-1">
            {trialSequence.map((slot, i) => (
              <div
                key={i}
                data-testid={`trial-slot-${i}`}
                className="flex items-center gap-2 rounded-lg border border-fds-border-subtle bg-fds-surface-card px-3 py-2"
              >
                {/* Slot index */}
                <span className="w-5 text-fds-text-muted text-xs shrink-0">{i + 1}.</span>

                {/* Type badge */}
                <span
                  className={`text-xs font-bold shrink-0 ${
                    slot.scenarioType === 'baseline'
                      ? 'text-fds-accent'
                      : 'text-fds-text-secondary'
                  }`}
                >
                  {slot.scenarioType}
                </span>

                {/* Modality */}
                <span className="text-xs text-fds-text-muted shrink-0 w-32 truncate">
                  {slot.modalityId ? labelFor(slot.modalityId) : '—'}
                </span>

                {/* Load */}
                <span className="text-xs text-fds-text-muted shrink-0 w-8">{slot.load}</span>

                {/* Scenario id (display only — no swap control) */}
                <span className="flex-1 text-xs text-fds-text-muted font-mono truncate">
                  {slot.scenarioId}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* ── Begin button ── */}
      <button
        type="button"
        className={S.enterBtn(canBegin)}
        disabled={!canBegin}
        onClick={handleBegin}
      >
        Begin
      </button>
    </div>
  );
}
