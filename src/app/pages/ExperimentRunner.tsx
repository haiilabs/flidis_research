/**
 * ExperimentRunner — the `/experiment` page.
 *
 * The integration unit for Plan 2 (Runner): it wires ConfigDialog, the gaze
 * calibrator, the between-trial Intermission, the driven PFDHost trial, and the
 * end-block usability + ranking flow into one stateful page, persisting through
 * `useExperimentRun`.
 *
 * ── Phase machine ──────────────────────────────────────────────────────────
 *   config → gazeCal → (intermission → trial) × 8 → endUsability → done
 *
 * Resume: on mount, `loadInProgressRun()`; if a run exists we skip `config` and
 * `gazeCal` and resume at the first incomplete trial's `intermission`
 * (`nextIncompleteIndex`). Gaze is block-level and already done on resume.
 *
 * Fail-closed gate: the Intermission's Begin is disabled while persistence is
 * offline (same probe `App` uses), so a trial never starts without durable
 * storage.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ConfigDialog } from '../experiment/ConfigDialog';
import { Intermission } from '../experiment/Intermission';
import { EndBlockUsability } from '../experiment/EndBlockUsability';
import { GazeCalibrator } from '../components/gaze/GazeCalibrator';
import { getGazeStatus } from '../utils/gaze/gazeSource';
import { PFDHost, type ExperimentTrialDriver } from '../components/pfd/PFDHost';
import { useExperimentRun } from '../experiment/useExperimentRun';
import type { ExperimentRun, ModalityRanking, TrialSlot } from '../experiment/experimentRun';
import { getModality, studyModalityLabel } from '../components/pfd/modalities';
import {
  DB,
  checkPersistenceStatus,
  subscribePersistenceStatus,
  type PersistenceStatus,
  type SessionRow,
} from '../utils/db';
import type { AssessmentResult } from '../assessments/types';

const TOTAL_TRIALS = 8;

/** Rendering fallback for a baseline slot — baseline sessions are modality-agnostic. */
const BASELINE_RENDER_MODALITY = 'touch.keypad';

// ── Phase machine ────────────────────────────────────────────────────────────

export type ExperimentPhase =
  | { kind: 'config' }
  | { kind: 'gazeCal' }
  | { kind: 'intermission'; trialIndex: number }
  | { kind: 'trial'; trialIndex: number }
  | { kind: 'endUsability' }
  | { kind: 'done' };

/**
 * Pure transition: where to go after a trial at `completedIndex` finishes.
 * Advances to the next slot's intermission, or to end-block usability after the
 * final slot.
 */
export function phaseAfterTrial(completedIndex: number, totalTrials = TOTAL_TRIALS): ExperimentPhase {
  const next = completedIndex + 1;
  return next < totalTrials
    ? { kind: 'intermission', trialIndex: next }
    : { kind: 'endUsability' };
}

/**
 * Pure transition: the phase to land on when resuming an in-progress run, given
 * the first incomplete trial index. If everything is complete, go to end-block
 * usability; otherwise resume at that slot's intermission (gaze already done).
 */
export function resumePhase(nextIncomplete: number, totalTrials = TOTAL_TRIALS): ExperimentPhase {
  return nextIncomplete >= totalTrials
    ? { kind: 'endUsability' }
    : { kind: 'intermission', trialIndex: nextIncomplete };
}

/**
 * Locate the session id for a modality's HIGH-load completed trial in a run.
 * The run's `trialSequence` maps modalityId+load → trialIndex; the matching
 * completed session is the one tagged with this runId and that trialIndex.
 * Returns null when no such completed session exists (e.g. not yet run).
 */
export function findModalityHighLoadSessionId(
  run: ExperimentRun,
  modalityId: string,
  sessions: SessionRow[],
): string | null {
  const slot = run.trialSequence.find(
    s => s.modalityId === modalityId && s.load === 'high',
  );
  if (!slot) return null;
  const match = sessions.find(
    s =>
      s.params.runId === run.id &&
      s.params.trialIndex === slot.trialIndex &&
      s.summary?.outcome === 'completed',
  );
  return match?.id ?? null;
}

// ── Persistence-status probe (mirrors App.tsx) ───────────────────────────────


export interface RunCompletionCheck {
  ok: boolean;
  errors: string[];
}

