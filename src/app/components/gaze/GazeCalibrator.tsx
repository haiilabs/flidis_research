/**
 * Reusable WebGazer calibration + validation flow: consent → 9-point calibration
 * → centre-target validation → live preview + quality readout.
 *
 * WebGazer is a PER-WINDOW singleton (the adapter's module state is per browsing
 * context), so calibration must happen in the window that will host the session.
 * This component is mounted in both:
 *   - the standalone /gaze-check page (researcher window / single-screen use), and
 *   - the PFDHost gaze overlay (the single in-window session view; calibration
 *     runs in whichever window hosts the trial).
 *
 * It borrows the global gaze sink while mounted and RESTORES the prior sink on
 * unmount (rather than nulling it), so calibrating mid-session doesn't clobber
 * PFDHost's DB.logGaze sink and silently stop capture. Privacy: the webcam video
 * never leaves the browser; only gaze coordinates are used.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  isWebcamGazeSupported, startGaze, stopGaze, recordCalibrationPoint, setGazeSink, getGazeSink, validateGaze, getActiveAdapter,
} from '../../utils/gaze/gazeAdapter';
import { selectTobii, selectWebcam, getGazeStatus, setGazeHealth, resetGazeStatus } from '../../utils/gaze/gazeSource';
import { ninePointGrid, type Point, type CalibrationQuality } from '../../utils/gaze/calibration';
import { runDwellValidation, DEFAULT_DWELL_TIMING, type DwellControl } from '../../utils/gaze/dwellValidation';

type Phase = 'idle' | 'starting' | 'calibrating' | 'validating' | 'validating-walk' | 'ready' | 'error' | 'device-unreachable';
const CLICKS_PER_POINT = 5;
const VALIDATE_MS = 2000;

export interface GazeCalibratorProps {
  /** Fired after validation completes, with the quality reading. */
  onReady?: (quality: CalibrationQuality) => void;
  /** Fired when the camera is released via "Stop gaze". */
  onStopped?: () => void;
  /** Fired when the user cancels the unreachable dialog (close the overlay). */
  onCancel?: () => void;
  /** Extra controls shown in the ready state (e.g. a "Return to trial" button). */
  readyExtra?: React.ReactNode;
  /**
   * Show WebGazer's webcam face-feedback preview. Default true (dev mode —
   * useful for framing the face). Participant mode passes false: the live video
   * would distract the participant during the trial, so it's suppressed entirely
   * (tracking still runs; only the preview is hidden).
   */
  showVideoPreview?: boolean;
}

