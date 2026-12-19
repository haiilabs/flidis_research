import { describe, expect, it } from 'vitest';
import { ninePointGrid, meanGazeError, calibrationQuality, computeResidual } from './calibration';
import { gazeInWindow, aoiDwellFraction, onScreenFraction, meanGazePosition, frameFromSamples, gazeHeatmap, scaleAoiToFrame, aoiDwellForWindow, validFraction, gazeCoverage } from './gazeAnalysis';
import type { GazeSample } from '../db';

describe('calibration', () => {
  it('ninePointGrid lays out a 3×3 inset grid in row-major order', () => {
    const g = ninePointGrid(1000, 800, 0.1);
    expect(g).toHaveLength(9);
    expect(g[0]).toEqual({ x: 100, y: 80 });        // top-left, 10% inset
    expect(g[4]).toEqual({ x: 500, y: 400 });       // centre
    expect(g[8]).toEqual({ x: 900, y: 720 });       // bottom-right
  });

  it('meanGazeError is the mean Euclidean distance to target (NaN when empty)', () => {
    expect(meanGazeError([{ x: 3, y: 0 }, { x: 0, y: 4 }], { x: 0, y: 0 })).toBeCloseTo((3 + 4) / 2, 6);
    expect(meanGazeError([], { x: 0, y: 0 })).toBeNaN();
  });

  it('calibrationQuality bands the error by % of the screen diagonal', () => {
    const diag = 1000;
    expect(calibrationQuality(40, diag)).toMatchObject({ rating: 'excellent', pass: true });   // 4%
    expect(calibrationQuality(70, diag)).toMatchObject({ rating: 'good', pass: true });         // 7%
    expect(calibrationQuality(100, diag)).toMatchObject({ rating: 'usable', pass: true });      // 10%
    expect(calibrationQuality(220, diag)).toMatchObject({ rating: 'poor', pass: false });       // 22%
    expect(calibrationQuality(NaN, diag).pass).toBe(false);
  });

  it('computeResidual matches calibrationQuality for a single capture', () => {
    const r = computeResidual([{ target: { x: 0, y: 0 }, samples: [{ x: 30, y: 40 }] }], 1000); // dist 50 = 5%
    expect(r.errorPx).toBeCloseTo(50, 6);
    expect(r.errorFrac).toBeCloseTo(0.05, 6);
    expect(r.rating).toBe('excellent');
    expect(r.pass).toBe(true);
    expect(r.perPoint).toHaveLength(1);
  });

  it('computeResidual averages per-dot errors and skips captures with no samples', () => {
    const r = computeResidual([
      { target: { x: 0, y: 0 }, samples: [{ x: 0, y: 40 }] },  // 40
      { target: { x: 0, y: 0 }, samples: [{ x: 0, y: 80 }] },  // 80
      { target: { x: 0, y: 0 }, samples: [] },                 // NaN -> skipped
    ], 1000);
    expect(r.errorPx).toBeCloseTo(60, 6); // (40 + 80) / 2
  });

  it('computeResidual fails when no capture has samples', () => {
    expect(computeResidual([{ target: { x: 0, y: 0 }, samples: [] }], 1000).pass).toBe(false);
  });
});

