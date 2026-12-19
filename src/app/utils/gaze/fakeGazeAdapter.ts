/**
 * In-memory GazeAdapter for headless tests (and dev without a camera). Scriptable
 * prediction + manual `emit()`; `validate()` uses the real calibration scoring.
 */
import type { GazeAdapter, GazeSink, RawGaze } from './gazeAdapter';
import { computeResidual } from './calibration';

export interface FakeGazeAdapter extends GazeAdapter {
  emit(g: RawGaze): void;
  setPrediction(p: { x: number; y: number } | null): void;
}

export function createFakeGazeAdapter(opts: { trains?: boolean } = {}): FakeGazeAdapter {
  let sink: GazeSink | null = null;
  let prediction: { x: number; y: number } | null = null;
  let running = false;
  return {
    kind: 'tobii',                       // stands in for the not-yet-built Tobii adapter
    trains: opts.trains ?? false,
    supported: () => true,
    start: async () => { running = true; },
    stop: () => { running = false; sink = null; },
    isRunning: () => running,
    setSink: (s) => { sink = s; },
    getSink: () => sink,
    currentPrediction: () => prediction,
    validate: (captures, diagonalPx) => computeResidual(captures, diagonalPx),
    emit: (g) => sink?.(g),
    setPrediction: (p) => { prediction = p; },
  };
}