export const GazeCalibrator: React.FC<GazeCalibratorProps> = ({ onReady, onStopped, onCancel, readyExtra, showVideoPreview = true }) => {
  const [phase, setPhase]       = useState<Phase>('idle');
  const [error, setError]       = useState<string | null>(null);
  const [pointIdx, setPointIdx] = useState(0);
  const [clicks, setClicks]     = useState(0);
  const [quality, setQuality]   = useState<CalibrationQuality | null>(null);
  const [live, setLive]         = useState<{ x: number; y: number } | null>(null);
  const [sub, setSub]           = useState<'settle' | 'collect'>('settle');

  const grid = useRef<Point[]>([]);
  const rafRef = useRef<number | null>(null);
  // Live gaze comes from WebGazer's listener (its reliable data path), not
  // getCurrentPrediction(). The sink updates latestRef every frame; during
  // validation we also append into collectRef.
  const latestRef  = useRef<{ x: number; y: number } | null>(null);
  const collectRef = useRef<{ x: number; y: number }[] | null>(null);
  // The sink that was in place before this calibrator took over (e.g. PFDHost's
  // DB.logGaze sink, when calibrating mid-session). Restored on unmount.
  const priorSinkRef = useRef<ReturnType<typeof getGazeSink>>(null);
  // Cooperative cancellation for the Tobii dwell walk: `aborted` (unmount/route
  // change) ends it; `skipRequested` (operator presses Space) hastens the active
  // wait so a stuck dot never strands the session.
  const dwellControl = useRef<DwellControl>({ aborted: false, skipRequested: false });

  // Webcam-specific capability (getUserMedia). The calibrator's PRIMARY path is
  // Tobii (selected on mount, started via begin()), which does NOT depend on the
  // webcam — so this only gates the webcam fallback, never the whole component.
  const webcamSupported = isWebcamGazeSupported();

  // Stop the live-preview loop on unmount and RESTORE the prior sink, leaving
  // gaze RUNNING so a calibration here carries into the session.
  useEffect(() => {
    priorSinkRef.current = getGazeSink();
    return () => {
      dwellControl.current.aborted = true;
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      setGazeSink(priorSinkRef.current);
    };
  }, []);

  // Tobii is the primary source — select it when the calibrator opens so begin()
  // attempts the bridge first. Webcam is reached only via the dialog's choice.
  useEffect(() => { selectTobii(); }, []);

  // Operator force-advance: Space hastens the current dwell wait. Window-level so
  // it works regardless of focus; only armed during the walk.
  useEffect(() => {
    if (phase !== 'validating-walk') return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.code === 'Space') { e.preventDefault(); dwellControl.current.skipRequested = true; }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phase]);

  // Hide the (centered) WebGazer video while dots are showing so it never
  // occludes a calibration point; the CSS keys off this body class.
  useEffect(() => {
    const calibrating = phase === 'calibrating' || phase === 'validating' || phase === 'validating-walk';
    document.body.classList.toggle('gaze-calibrating', calibrating);
    return () => document.body.classList.remove('gaze-calibrating');
  }, [phase]);

  const begin = useCallback(async () => {
    setError(null);
    setPhase('starting');
    try {
      await startGaze(showVideoPreview);
      setGazeHealth('connected');            // the only 'connected' signal for webcam (no bridge callback)
      setGazeSink(g => {
        latestRef.current = g;
        // Drop Tobii-invalid samples (blinks / off-tracker) from validation
        // collection; WebGazer omits `valid`, so this is a no-op there.
        if (collectRef.current && g.valid !== false) collectRef.current.push(g);
      });
      grid.current = ninePointGrid(window.innerWidth, window.innerHeight, 0.1);
      setPointIdx(0); setClicks(0);
      if (getActiveAdapter().trains) {
        setPhase('calibrating');     // WebGazer: click-to-train (unchanged)
      } else {
        void startDwellWalk();       // Tobii: click-free dwell validation
      }
    } catch (e) {
      if (getGazeStatus().source === 'tobii') {
        setPhase('device-unreachable');
      } else {
        setError(e instanceof Error ? e.message : 'Failed to start gaze tracking.');
        setPhase('error');
      }
    }
  // startDwellWalk is read at call-time (post-mount), not at render — the same
  // binding-capture pattern as runValidation→startLiveLoop below.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showVideoPreview]);

  // Calibration: click each dot CLICKS_PER_POINT times.
  const onCalibrationClick = (pt: Point): void => {
    recordCalibrationPoint(pt.x, pt.y);
    const next = clicks + 1;
    if (next >= CLICKS_PER_POINT) {
      if (pointIdx + 1 >= grid.current.length) { void runValidation(); }
      else { setPointIdx(pointIdx + 1); setClicks(0); }
    } else {
      setClicks(next);
    }
  };

  // Validation: collect listener gaze against the centre target for VALIDATE_MS.
  const runValidation = useCallback(async (): Promise<void> => {
    setPhase('validating');
    const target: Point = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
    collectRef.current = [];
    await new Promise<void>(resolve => setTimeout(resolve, VALIDATE_MS));
    const samples = collectRef.current ?? [];
    collectRef.current = null;
    const diagonal = Math.hypot(window.innerWidth, window.innerHeight);
    const q = validateGaze([{ target, samples }], diagonal);
    setQuality(q);
    setPhase('ready');
    startLiveLoop();
    onReady?.(q);
  // onReady is a stable-enough callback from the caller; we intentionally read it
  // at call time. eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onReady]);

  const startLiveLoop = useCallback((): void => {
    const tick = (): void => {
      setLive(latestRef.current);
      rafRef.current = requestAnimationFrame(tick);
    };
    tick();
  }, []);

  // Tobii path: walk the 9-point grid hands-free. Each dot settles then collects
  // a timed window (no spatial gating → unbiased residual; the sink drops
  // valid===false). All captures feed one across-screen residual — replacing the
  // WebGazer-only centre `runValidation` for Tobii.
  const startDwellWalk = useCallback(async (): Promise<void> => {
    const control = dwellControl.current;
    control.aborted = false;
    control.skipRequested = false;
    collectRef.current = null;          // ensure no stray buffer survives into the walk
    setSub('settle'); setPointIdx(0);
    setPhase('validating-walk');

    // Real interruptible sleep: resolves on the timer OR as soon as the operator
    // presses Space / the component unmounts (polled).
    const sleep = (ms: number): Promise<void> => new Promise<void>(resolve => {
      const done = (): void => { clearTimeout(timer); clearInterval(poll); resolve(); };
      const timer = window.setTimeout(done, ms);
      const poll = window.setInterval(() => {
        if (control.skipRequested || control.aborted) done();
      }, 30);
    });

    const captures = await runDwellValidation(grid.current, DEFAULT_DWELL_TIMING, {
      sleep,
      beginCollect: () => { collectRef.current = []; },
      endCollect:   () => { const s = collectRef.current ?? []; collectRef.current = null; return s; },
      onPoint:      (idx, s) => { setPointIdx(idx); setSub(s); },
    }, control);

    if (control.aborted) return;
    const diagonal = Math.hypot(window.innerWidth, window.innerHeight);
    const q = validateGaze(captures, diagonal);
    setQuality(q);
    setPhase('ready');
    startLiveLoop();
    onReady?.(q);
  // onReady/startLiveLoop read at call-time; same pattern as runValidation.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onReady]);

  const target = grid.current[pointIdx];

  return (
    <div className="space-y-3">
      {/* WebGazer injects its own video DOM (default: small, top-left). Center +
          enlarge it as face-feedback, but make it click-through and HIDE it
          during calibration/validation so it never covers a calibration dot
          (tracking continues underneath — only the preview is hidden). */}
      <style>{`
        ${showVideoPreview ? `
        #webgazerVideoContainer {
          position: fixed !important;
          left: 50% !important; top: 24px !important;
          right: auto !important; bottom: auto !important;
          transform: translateX(-50%) scale(1.5) !important;
          transform-origin: top center !important;
          z-index: 40 !important;
          pointer-events: none !important;
          box-shadow: 0 0 0 2px rgba(6,182,212,0.5);
        }
        body.gaze-calibrating #webgazerVideoContainer { display: none !important; }
        ` : `
        /* Participant view: never show the webcam preview — it distracts.
           Tracking continues; only the visible video element is hidden. */
        #webgazerVideoContainer { display: none !important; }
        `}
        /* Hide WebGazer's own red prediction dot — it confuses calibration
           ("am I meant to aim it?"). We show our own green dot for the live check. */
        #webgazerGazeDot { display: none !important; }
      `}</style>

      {phase === 'idle' && (
        <button type="button" className="px-4 py-2 rounded-md bg-fds-accent text-black font-semibold text-sm" onClick={begin}>Start eye tracking</button>
      )}
      {phase === 'starting' && (
        <p className="text-sm text-fds-text-muted">
          {getGazeStatus().source === 'webcam'
            ? 'Starting camera… allow the permission prompt (give WebGazer a moment to load its model).'
            : 'Connecting to Tobii Eye Tracker…'}
        </p>
      )}

      {phase === 'device-unreachable' && (
        <div className="space-y-3">
          <p className="text-sm text-fds-error font-semibold">Tobii Eye Tracker is unreachable or not connected.</p>
          <p className="text-xs text-fds-text-muted">
            Check that the eye tracker is plugged in and the bridge is running, then retry — or continue with the webcam instead.
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="px-3 py-1.5 rounded-md bg-fds-accent text-black font-semibold text-sm" onClick={begin}>Retry</button>
            {/* Only offer the webcam fallback where getUserMedia is available —
                on an insecure-origin LAN deployment it isn't, so showing it would
                dead-end the operator on an impossible path. Retry/Cancel remain. */}
            {webcamSupported && (
              <button type="button" className="px-3 py-1.5 rounded-md border border-fds-border text-fds-text text-sm" onClick={() => { selectWebcam(); void begin(); }}>Use webcam instead</button>
            )}
            <button type="button" className="px-3 py-1.5 rounded-md border border-fds-border text-fds-text-muted text-sm" onClick={() => { resetGazeStatus(); onCancel?.(); }}>Cancel</button>
          </div>
        </div>
      )}

      {phase === 'error'      && <p className="text-sm text-fds-error">{error}</p>}

      {phase === 'validating' && (
        <div className="fixed inset-0 z-50 bg-fds-surface/85 flex items-center justify-center">
          <div className="w-12 h-12 rounded-full bg-fds-staged ring-8 ring-fds-staged/25 shadow-[0_0_24px_rgba(245,158,11,0.6)] animate-pulse" />
          <p className="absolute bottom-10 left-1/2 -translate-x-1/2 text-base text-fds-text">Hold your gaze on the dot…</p>
        </div>
      )}

      {phase === 'validating-walk' && grid.current[pointIdx] && (
        <div className="fixed inset-0 z-50 bg-fds-surface/85">
          <div className="absolute bottom-10 left-1/2 -translate-x-1/2 text-center">
            <p className="text-base text-fds-text">Look at the dot</p>
            <p className="mt-1 text-xs text-fds-text-muted">
              Point <span className="font-mono">{pointIdx + 1}/{grid.current.length}</span>
              &nbsp;·&nbsp;<span className="text-fds-text-secondary">operator: press Space to skip</span>
            </p>
          </div>
          <div
            aria-label={`Validation point ${pointIdx + 1}`}
            className={`absolute w-12 h-12 rounded-full -translate-x-1/2 -translate-y-1/2 animate-pulse ${
              sub === 'collect'
                ? 'bg-fds-staged ring-8 ring-fds-staged/25 shadow-[0_0_24px_rgba(245,158,11,0.6)]'
                : 'bg-fds-accent ring-8 ring-fds-accent/25 shadow-[0_0_24px_rgba(6,182,212,0.6)]'
            }`}
            style={{ left: grid.current[pointIdx].x, top: grid.current[pointIdx].y }}
          />
        </div>
      )}

      {phase === 'calibrating' && target && (
        <div className="fixed inset-0 z-50 bg-fds-surface/85">
          <div className="absolute bottom-10 left-1/2 -translate-x-1/2 text-center">
            <p className="text-base text-fds-text">
              Look straight at the blue dot and click it&nbsp;&nbsp;
              <span className="font-mono text-fds-accent">{clicks}/{CLICKS_PER_POINT}</span>
              &nbsp;·&nbsp;point <span className="font-mono">{pointIdx + 1}/{grid.current.length}</span>
            </p>
            <p className="mt-1 text-xs text-fds-text-muted">Keep your eyes on the dot as you click — don't aim anything.</p>
          </div>
          <button
            type="button"
            aria-label={`Calibration point ${pointIdx + 1}`}
            onClick={() => onCalibrationClick(target)}
            className="absolute w-12 h-12 rounded-full bg-fds-accent ring-8 ring-fds-accent/25 shadow-[0_0_24px_rgba(6,182,212,0.6)] -translate-x-1/2 -translate-y-1/2 animate-pulse"
            style={{ left: target.x, top: target.y }}
          />
        </div>
      )}

      {phase === 'ready' && (
        <div className="space-y-3">
          {quality && (
            <div className="text-sm font-mono text-fds-text-secondary">
              <span className={quality.pass ? 'text-fds-success' : 'text-fds-error'}>
                {quality.rating.toUpperCase()}{quality.pass ? ' ✓' : ' — recalibrate'}
              </span>
              {' · '}mean error {Number.isFinite(quality.errorPx) ? `${quality.errorPx.toFixed(0)} px (${(quality.errorFrac * 100).toFixed(1)}% of screen)` : 'n/a'}
              <div className="mt-1 text-[11px] text-fds-text-muted">Target: ≤12% of screen (usable) · ≤7% (excellent). Even lighting + a still head help most.</div>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="button" className="px-3 py-1.5 rounded-md border border-fds-border text-fds-text text-sm" onClick={begin}>Recalibrate</button>
            <button type="button" className="px-3 py-1.5 rounded-md border border-fds-border text-fds-text-muted text-sm" onClick={() => { stopGaze(); setLive(null); setQuality(null); setPhase('idle'); onStopped?.(); }}>Stop gaze (release camera)</button>
            {readyExtra}
          </div>
          <p className="text-[11px] text-fds-text-muted">
            Gaze stays running when you leave this view so the session can capture it. Click “Stop gaze” to release the camera.
          </p>
          {live && (
            <div
              className="fixed w-4 h-4 rounded-full bg-fds-success/70 ring-2 ring-white pointer-events-none z-40 -translate-x-1/2 -translate-y-1/2"
              style={{ left: live.x, top: live.y }}
              aria-hidden="true"
            />
          )}
        </div>
      )}
    </div>
  );
};
