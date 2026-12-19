/**
 * Pure analysis primitives over persisted gaze samples. The /results layer and
 * offline analysis use these to turn raw gaze (x, y, t) into the per-callout
 * measures the study cares about — area-of-interest dwell and a data-quality
 * on-screen fraction. No DOM; unit-tested. See the gaze pipeline doc.
 */

import type { GazeSample } from '../db';

export interface Rect { x: number; y: number; w: number; h: number }
export interface TimeWindow { start: number; end: number }

/** Gaze samples whose session-relative t falls in [start, end]. */
export function gazeInWindow(samples: readonly GazeSample[], window: TimeWindow): GazeSample[] {
  return samples.filter(s => s.t >= window.start && s.t <= window.end);
}

function inRect(s: GazeSample, r: Rect): boolean {
  return s.x >= r.x && s.x <= r.x + r.w && s.y >= r.y && s.y <= r.y + r.h;
}

/**
 * Fraction of in-window gaze samples that land inside an area of interest
 * (e.g. the PFD attitude indicator, or a value tape). [0,1]; NaN if the window
 * has no samples. The caller supplies the AOI rectangle in the same screen-px
 * frame the gaze was recorded in.
 */
export function aoiDwellFraction(samples: readonly GazeSample[], window: TimeWindow, aoi: Rect): number {
  const inWin = gazeInWindow(samples, window);
  if (inWin.length === 0) return NaN;
  let hits = 0;
  for (const s of inWin) if (inRect(s, aoi)) hits += 1;
  return hits / inWin.length;
}

/**
 * Data-quality measure: fraction of in-window samples within the screen bounds
 * (gaze that flies off-screen usually means tracking lost the eyes). [0,1].
 */
export function onScreenFraction(
  samples: readonly GazeSample[],
  window:  TimeWindow,
  screen:  { width: number; height: number },
): number {
  return aoiDwellFraction(samples, window, { x: 0, y: 0, w: screen.width, h: screen.height });
}

/** Mean gaze position over a window (centroid), or null when empty. */
export function meanGazePosition(samples: readonly GazeSample[], window: TimeWindow): { x: number; y: number } | null {
  const inWin = gazeInWindow(samples, window);
  if (inWin.length === 0) return null;
  let sx = 0, sy = 0;
  for (const s of inWin) { sx += s.x; sy += s.y; }
  return { x: sx / inWin.length, y: sy / inWin.length };
}

/**
 * Recover the screen frame the gaze was captured in. Prefers the persisted
 * viewport (`vw`/`vh`, median), falling back to the max observed coordinate,
 * then a 16:9 default — so the heatmap can normalise to the real screen.
 */
export function frameFromSamples(samples: readonly GazeSample[]): { width: number; height: number } {
  const vws = samples.map(s => s.vw).filter((v): v is number => typeof v === 'number' && v > 0).sort((a, b) => a - b);
  const vhs = samples.map(s => s.vh).filter((v): v is number => typeof v === 'number' && v > 0).sort((a, b) => a - b);
  if (vws.length && vhs.length) return { width: vws[Math.floor(vws.length / 2)], height: vhs[Math.floor(vhs.length / 2)] };
  let mx = 0, my = 0;
  for (const s of samples) { if (s.x > mx) mx = s.x; if (s.y > my) my = s.y; }
  return { width: mx > 0 ? mx : 1280, height: my > 0 ? my : 720 };
}

/**
 * An area-of-interest rectangle expressed as fractions of the viewport [0,1],
 * captured live from the rendered layout (the PFD frame is a centred, letter-
 * boxed, responsive box, so AOIs can't be pinned statically — they're measured
 * at runtime). Fractions so the rect scales into whatever px frame the gaze was
 * recorded in.
 */
export interface FractionalAoi { label: string; x: number; y: number; w: number; h: number }

/** A labelled px rectangle in the gaze capture frame. */
export interface LabelledRect extends Rect { label: string }

/** Scale a viewport-fraction AOI into the gaze capture frame (px). */
export function scaleAoiToFrame(aoi: FractionalAoi, frame: { width: number; height: number }): LabelledRect {
  return {
    label: aoi.label,
    x: aoi.x * frame.width,
    y: aoi.y * frame.height,
    w: aoi.w * frame.width,
    h: aoi.h * frame.height,
  };
}

