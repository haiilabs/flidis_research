/**
 * The ONLY module that touches WebGazer. WebGazer is browser-only (getUserMedia
 * + canvas + a regression model) and ships no types, so it is loaded by dynamic
 * import behind a capability check — keeping it out of SSR/test bundles and off
 * the import graph until the participant opts in.
 *
 * Exposes the WebGazer implementation of `GazeAdapter` (see gazeAdapter.ts). The
 * consumer stamps the session clock; only derived gaze coordinates are surfaced
 * and persisted (privacy). See docs/scoping/webgazer-gaze-tracking.md, ADR 0024.
 */
import type { GazeAdapter, GazeSink } from './gazeAdapter';
import { computeResidual, type CalibrationCapture } from './calibration';

let sink: GazeSink | null = null;

interface WebGazerLike {
  setRegression(n: string): WebGazerLike;
  setGazeListener(cb: (data: { x: number; y: number } | null, t: number) => void): WebGazerLike;
  clearGazeListener(): WebGazerLike;
  begin(): Promise<unknown>;
  pause(): unknown;
  resume(): unknown;
  end(): unknown;
  recordScreenPosition(x: number, y: number, type?: string): void;
  getCurrentPrediction(): { x: number; y: number } | null;
  showVideoPreview(s: boolean): WebGazerLike;
  showPredictionPoints(s: boolean): WebGazerLike;
  showFaceOverlay(s: boolean): WebGazerLike;
  showFaceFeedbackBox(s: boolean): WebGazerLike;
  applyKalmanFilter(a: boolean): WebGazerLike;
  params: { saveDataAcrossSessions?: boolean };
}

let wg: WebGazerLike | null = null;
let started = false;

/** Call an optional WebGazer method only if it exists — WebGazer's method
 *  surface varies by version, so guard rather than crash ("x is not a function"). */
function safeCall(name: string, ...args: unknown[]): void {
  const fn = (wg as unknown as Record<string, unknown>)?.[name];
  if (typeof fn === 'function') {
    try { (fn as (...a: unknown[]) => unknown).apply(wg, args); } catch { /* optional */ }
  }
}

function supported(): boolean {
  return typeof navigator !== 'undefined'
    && !!navigator.mediaDevices
    && typeof navigator.mediaDevices.getUserMedia === 'function';
}

async function start(showPreview = true): Promise<void> {
  if (!supported()) throw new Error('Webcam gaze tracking is not supported in this browser.');
  if (started) return;
  const mod = await import('webgazer');
  // Resolve the webgazer instance across build shapes (ESM default / namespace).
  const m = mod as unknown as { default?: WebGazerLike };
  wg = (m.default && typeof m.default.begin === 'function' ? m.default : (mod as unknown as WebGazerLike));
  if (typeof wg?.begin !== 'function') { wg = null; throw new Error('WebGazer failed to load.'); }
  if (wg.params) {
    // Never persist gaze/model data across sessions in the browser (privacy).
    wg.params.saveDataAcrossSessions = false;
    // WebGazer's default MediaPipe FaceMesh path is "./mediapipe/face_mesh"
    // (404s under a bundler). We self-host the assets in public/, so point it
    // at the absolute, route-independent path. Keeps gaze fully offline.
    (wg.params as Record<string, unknown>).faceMeshSolutionPath = '/mediapipe/face_mesh';
  }
  safeCall('setRegression', 'ridge');
  safeCall('applyKalmanFilter', true);
  safeCall('setGazeListener', (data: { x: number; y: number } | null) => {
    if (data && sink) sink({ x: data.x, y: data.y });
  });
  await wg.begin();
  started = true;
  setPreviewVisible(showPreview);
}

function currentPrediction(): { x: number; y: number } | null {
  if (!wg || typeof wg.getCurrentPrediction !== 'function') return null;
  try { return wg.getCurrentPrediction() ?? null; } catch { return null; }
}

function setPreviewVisible(show: boolean): void {
  if (!wg) return;
  safeCall('showVideoPreview', show);
  safeCall('showVideo', show);
  safeCall('showPredictionPoints', show);
  safeCall('showFaceFeedbackBox', show);
  safeCall('showFaceOverlay', show);
}

function stop(): void {
  sink = null;
  if (!wg) return;
  try { wg.clearGazeListener(); wg.end(); } catch { /* ignore teardown races */ }
  wg = null;
  started = false;
}

export const webGazerAdapter: GazeAdapter = {
  kind: 'webgazer',
  trains: true,
  supported,
  start,
  stop,
  isRunning: () => started,
  setSink: (s) => { sink = s; },
  getSink: () => sink,
  currentPrediction,
  train: (x, y) => safeCall('recordScreenPosition', x, y, 'click'),
  validate: (captures: CalibrationCapture[], diagonalPx: number) => computeResidual(captures, diagonalPx),
  setPreviewVisible,
  pause: () => safeCall('pause'),
  resume: () => safeCall('resume'),
};