export async function verifyExperimentRunCompleteness(
  run: ExperimentRun,
  sessions: SessionRow[],
  getAssessmentResults: (sessionId: string) => Promise<AssessmentResult[]>,
  ranking: ModalityRanking | null = run.ranking,
): Promise<RunCompletionCheck> {
  const errors: string[] = [];
  const completedByIndex = new Map<number, SessionRow[]>();

  for (const session of sessions) {
    if (
      session.params.runId === run.id &&
      session.summary?.outcome === 'completed' &&
      typeof session.params.trialIndex === 'number'
    ) {
      const rows = completedByIndex.get(session.params.trialIndex) ?? [];
      rows.push(session);
      completedByIndex.set(session.params.trialIndex, rows);
    }
  }

  const missingTrials: number[] = [];
  const duplicateTrials: number[] = [];
  for (let i = 0; i < TOTAL_TRIALS; i++) {
    const rows = completedByIndex.get(i) ?? [];
    if (rows.length === 0) missingTrials.push(i);
    if (rows.length > 1) duplicateTrials.push(i);
  }
  if (missingTrials.length > 0) {
    errors.push(`Missing completed trial(s): ${missingTrials.map(i => i + 1).join(', ')}.`);
  }
  if (duplicateTrials.length > 0) {
    errors.push(`Duplicate completed trial session(s): ${duplicateTrials.map(i => i + 1).join(', ')}.`);
  }

  const missingTlx: number[] = [];
  const missingMrq: number[] = [];
  for (let i = 0; i < TOTAL_TRIALS; i++) {
    const row = completedByIndex.get(i)?.[0];
    if (!row) continue;
    const assessments = await getAssessmentResults(row.id);
    if (!assessments.some(a => a.assessmentType === 'nasa-tlx')) missingTlx.push(i);
    if (!assessments.some(a => a.assessmentType === 'mrq')) missingMrq.push(i);
  }
  if (missingTlx.length > 0) {
    errors.push(`Missing NASA-TLX for trial(s): ${missingTlx.map(i => i + 1).join(', ')}.`);
  }
  if (missingMrq.length > 0) {
    errors.push(`Missing MRQ for trial(s): ${missingMrq.map(i => i + 1).join(', ')}.`);
  }

  const missingUsability: string[] = [];
  for (const modalityId of run.modalityOrder) {
    const sessionId = findModalityHighLoadSessionId(run, modalityId, sessions);
    if (!sessionId) {
      missingUsability.push(studyModalityLabel(modalityId));
      continue;
    }
    const assessments = await getAssessmentResults(sessionId);
    const count = assessments.filter(a => a.assessmentType === 'flidis-usability').length;
    if (count !== 1) missingUsability.push(studyModalityLabel(modalityId));
  }
  if (missingUsability.length > 0) {
    errors.push(`Missing FLIDIS-Usability rating(s): ${missingUsability.join(', ')}.`);
  }

  if (!ranking || Object.keys(ranking.ranks ?? {}).length === 0) {
    errors.push('Missing cross-modality ranking.');
  }

  return { ok: errors.length === 0, errors };
}

type PersistenceReadiness = 'probing' | 'online' | 'offline';