export interface AoiWindowDwell {
  /** Dwell fraction [0,1] per AOI, parallel to the input rects; NaN per AOI if the window has no samples. */
  dwell:    number[];
  /** Data-quality: fraction of in-window samples that stayed on-screen. */
  onScreen: number;
  /** In-window gaze sample count (the denominator behind the dwell fractions). */
  n:        number;
}

/**
 * Per-callout AOI breakdown over one time window: dwell fraction on each AOI,
 * the on-screen data-quality fraction, and the sample count. The /results
 * per-callout dwell table is a direct render of this. Pure; the AOI rects and
 * frame are in the same px frame the gaze was recorded in.
 */
export function aoiDwellForWindow(
  samples: readonly GazeSample[],
  window:  TimeWindow,
  aois:    readonly Rect[],
  frame:   { width: number; height: number },
): AoiWindowDwell {
  return {
    dwell:    aois.map(aoi => aoiDwellFraction(samples, window, aoi)),
    onScreen: onScreenFraction(samples, window, frame),
    n:        gazeInWindow(samples, window).length,
  };
}

export interface HeatmapGrid {
  cols:  number;
  rows:  number;
  /** Row-major counts, length cols×rows. */
  cells: number[];
  /** Peak cell count (for colour scaling). */
  max:   number;
  /** On-screen samples binned. */
  n:     number;
}

/**
 * Bin in-window gaze into a cols×rows grid over the screen frame (off-screen
 * samples dropped). Pure; the results view paints cells with alpha ∝ count/max.
 */
export function gazeHeatmap(
  samples: readonly GazeSample[],
  window:  TimeWindow,
  frame:   { width: number; height: number },
  cols = 16,
  rows = 9,
): HeatmapGrid {
  const cells = new Array<number>(cols * rows).fill(0);
  let max = 0, n = 0;
  if (frame.width > 0 && frame.height > 0) {
    for (const s of gazeInWindow(samples, window)) {
      const fx = s.x / frame.width;
      const fy = s.y / frame.height;
      if (fx < 0 || fx >= 1 || fy < 0 || fy >= 1) continue;  // off-screen
      const idx = Math.min(rows - 1, Math.floor(fy * rows)) * cols + Math.min(cols - 1, Math.floor(fx * cols));
      cells[idx] += 1;
      n += 1;
      if (cells[idx] > max) max = cells[idx];
    }
  }
  return { cols, rows, cells, max, n };
}

/**
 * Data-quality measure: fraction of in-window samples flagged valid. A sample
 * counts as valid unless its `valid` field is explicitly false (WebGazer omits
 * the field; Tobii sets it per presence/track state). [0,1]; NaN if empty.
 */
export function validFraction(samples: readonly GazeSample[], window: TimeWindow): number {
  const inWin = gazeInWindow(samples, window);
  if (inWin.length === 0) return NaN;
  let valid = 0;
  for (const s of inWin) if (s.valid !== false) valid += 1;
  return valid / inWin.length;
}

/**
 * Fraction of a window during which gaze was actually being delivered. Any
 * inter-sample gap longer than `gapThresholdS` — and the lead-in before the first
 * in-window sample and the tail after the last, measured against the window
 * bounds — counts as uncovered. Returns [0,1]; 0 when the window has no samples.
 * Flag-only data-quality measure (gaze is opt-in and never voids a trial); see
 * the 2026-06-17 gaze watchdog plan.
 */
export function gazeCoverage(
  samples: readonly GazeSample[],
  window: TimeWindow,
  gapThresholdS = 1.0,
): number {
  const dur = window.end - window.start;
  if (dur <= 0) return 0;
  const inWin = gazeInWindow(samples, window).slice().sort((a, b) => a.t - b.t);
  if (inWin.length === 0) return 0;

  // Each in-window sample "vouches" for up to gapThresholdS of surrounding time;
  // any stretch beyond the threshold (a long gap, or a long lead-in/tail against
  // the window bounds) is uncovered. Accumulate the covered time.
  let covered = 0;
  const first = inWin[0];
  const last  = inWin[inWin.length - 1];
  covered += Math.min(gapThresholdS, Math.max(0, first.t - window.start));   // lead-in
  for (let i = 1; i < inWin.length; i += 1) {
    covered += Math.min(gapThresholdS, Math.max(0, inWin[i].t - inWin[i - 1].t));
  }
  covered += Math.min(gapThresholdS, Math.max(0, window.end - last.t));      // tail

  return Math.min(1, Math.max(0, covered / dur));
}
