import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MutableRefObject } from 'react';
import { isAnyGazeSupported, isGazeRunning, stopGaze, setGazeSink } from '../../../utils/gaze/gazeAdapter';
import {
  useGazeSourceStatus,
  resetGazeStatus,
  type GazeSource,
  type GazeHealth,
} from '../../../utils/gaze/gazeSource';
import { measureGazeAois } from '../PFDHost';
import { DB, type GazeAoi } from '../../../utils/db';

/**
 * Sub-tick gaze timestamp. The engine session clock (`engine.timeElapsed`,
 * mirrored in `timeElapsedRef`) only advances on the ~100 ms scheduling tick,
 * so multiple Tobii samples (≈33 Hz) that arrive within one tick would collapse
 * onto the same stamp — making the sample rate read ~10 Hz and quantising
 * gaze↔control alignment to ±100 ms. We refine the tick value by the wall-clock
 * elapsed (`performance.now()`) since that tick was recorded, keeping gaze on the
 * engine timeline while restoring its true resolution. The delta is clamped: a
 * stale tick reference (e.g. before the first session tick) must not inject a
 * huge offset, and a negative (clock-skew) delta must not move time backwards.
 */
export function gazeStampFromTick(engineTick: number, perfAtTick: number, perfNow: number): number {
  const delta = (perfNow - perfAtTick) / 1000;
  return engineTick + Math.min(Math.max(delta, 0), 0.25);
}

// Gaze-liveness stall threshold. Tobii streams at ~33 Hz (~30 ms between
// samples); blinks and saccades are sub-0.5 s, so even the largest normal gap
// is well under 2 s. A run of >2 s with NO sample therefore means the stream
// stalled (silent/dead), not a normal physiological gap — the watchdog latches
// the data-quality ref. This is distinct from connection health: the bridge can
// stay 'connected' while the sample stream goes silent (the bug this fixes).
const STALL_MS = 2000;

export interface GazeSession {
  gazeSupported: boolean;
  gazeOpen: boolean;
  setGazeOpen: (open: boolean) => void;
  gazeRunning: boolean;
  setGazeRunning: (running: boolean) => void;
  gazeStatus: { source: GazeSource | null; health: GazeHealth | null };
  handleGazeToggle: () => void;
  pfdViewportRef: MutableRefObject<HTMLDivElement | null>;
  controlPanelRef: MutableRefObject<HTMLDivElement | null>;
  gazeAoisRef: MutableRefObject<GazeAoi[] | null>;
  getGazeOutcome: () => { source: GazeSource | null; lost: boolean };
  resetForNewSession: () => void;
}