describe('gazeAnalysis', () => {
  const samples: GazeSample[] = [
    { t: 1, x: 10, y: 10 },
    { t: 2, x: 90, y: 90 },
    { t: 3, x: 50, y: 50 },
    { t: 9, x: 50, y: 50 },   // outside the window below
  ];

  it('gazeInWindow filters by session-relative t inclusively', () => {
    expect(gazeInWindow(samples, { start: 1, end: 3 }).map(s => s.t)).toEqual([1, 2, 3]);
  });

  it('aoiDwellFraction is the share of in-window samples inside the AOI rect', () => {
    // Window [1,3] has 3 samples; AOI covers the lower-right quadrant (x,y >= 40).
    const f = aoiDwellFraction(samples, { start: 1, end: 3 }, { x: 40, y: 40, w: 100, h: 100 });
    expect(f).toBeCloseTo(2 / 3, 6);  // (90,90) and (50,50) hit; (10,10) misses
    expect(aoiDwellFraction(samples, { start: 100, end: 200 }, { x: 0, y: 0, w: 1, h: 1 })).toBeNaN();
  });

  it('onScreenFraction flags off-screen gaze', () => {
    const withOff: GazeSample[] = [{ t: 1, x: 50, y: 50 }, { t: 2, x: -5, y: 50 }];
    expect(onScreenFraction(withOff, { start: 0, end: 5 }, { width: 100, height: 100 })).toBeCloseTo(0.5, 6);
  });

  it('meanGazePosition returns the centroid or null', () => {
    expect(meanGazePosition(samples, { start: 1, end: 2 })).toEqual({ x: 50, y: 50 });
    expect(meanGazePosition(samples, { start: 100, end: 200 })).toBeNull();
  });

  it('frameFromSamples prefers median viewport, else falls back to max coord', () => {
    expect(frameFromSamples([{ t: 0, x: 1, y: 1, vw: 1920, vh: 1080 }])).toEqual({ width: 1920, height: 1080 });
    expect(frameFromSamples([{ t: 0, x: 800, y: 600 }])).toEqual({ width: 800, height: 600 });
    expect(frameFromSamples([])).toEqual({ width: 1280, height: 720 });
  });

  it('scaleAoiToFrame multiplies viewport fractions into the gaze px frame', () => {
    const r = scaleAoiToFrame({ label: 'PFD', x: 0, y: 0.1, w: 0.5, h: 0.8 }, { width: 1000, height: 800 });
    expect(r).toEqual({ label: 'PFD', x: 0, y: 80, w: 500, h: 640 });
  });

  it('aoiDwellForWindow returns per-AOI dwell, on-screen quality, and sample count', () => {
    const frame = { width: 100, height: 100 };
    // Left half (x<50) is the PFD AOI; right half is the control panel.
    const pfd   = { x: 0,  y: 0, w: 50,  h: 100 };
    const panel = { x: 50, y: 0, w: 50,  h: 100 };
    const pts: GazeSample[] = [
      { t: 1, x: 10, y: 50 },   // PFD
      { t: 2, x: 20, y: 50 },   // PFD
      { t: 3, x: 80, y: 50 },   // panel
      { t: 4, x: -5, y: 50 },   // off-screen (still in window)
    ];
    const d = aoiDwellForWindow(pts, { start: 0, end: 5 }, [pfd, panel], frame);
    expect(d.n).toBe(4);
    expect(d.dwell[0]).toBeCloseTo(2 / 4, 6);   // PFD: 2 of 4 in-window
    expect(d.dwell[1]).toBeCloseTo(1 / 4, 6);   // panel: 1 of 4
    expect(d.onScreen).toBeCloseTo(3 / 4, 6);   // one sample off-screen
    expect(aoiDwellForWindow(pts, { start: 100, end: 200 }, [pfd], frame).dwell[0]).toBeNaN();
  });

  it('validFraction counts samples not explicitly invalid', () => {
    const s: GazeSample[] = [
      { t: 1, x: 0, y: 0 },                // no flag → valid
      { t: 2, x: 0, y: 0, valid: true },
      { t: 3, x: 0, y: 0, valid: false },  // invalid
    ];
    expect(validFraction(s, { start: 0, end: 5 })).toBeCloseTo(2 / 3, 6);
    expect(validFraction(s, { start: 100, end: 200 })).toBeNaN();
  });

  it('gazeCoverage returns 0 when the window has no samples', () => {
    expect(gazeCoverage([], { start: 0, end: 100 })).toBe(0);
  });

  it('gazeCoverage is ~1 for a dense stream filling the whole window', () => {
    const dense: GazeSample[] = [];
    for (let t = 0; t <= 100; t += 0.5) dense.push({ t, x: 0, y: 0 });
    expect(gazeCoverage(dense, { start: 0, end: 100 }, 1.0)).toBeGreaterThan(0.98);
  });

  it('gazeCoverage is ~0.5 when samples only cover the first half', () => {
    const firstHalf: GazeSample[] = [];
    for (let t = 0; t <= 50; t += 0.5) firstHalf.push({ t, x: 0, y: 0 });
    const c = gazeCoverage(firstHalf, { start: 0, end: 100 }, 1.0);
    expect(c).toBeGreaterThanOrEqual(0.49);
    expect(c).toBeLessThanOrEqual(0.52);
  });

  it('gazeCoverage drops by ~0.09 for a single 10s gap in an otherwise dense stream', () => {
    // Dense at 0.5s spacing, but skip the (45, 55) interval → a 10s gap. With
    // gapThresholdS=1.0 the gap contributes 1s covered + 9s uncovered, so
    // coverage ≈ (100 - 9) / 100 = 0.91.
    const withGap: GazeSample[] = [];
    for (let t = 0; t <= 100; t += 0.5) {
      if (t > 45 && t < 55) continue;
      withGap.push({ t, x: 0, y: 0 });
    }
    expect(gazeCoverage(withGap, { start: 0, end: 100 }, 1.0)).toBeCloseTo(0.91, 2);
  });

  it('gazeHeatmap bins on-screen gaze into a grid and drops off-screen points', () => {
    const frame = { width: 100, height: 100 };
    const pts: GazeSample[] = [
      { t: 1, x: 5, y: 5 },     // top-left cell
      { t: 2, x: 6, y: 6 },     // top-left cell again
      { t: 3, x: 95, y: 95 },   // bottom-right cell
      { t: 4, x: 150, y: 50 },  // off-screen → dropped
    ];
    const h = gazeHeatmap(pts, { start: 0, end: 10 }, frame, 10, 10);
    expect(h.n).toBe(3);
    expect(h.max).toBe(2);
    expect(h.cells[0]).toBe(2);               // (0,0) cell
    expect(h.cells[9 * 10 + 9]).toBe(1);       // (row9,col9) cell
  });
});
