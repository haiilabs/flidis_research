/**
 * The source-agnostic gaze contract. WebGazer and (in #4) Tobii each implement
 * `GazeAdapter`; the facade below re-exports the historical function names and
 * delegates to the active adapter, so consumers stay source-unaware. The
 * consumer still stamps the session clock (ADR 0024 §3) — adapters never own it.
 */
import type { CalibrationCapture, GazeResidual, Point } from './calibration';
import { webGazerAdapter } from './webgazerAdapter';
import { isTobiiSupported } from './tobiiAdapter';

export interface HeadPose { yaw: number; pitch: number; roll: number }

/** A live gaze sample in screen px. `valid`/`headPose` are optional source extras
 *  (Tobii sets them; WebGazer omits them — an absent `valid` means valid). */
export interface RawGaze {
  x: number;
  y: number;
  valid?: boolean;
  headPose?: HeadPose;
}

/** Sink for live gaze. The CONSUMER stamps the session clock. */
export type GazeSink = (g: RawGaze) => void;

export interface GazeAdapter {
  readonly kind: 'webgazer' | 'tobii';
  readonly trains: boolean;                                // WebGazer true, Tobii false
  supported(): boolean;
  start(showPreview?: boolean): Promise<void>;
  stop(): void;
  isRunning(): boolean;
  setSink(s: GazeSink | null): void;
  getSink(): GazeSink | null;
  currentPrediction(): Point | null;
  train?(x: number, y: number): void;                       // WebGazer only
  validate(captures: CalibrationCapture[], screenDiagonalPx: number): GazeResidual;
  setPreviewVisible?(show: boolean): void;                  // WebGazer; Tobii omits
  pause?(): void;
  resume?(): void;
}

export type { CalibrationCapture, GazeResidual, Point } from './calibration';

// ── Active-adapter selection + facade ────────────────────────────────────────
let active: GazeAdapter = webGazerAdapter;

// The live session sink is owned HERE (durably), not per-adapter. The consumer
// registers it once (PFDHost's DB.logGaze sink); the facade re-applies it to
// whichever adapter becomes active. Without this, a source swap (webcam→Tobii)
// or a fresh Tobii adapter on re-calibration leaves the new adapter with no
// sink, and a terminal Tobii close (which nulls its own sink) silently severs
// capture for every later session — the calibrator would then save/restore that
// null. Keeping the sink at the facade makes capture survive adapter changes.
let currentSink: GazeSink | null = null;

export function setActiveAdapter(a: GazeAdapter): void { active = a; a.setSink(currentSink); }
export function getActiveAdapter(): GazeAdapter { return active; }

/** True if the CURRENTLY-ACTIVE adapter is usable here. Source-specific. */
export function isGazeSupported(): boolean { return active.supported(); }

/** True if the webcam (WebGazer) source could work here (getUserMedia). Used to
 *  gate the webcam-specific fallback only — NOT the overall gaze entry. */
export function isWebcamGazeSupported(): boolean { return webGazerAdapter.supported(); }

/** True if ANY gaze source could work here — the entry gate for a Tobii-primary
 *  instrument. Tobii (WebSocket) is checked WITHOUT instantiating a bridge, so on
 *  an insecure-origin LAN deployment (navigator.mediaDevices undefined → webcam
 *  unsupported) the gaze pill stays available and Tobii remains reachable. */
export function isAnyGazeSupported(): boolean {
  return isTobiiSupported() || webGazerAdapter.supported();
}
export function startGaze(showPreview?: boolean): Promise<void> { return active.start(showPreview); }
export function stopGaze(): void { active.stop(); }
export function isGazeRunning(): boolean { return active.isRunning(); }
export function setGazeSink(s: GazeSink | null): void { currentSink = s; active.setSink(s); }
export function getGazeSink(): GazeSink | null { return currentSink; }
export function currentPrediction(): Point | null { return active.currentPrediction(); }
export function recordCalibrationPoint(x: number, y: number): void { active.train?.(x, y); }
export function setPreviewVisible(show: boolean): void { active.setPreviewVisible?.(show); }
export function pauseGaze(): void { active.pause?.(); }
export function resumeGaze(): void { active.resume?.(); }
export function validateGaze(captures: CalibrationCapture[], screenDiagonalPx: number): GazeResidual {
  return active.validate(captures, screenDiagonalPx);
}