export function useGazeSession(
  sessionIdRef: MutableRefObject<string | null>,
  getTimeElapsed: () => number,
  logColumnVisible: boolean,
): GazeSession {
  // Live AOI geometry for gaze analysis. The PFD viewport + control-panel
  // elements are measured (viewport fractions) and kept current so whichever
  // finalise path fires can stamp the layout into the session summary; /results
  // then bins gaze into PFD-vs-panel dwell per callout. See measureGazeAois.
  const pfdViewportRef  = useRef<HTMLDivElement | null>(null);
  const controlPanelRef = useRef<HTMLDivElement | null>(null);
  const gazeAoisRef     = useRef<GazeAoi[] | null>(null);

  // Eye-tracking toggle, surfaced as a pill in the SessionBar (both views).
  // WebGazer is per-window, so this calibrates/captures in THIS window. The
  // pill toggles: off → open the calibration overlay; on → release the camera.
  // Entry gate = "some gaze source could work" (Tobii WebSocket OR webcam), not
  // just the default adapter's support — keeps the pill available so Tobii is
  // reachable even where webcam (getUserMedia) is unavailable.
  const gazeSupported = isAnyGazeSupported();
  const [gazeOpen, setGazeOpen]       = useState(false);
  const [gazeRunning, setGazeRunning] = useState(false);
  const gazeStatus = useGazeSourceStatus();
  // Latches true if the Tobii connection is lost at any point during a run; read
  // at finalise into SessionSummary.gazeLostDuringSession (4d consumes it).
  const gazeLostThisSessionRef = useRef(false);
  useEffect(() => {
    if (gazeStatus.health === 'lost') gazeLostThisSessionRef.current = true;
  }, [gazeStatus.health]);
  // Wall-clock (performance.now) of the most recent gaze sample, for the
  // liveness watchdog below. null = no sample seen yet this hook lifetime / since
  // a reset, so the watchdog stays quiet until the stream has actually started.
  const lastGazeAtRef = useRef<number | null>(null);
  const handleGazeToggle = useCallback(() => {
    if (isGazeRunning()) {
      stopGaze();
      setGazeRunning(false);
      setGazeOpen(false);
      resetGazeStatus();
    } else {
      setGazeOpen(true);
    }
  }, []);

  // Keep the gaze AOI geometry current. Measured after layout and re-measured on
  // any size change (window resize, or the researcher-only log column toggling
  // the PFD width). Cheap, and only read at finalise — harmless when no gaze is
  // captured; useful (PFD-vs-panel dwell) when it is.
  useLayoutEffect(() => {
    const measure = (): void => {
      gazeAoisRef.current = measureGazeAois(document, {
        width: window.innerWidth, height: window.innerHeight,
      }) ?? gazeAoisRef.current;
    };
    measure();
    let observer: ResizeObserver | undefined;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => measure());
      if (pfdViewportRef.current) observer.observe(pfdViewportRef.current);
      if (controlPanelRef.current) observer.observe(controlPanelRef.current);
    }
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  // logColumnVisible toggles the researcher log column, reflowing the PFD width.
  }, [logColumnVisible]);

  // Route live webcam gaze (when the experimenter has calibrated via
  // /gaze-check, so WebGazer is running) to the active session, stamped on the
  // session-relative clock so it aligns with tracking_samples / task_intervals.
  // Inert when no session is active (sessionIdRef null) or gaze isn't running
  // (the WebGazer listener never fires) — gaze remains fully opt-in.
  useEffect(() => {
    setGazeSink(({ x, y }) => {
      const sid = sessionIdRef.current;
      if (sid) DB.logGaze(sid, { x, y, t: getTimeElapsed(), vw: window.innerWidth, vh: window.innerHeight });
      // Liveness heartbeat for the stall watchdog — stamped on EVERY sample,
      // not just logged ones, so the watchdog measures stream silence per se.
      lastGazeAtRef.current = performance.now();
    });
    return () => setGazeSink(null);
  }, [getTimeElapsed]);

  // Liveness watchdog. Connection health (gazeStatus.health, owned by
  // onConnectionChange) can stay 'connected' while the Tobii sample stream goes
  // silent — observed in a real session (44 s mid-run gap; died ~20 s before the
  // end) where gazeLostDuringSession came back undefined. While a session is
  // active AND gaze is running AND at least one sample has been seen, if no
  // sample has arrived for >STALL_MS we latch the SAME data-quality ref the
  // connection-loss effect uses. We only LATCH the ref here — we never write
  // setGazeHealth/connection state, which onConnectionChange owns (writing it
  // from here would create a fight). The ref flows to
  // summary.gazeLostDuringSession and the cohort flag.
  useEffect(() => {
    const id = setInterval(() => {
      if (
        sessionIdRef.current != null &&
        isGazeRunning() &&
        lastGazeAtRef.current != null &&
        performance.now() - lastGazeAtRef.current > STALL_MS
      ) {
        gazeLostThisSessionRef.current = true;
      }
    }, 1000);
    return () => clearInterval(id);
  }, []);

  const getGazeOutcome = useCallback(
    () => ({ source: gazeStatus.source, lost: gazeLostThisSessionRef.current }),
    [gazeStatus],
  );

  const resetForNewSession = useCallback(() => {
    gazeLostThisSessionRef.current = false;
    lastGazeAtRef.current = null;
  }, []);

  return {
    gazeSupported,
    gazeOpen,
    setGazeOpen,
    gazeRunning,
    setGazeRunning,
    gazeStatus,
    handleGazeToggle,
    pfdViewportRef,
    controlPanelRef,
    gazeAoisRef,
    getGazeOutcome,
    resetForNewSession,
  };
}
