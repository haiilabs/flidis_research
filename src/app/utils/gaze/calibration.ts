/**
 * Pure calibration geometry + quality scoring for the WebGazer flow. No DOM,
 * no WebGazer — so the point layout and the accuracy gate are unit-testable
 * independently of the camera. See ADR 0024 / docs how-to.
 */

export interface Point { x: number; y: number }

/**
 * A 3×3 calibration grid inset from the viewport edges by `marginFrac` on each
 * side. Order is row-major (top-left → bottom-right) so the UI can walk it.
 */
export function ninePointGrid(width: number, height: number, marginFrac = 0.1): Point[] {
  const mx = width * marginFrac;
  const my = height * marginFrac;
  const xs = [mx, width / 2, width - mx];
  const ys = [my, height / 2, height - my];
  const pts: Point[] = [];
  for (const y of ys) for (const x of xs) pts.push({ x, y });
  return pts;
}

/** Mean Euclidean distance (px) of gaze predictions from a known target. NaN if no samples. */
export function meanGazeError(samples: readonly Point[], target: Point): number {
  if (samples.length === 0) return NaN;
  let sum = 0;
  for (const s of samples) sum += Math.hypot(s.x - target.x, s.y - target.y);
  return sum / samples.length;
}

export type CalibrationRating = 'excellent' | 'good' | 'usable' | 'poor';

export interface CalibrationQuality {
  /** Mean validation error in px. */
  errorPx:   number;
  /** Error as a fraction of the screen diagonal (scale-independent). */
  errorFrac: number;
  /** Qualitative band (see thresholds below). */
  rating:    CalibrationRating;
  /** True when the calibration is at least `usable` (≤ 12% of the diagonal) —
   *  adequate for region/AOI-level gaze analysis on a consumer webcam. */
  pass:      boolean;
}

/**
 * Band a mean validation error into a scale-independent quality rating. The
 * thresholds (% of the screen diagonal) are pragmatic for consumer-webcam gaze:
 * excellent ≤5%, good ≤8%, usable ≤12% (the pass gate), poor above. Document
 * the chosen gate with the data.
 */
export function calibrationQuality(errorPx: number, screenDiagonalPx: number): CalibrationQuality {
  if (!Number.isFinite(errorPx) || screenDiagonalPx <= 0) {
    return { errorPx: NaN, errorFrac: NaN, rating: 'poor', pass: false };
  }
  const errorFrac = errorPx / screenDiagonalPx;
  const rating: CalibrationRating =
    errorFrac <= 0.05 ? 'excellent'
    : errorFrac <= 0.08 ? 'good'
    : errorFrac <= 0.12 ? 'usable'
    : 'poor';
  return { errorPx, errorFrac, rating, pass: errorFrac <= 0.12 };
}

/** One captured calibration/validation point: the dot, and the gaze samples taken while it was fixated. */
export interface CalibrationCapture {
  target:  Point;
  samples: Point[];
}

/** Calibration quality plus the per-point captures it was derived from (retained for #6 persistence). */
export interface GazeResidual extends CalibrationQuality {
  perPoint: CalibrationCapture[];
}

/**
 * Score a set of calibration captures into a GazeResidual: the mean of each
 * dot's mean gaze error (captures with no samples are skipped), banded by
 * `calibrationQuality`. Pure — shared by every GazeAdapter's `validate()`.
 */
export function computeResidual(captures: CalibrationCapture[], screenDiagonalPx: number): GazeResidual {
  const perDot = captures
    .map(c => meanGazeError(c.samples, c.target))
    .filter(e => Number.isFinite(e));
  const errorPx = perDot.length ? perDot.reduce((a, b) => a + b, 0) / perDot.length : NaN;
  return { ...calibrationQuality(errorPx, screenDiagonalPx), perPoint: captures };
}
