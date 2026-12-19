/**
 * Tracking-loss policy (spec 2026-06-10, ADR 0029).
 * Pure: the persistence client supplies the account, this module supplies
 * the verdict. 'void' ⇒ the session is unusable for analysis and must be
 * re-run; 'minor' ⇒ usable for time-domain metrics, excluded from spectral
 * metrics (databook §8).
 */

export interface TrackingLossSummary {
  attemptedFrames: number;
  droppedFrames:   number;
  /** droppedFrames / attemptedFrames (0 when attemptedFrames is 0). */
  fraction:        number;
  /** Session-clock t of the first / last evicted sample, when any dropped.
   *  Carried for reporting (summary/databook) — not read by the verdict. */
  firstDropAt?:    number;
  lastDropAt?:     number;
}

/** Loss fraction at or above which the session is voided. PI decision 2026-06-10. */
export const TRACKING_LOSS_VOID_FRACTION = 0.01;
/** Don't void on a tiny denominator: ~10 s of frames at 60 Hz must have been
 *  attempted before the fraction is meaningful. Below this, worst case is
 *  'minor' and the fraction re-evaluates every subsequent sample. */
export const TRACKING_LOSS_MIN_ATTEMPTED = 600;

export type TrackingLossVerdict = 'ok' | 'minor' | 'void';

export function evaluateTrackingLoss(
  loss: TrackingLossSummary | null | undefined,
): TrackingLossVerdict {
  if (!loss || loss.droppedFrames === 0) return 'ok';
  // Decide from the raw counts, not the caller-supplied fraction — an
  // adapter that lets the two drift must not be able to skew the verdict.
  const fraction = loss.attemptedFrames > 0
    ? loss.droppedFrames / loss.attemptedFrames
    : 0;
  if (loss.attemptedFrames >= TRACKING_LOSS_MIN_ATTEMPTED
      && fraction >= TRACKING_LOSS_VOID_FRACTION) return 'void';
  return 'minor';
}
