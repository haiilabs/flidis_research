/**
 * The Tobii implementation of GazeAdapter. It wraps tobiiBridgeClient (which
 * owns the WebSocket + handshake) and presents gaze to the existing pipeline:
 * normalized 0–1 samples are mapped to browser-viewport px (under the
 * fullscreen assumption, with a warn-guard) and pushed to the sink the consumer
 * sets. Tobii self-calibrates, so it does not train — validate() scores the
 * 9-point routine via the shared computeResidual (ADR 0025 §3).
 *
 * v1 timing: the consumer stamps the session clock at sink time (unchanged); the
 * handshake offset/RTT are logged-only diagnostics (lastClock()). Invalid
 * samples are dropped (the v1 sink can't persist validity) but counted in
 * validSampleFraction(). See the 4a design spec.
 */
import type { GazeAdapter, GazeSink, Point } from './gazeAdapter';
import { computeResidual, type CalibrationCapture, type GazeResidual } from './calibration';
import { createTobiiBridgeClient, type TobiiBridgeClient, type TobiiBridgeClientOptions } from './tobiiBridgeClient';
import type { ClockOffsetResult } from './computeClockOffset';
import type { SampleMsg } from './tobiiProtocol';

export interface TobiiAdapter extends GazeAdapter {
  /** Last clock-sync result (diagnostics; not used to stamp samples in v1). */
  lastClock(): ClockOffsetResult | null;
  /** Running valid/total sample fraction; NaN before any sample. Distinct from
   *  gazeAnalysis.validFraction (which is window-based over stored samples). */
  validSampleFraction(): number;
}

/** Tobii availability is purely "can we open a WebSocket?" (the bridge is local,
 *  reached over ws://). It is intentionally NOT keyed to webcam/getUserMedia, so
 *  Tobii stays reachable on insecure-origin LAN deployments where
 *  navigator.mediaDevices is undefined. Standalone (no bridge instance needed) so
 *  the facade can probe availability without constructing an adapter/client. */
export function isTobiiSupported(): boolean { return typeof WebSocket !== 'undefined'; }

/** True if the browser viewport covers ≥95% of the screen in both axes. */
function isViewportFillingScreen(): boolean {
  if (typeof screen === 'undefined') return true;
  const sw = screen.width;
  const sh = screen.height;
  if (!sw || !sh) return true;
  return window.innerWidth >= sw * 0.95 && window.innerHeight >= sh * 0.95;
}

export function createTobiiAdapter(
  options?: TobiiBridgeClientOptions & {
    /** Connection-state notifications for the UI (4b). Not a bridge-client option. */
    onConnectionChange?: (state: 'connected' | 'reconnecting' | 'lost') => void;
  },
): TobiiAdapter {
  const { onConnectionChange, ...clientOptions } = options ?? {};
  let sink: GazeSink | null = null;
  let client: TobiiBridgeClient | null = null;
  let running = false;
  let prediction: Point | null = null;
  let clock: ClockOffsetResult | null = null;
  let validCount = 0;
  let totalCount = 0;
  let stopping = false;

  function handleSample(s: SampleMsg): void {
    totalCount += 1;
    if (!s.valid || s.x == null || s.y == null) return;  // dropped (counted in total)
    validCount += 1;
    // Forward a bare {x,y}: an absent RawGaze.valid means "valid" (gazeAdapter.ts),
    // so reaching the sink implicitly communicates validity. Enriching RawGaze with
    // valid/headPose/device-timestamp is deferred (spec §7) — the v1 sink can't
    // persist them.
    const px: Point = { x: s.x * window.innerWidth, y: s.y * window.innerHeight };
    prediction = px;
    sink?.(px);
  }

  return {
    kind: 'tobii',
    trains: false,
    supported: isTobiiSupported,
    start: async (_showPreview?: boolean): Promise<void> => {
      if (running) return;
      running = true;  // claim the slot BEFORE the await so a concurrent start() (e.g. React StrictMode double-invoke) can't orphan a second bridge client
      if (!isViewportFillingScreen()) {
        console.warn('Tobii gaze mapping assumes a fullscreen viewport; the window appears windowed — gaze will be offset.');
      }
      validCount = 0; totalCount = 0; prediction = null;
      stopping = false;
      client = createTobiiBridgeClient({
        onSample: handleSample,
        onReady: (info) => { clock = info.clock; onConnectionChange?.('connected'); },
        onError: (e) => { console.error('[tobii] bridge error', e); },
        onClosed: (info) => {
          if (info.willReconnect) { onConnectionChange?.('reconnecting'); return; }
          running = false; sink = null;
          if (!stopping) onConnectionChange?.('lost');  // suppress on user-initiated stop
        },
      }, clientOptions);
      try {
        await client.start();
      } catch (e) {
        running = false;
        client = null;
        throw e;
      }
    },
    stop: (): void => { stopping = true; client?.stop(); client = null; sink = null; prediction = null; running = false; },
    isRunning: () => running,
    setSink: (s: GazeSink | null) => { sink = s; },
    getSink: () => sink,
    currentPrediction: () => prediction,
    validate: (captures: CalibrationCapture[], screenDiagonalPx: number): GazeResidual =>
      computeResidual(captures, screenDiagonalPx),
    lastClock: () => clock,
    validSampleFraction: () => (totalCount === 0 ? NaN : validCount / totalCount),
  };
}