/** Readiness of the active persistence layer (fail-closed gate). */
function usePersistenceReadiness(): PersistenceReadiness {
  const [status, setStatus] = useState<PersistenceStatus | null>(null);

  useEffect(() => {
    let cancelled = false;
    void checkPersistenceStatus().then(s => {
      if (!cancelled) setStatus(s);
    });
    const unsubscribe = subscribePersistenceStatus(s => {
      if (!cancelled) setStatus(s);
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  // Treat "still probing" (null) as available — App surfaces the probe banner;
  // the runner only hard-gates on a confirmed failure.
  if (status === null) return 'probing';
  return status.disabled === true ? 'offline' : 'online';}

// ── Component ────────────────────────────────────────────────────────────────

export const ExperimentRunner: React.FC = () => {
  const hook = useExperimentRun();
  const persistenceReadiness = usePersistenceReadiness();

  const [phase, setPhase] = useState<ExperimentPhase>({ kind: 'config' });
  const [run, setRun] = useState<ExperimentRun | null>(null);
  const [resumeChecked, setResumeChecked] = useState(false);

  // Fail-closed surface: if a modality's usability rating cannot be attached to
  // its completed high-load session, the rating is lost. Rather than silently
  // dropping it (a study-data-integrity hole), we record the affected modality
  // here and render a visible banner so the researcher knows it wasn't saved.
  const [usabilityErrors, setUsabilityErrors] = useState<string[]>([]);
  const [completionErrors, setCompletionErrors] = useState<string[]>([]);

  // ── Resume reconciliation (on mount) ────────────────────────────────────────
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const existing = await hook.loadInProgressRun();
      if (cancelled) return;
      if (existing) {
        const nextIncomplete = await hook.nextIncompleteIndex(existing);
        if (cancelled) return;
        setRun(existing);
        setPhase(resumePhase(nextIncomplete));
      }
      setResumeChecked(true);
    })();
    return () => {
      cancelled = true;
    };
    // Run once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Config → create run → gaze ──────────────────────────────────────────────
  const handleBegin = useCallback(
    async (config: {
      participantId: string;
      modalityOrder: string[];
      trialSequence: TrialSlot[];
    }) => {
      const id = crypto.randomUUID();
      const createdAt = new Date().toISOString();
      await hook.createRun({ id, createdAt, ...config });
      const created: ExperimentRun = {
        id,
        participantId: config.participantId,
        status: 'in_progress',
        modalityOrder: config.modalityOrder,
        trialSequence: config.trialSequence,
        ranking: null,
        createdAt,
        completedAt: null,
      };
      setRun(created);
      // Gaze calibration carries over from the practice run. The Tobii eye-model
      // is calibrated once, externally (Tobii Experience), and persists at the
      // device level; the in-app GazeCalibrator only *validates* it (a dwell
      // walk), never recalibrates the device. When gaze is already live in this
      // SPA session — the practice run leaves it running — the pre-block gazeCal
      // is a redundant re-validation, so skip straight to the first trial. If
      // gaze is not up (jumped straight to /experiment, or the bridge dropped),
      // fall through to gazeCal to start + validate it.
      const gazeLive = getGazeStatus().health === 'connected';
      setPhase(gazeLive ? { kind: 'intermission', trialIndex: 0 } : { kind: 'gazeCal' });
    },
    [hook],
  );

  // ── Gaze done (ready OR cancel) → first intermission ────────────────────────
  const handleGazeDone = useCallback(() => {
    setPhase({ kind: 'intermission', trialIndex: 0 });
  }, []);

  // ── Run-level abandon (from an intermission) ────────────────────────────────
  // Marks the run abandoned (already-completed trials stay persisted) and
  // returns to the config screen, ready for the next participant.
  const handleAbandon = useCallback(async () => {
    if (run) await hook.abandonRun(run.id);
    setRun(null);
    setUsabilityErrors([]);
    setCompletionErrors([]);
    setPhase({ kind: 'config' });
  }, [hook, run]);

  // ── Intermission Begin → trial ──────────────────────────────────────────────
  const startTrial = useCallback((trialIndex: number) => {
    setPhase({ kind: 'trial', trialIndex });
  }, []);

  // ── Trial complete → next intermission / endUsability ───────────────────────
  const handleTrialComplete = useCallback((completedIndex: number) => {
    setPhase(phaseAfterTrial(completedIndex));
  }, []);

  // ── End-block usability persistence ─────────────────────────────────────────
  const handleUsabilityForModality = useCallback(
    async (modalityId: string, response: unknown, durationMs: number) => {
      if (!run) throw new Error('No active experiment run is available.');
      // Find this modality's high-load completed session to attach the rating to.
      const sessions = await DB.listSessions();
      const sessionId = findModalityHighLoadSessionId(run, modalityId, sessions);
      if (!sessionId) {
        // Surface the failure to the operator instead of silently dropping the
        // rating — without a target session the rating is unrecoverable.
        console.warn('[ExperimentRunner] no high-load session for modality', modalityId);
        setUsabilityErrors(prev =>
          prev.includes(modalityId) ? prev : [...prev, modalityId],
        );
        throw new Error(`Could not locate the completed high-load session for ${studyModalityLabel(modalityId)}.`);
      }
      // Idempotent: the store is append-only and completeness needs exactly
      // one usability row per modality. If an earlier attempt (a failed
      // submit, or a reload mid end-block) already wrote one, keep it rather
      // than append a second row that would block completion for good.
      const existing = await DB.getAssessmentResults(sessionId);
      if (existing.some(a => a.assessmentType === 'flidis-usability')) return;
      const result: AssessmentResult = {
        assessmentType: 'flidis-usability',
        response: response as AssessmentResult['response'],
        completedAt: new Date().toISOString(),
        durationMs,
      };
      await DB.submitAssessmentResult(sessionId, result);
    },
    [run],
  );

  // ── Ranking complete → persist + complete run → done ────────────────────────
  const handleRankingComplete = useCallback(
    async (ranking: ModalityRanking) => {
      if (!run) return;
      setCompletionErrors([]);
      await hook.setRanking(run.id, ranking);
      const sessions = await DB.listSessions();
      const check = await verifyExperimentRunCompleteness(
        run,
        sessions,
        id => DB.getAssessmentResults(id),
        ranking,
      );
      if (!check.ok) {
        setCompletionErrors(check.errors);
        throw new Error(check.errors.join(' '));
      }
      await hook.completeRun(run.id, new Date().toISOString());
      setPhase({ kind: 'done' });
    },
    [hook, run],
  );

  // ── Driver for the active trial ─────────────────────────────────────────────
  const activeSlot: TrialSlot | null = useMemo(() => {
    if (phase.kind !== 'trial' || !run) return null;
    return run.trialSequence[phase.trialIndex] ?? null;
  }, [phase, run]);

  const driver: ExperimentTrialDriver | null = useMemo(() => {
    if (phase.kind !== 'trial' || !run || !activeSlot) return null;
    const completedIndex = phase.trialIndex;
    return {
      runId: run.id,
      trialIndex: activeSlot.trialIndex,
      scenarioId: activeSlot.scenarioId,
      participantId: run.participantId,
      assessments: [{ type: 'nasa-tlx' }, { type: 'mrq' }],
      onTrialComplete: () => handleTrialComplete(completedIndex),
    };
    // activeSlot already encodes run + phase identity.
  }, [phase, run, activeSlot, handleTrialComplete]);

  // The modality to render: the slot's modality, or a default for baseline slots.
  const renderModality = useMemo(() => {
    const id = activeSlot?.modalityId ?? BASELINE_RENDER_MODALITY;
    return getModality(id) ?? getModality(BASELINE_RENDER_MODALITY);
  }, [activeSlot]);

  // ── Render ───────────────────────────────────────────────────────────────────

  // Hold render until the resume probe has settled, so config never flashes for
  // a run we're about to resume.
  if (!resumeChecked && phase.kind === 'config') {
    return (
      <div className="flex items-center justify-center p-12 text-sm text-fds-text-muted">
        Checking for an in-progress run…
      </div>
    );
  }

  switch (phase.kind) {
    case 'config':
      return <ConfigDialog onBegin={handleBegin} />;

    case 'gazeCal':
      return (
        <div className="flex flex-col gap-4 p-6 max-w-3xl mx-auto">
          <div>
            <h1 className="text-xl font-bold text-fds-text">Eye-tracking calibration</h1>
            <p className="text-sm text-fds-text-muted mt-1">
              Calibrate gaze before the block begins. Gaze is optional — skip to
              continue without it.
            </p>
          </div>
          <GazeCalibrator
            onReady={handleGazeDone}
            onCancel={handleGazeDone}
            readyExtra={
              <button
                type="button"
                onClick={handleGazeDone}
                className="px-3 py-1.5 rounded-md bg-fds-accent text-black text-sm font-semibold"
              >
                Continue to first trial
              </button>
            }
          />
          <button
            type="button"
            onClick={handleGazeDone}
            className="self-start text-xs text-fds-text-muted underline hover:text-fds-text"
          >
            Skip gaze calibration
          </button>
        </div>
      );

    case 'intermission':
      return (
        <Intermission
          trialNumber={phase.trialIndex + 1}
          totalTrials={TOTAL_TRIALS}
          disabled={persistenceReadiness !== 'online'}
          onBegin={() => startTrial(phase.trialIndex)}
          onAbandon={handleAbandon}
        />
      );

    case 'trial':
      if (!renderModality || !driver) {
        return (
          <div className="p-6 text-sm text-fds-error" role="alert">
            Could not resolve the trial configuration.
          </div>
        );
      }
      return <PFDHost modality={renderModality} driver={driver} />;

    case 'endUsability':
      if (!run) return null;
      return (
        <div className="flex flex-col gap-4 p-6 max-w-4xl mx-auto">
          {completionErrors.length > 0 && (
            <div
              role="alert"
              className="rounded-xl border border-red-500/40 bg-red-500/10 p-4 flex flex-col gap-1"
            >
              <p className="text-xs font-bold text-red-400 uppercase tracking-widest mb-1">
                Experiment run not completed
              </p>
              <ul className="list-disc pl-5 text-xs text-red-300">
                {completionErrors.map(message => <li key={message}>{message}</li>)}
              </ul>
            </div>
          )}
          {usabilityErrors.length > 0 && (
            <div
              role="alert"
              className="rounded-xl border border-red-500/40 bg-red-500/10 p-4 flex flex-col gap-1"
            >
              <p className="text-xs font-bold text-red-400 uppercase tracking-widest mb-1">
                Usability rating not saved
              </p>
              <p className="text-xs text-red-300">
                Could not locate a completed high-load session to attach the
                FLIDIS-Usability rating for{' '}
                {usabilityErrors.map(id => studyModalityLabel(id)).join(', ')}.
                The rating was NOT recorded — note this and re-run that modality's
                high-load trial before relying on the data.
              </p>
            </div>
          )}
          <EndBlockUsability
            modalityOrder={run.modalityOrder}
            onUsabilityForModality={handleUsabilityForModality}
            onComplete={handleRankingComplete}
          />
        </div>
      );

    case 'done':
      return (
        <div className="flex flex-col items-center justify-center gap-3 p-12 text-center">
          <h1 className="text-2xl font-bold text-fds-text">Experiment complete</h1>
          <p className="text-sm text-fds-text-muted max-w-md">
            All trials, usability ratings, and the cross-modality ranking have
            been recorded. You may close this window.
          </p>
        </div>
      );
  }
};
