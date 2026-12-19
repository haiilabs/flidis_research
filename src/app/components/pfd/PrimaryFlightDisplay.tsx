import React, { useRef, useCallback } from 'react';
import * as S from '../../styles';
import { AttitudeIndicator } from './AttitudeIndicator';
import { VerticalTape } from './VerticalTape';
import { HeadingIndicator } from './HeadingIndicator';
import { VSITape } from './VSITape';
import { TrackingTask, TrackingConfig, TrackingSample } from './TrackingTask';
import type { SessionSummary } from '../../utils/db';
import type { PrimaryTaskWindowEvent } from '../../hooks/usePrimaryControlTask';

export interface FlightData {
  pitch: number;
  roll: number;
  airspeed: number;
  altitude: number;
  heading: number;
  vsi: number;
}

export interface ActiveTargets {
  airspeed: boolean;
  altitude: boolean;
  heading: boolean;
  vsi: boolean;
}

export interface StagedValues {
  airspeed?: number;
  altitude?: number;
  heading?: number;
  vsi?: number;
}

export type TapeId = 'IAS' | 'ALT' | 'HDG' | 'VS';

interface PrimaryFlightDisplayProps {
  data: FlightData;
  trackingConfig?: TrackingConfig;
  activeTargets?: ActiveTargets;
  onTrackingSample?: (sample: TrackingSample) => void;
  onSessionEnd?: (summary: SessionSummary) => void;
  onPrimaryTaskWindow?: (event: PrimaryTaskWindowEvent) => void;
  calloutText?: string | null;
  showTrackingHud?: boolean;
  /** Override for the wall-clock used to timestamp window events. */
  getEventTime?: () => number;
  timeElapsed?: number;
  stagedValues?: StagedValues;
  onTapeClick?: (tape: TapeId) => void;
  /**
   * Vertical tapes: negative pixels = drag up (increase value).
   * Heading tape: positive pixels = drag right (increase value).
   */
  onTapeDrag?: (tape: TapeId, deltaPixels: number) => void;
  setStickInput:       (sx: number, sy: number, opts?: { mode?: 'absolute' }) => void;
  setDisturbanceRate:  (pitchDegPerSec: number, rollDegPerSec: number) => void;
  stepAttitude:        (dt: number) => void;
  stickXRef:           React.MutableRefObject<number>;
  stickYRef:           React.MutableRefObject<number>;
}

export const PrimaryFlightDisplay: React.FC<PrimaryFlightDisplayProps> = ({
  data,
  trackingConfig,
  activeTargets,
  onTrackingSample,
  onSessionEnd,
  onPrimaryTaskWindow,
  calloutText,
  showTrackingHud = true,
  getEventTime,
  timeElapsed = 0,
  stagedValues,
  onTapeClick,
  onTapeDrag,
  setStickInput,
  setDisturbanceRate,
  stepAttitude,
  stickXRef,
  stickYRef,
}) => {
  const dragStateRef = useRef<{
    tape: TapeId;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    moved: boolean;
  } | null>(null);

  const DRAG_THRESHOLD = 5;

  const handlePointerDown = useCallback((tape: TapeId, e: React.PointerEvent) => {
    if (!onTapeClick && !onTapeDrag) return;
    e.stopPropagation();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    dragStateRef.current = {
      tape, startX: e.clientX, startY: e.clientY,
      lastX: e.clientX, lastY: e.clientY, moved: false,
    };
  }, [onTapeClick, onTapeDrag]);

  const handlePointerMove = useCallback((tape: TapeId, e: React.PointerEvent) => {
    const ds = dragStateRef.current;
    if (!ds || ds.tape !== tape || !onTapeDrag) return;
    e.stopPropagation();

    const dx = e.clientX - ds.startX;
    const dy = e.clientY - ds.startY;
    if (!ds.moved && Math.abs(dx) + Math.abs(dy) < DRAG_THRESHOLD) return;
    ds.moved = true;

    const isHorizontal = tape === 'HDG';
    const delta = isHorizontal ? (e.clientX - ds.lastX) : (e.clientY - ds.lastY);
    ds.lastX = e.clientX;
    ds.lastY = e.clientY;
    if (delta !== 0) onTapeDrag(tape, delta);
  }, [onTapeDrag]);

  const handlePointerUp = useCallback((tape: TapeId, e: React.PointerEvent) => {
    const ds = dragStateRef.current;
    if (!ds || ds.tape !== tape) return;
    e.stopPropagation();
    (e.target as HTMLElement).releasePointerCapture(e.pointerId);
    if (!ds.moved && onTapeClick) onTapeClick(tape);
    dragStateRef.current = null;
  }, [onTapeClick]);

  const tapeHandlers = (tape: TapeId) => {
    if (!onTapeClick && !onTapeDrag) return {};
    return {
      onPointerDown: (e: React.PointerEvent) => handlePointerDown(tape, e),
      onPointerMove: (e: React.PointerEvent) => handlePointerMove(tape, e),
      onPointerUp:   (e: React.PointerEvent) => handlePointerUp(tape, e),
      style: { cursor: onTapeClick ? 'pointer' : undefined, touchAction: 'none' as const },
    };
  };

  const calloutPositionClass = showTrackingHud ? 'top-20' : 'top-6';
  const calloutWidthClass = showTrackingHud ? 'w-[min(48%,24rem)]' : 'w-[min(56%,26rem)]';

  return (
    <div className="w-full h-full bg-fds-surface overflow-hidden relative">
      <div className="absolute inset-0 z-0 pointer-events-none flex">
        <AttitudeIndicator pitch={data.pitch} roll={data.roll} pixelsPerDegree={12} />
      </div>

      {/* Attitude AOI marker: the central attitude-fixation region (aircraft
          symbol + pitch ladder), bounded so gaze here is distinct from the edge
          tapes and the heading tape. Invisible; measured via data-gaze-aoi. The
          full-bleed attitude background is NOT the AOI — it would span the whole
          viewport and overlap every other AOI. */}
      <div
        aria-hidden="true"
        data-gaze-aoi="Attitude"
        data-gaze-level="fine"
        data-gaze-parent="PFD"
        className="absolute top-16 bottom-28 left-1/4 right-1/4 z-0 pointer-events-none"
      />

      {/* Persistent Callout-banner AOI (ADR 0039): the visible banner is
          conditionally rendered, and measureGazeAois snapshots are last-measure-
          wins — a conditional tag is captured ~never (0/30 sessions). This
          invisible placeholder occupies the banner's fixed position with an
          explicit height approximating the rendered banner box (~64 px), so the
          AOI is content-invariant. Dwell binning gates hits to callout windows
          (change set 2). */}
      <div
        aria-hidden="true"
        data-gaze-aoi="Callout banner"
        data-gaze-level="coarse"
        className={`absolute left-1/2 ${calloutPositionClass} ${calloutWidthClass} -translate-x-1/2 h-16 pointer-events-none`}
      />

      {calloutText && (
        <div
          data-testid="pfd-callout-overlay"
          className={`absolute left-1/2 ${calloutPositionClass} z-30 ${calloutWidthClass} -translate-x-1/2 pointer-events-none`}
        >
          <div className="rounded-md border border-blue-300/70 bg-blue-950/80 px-4 py-2.5 text-center shadow-[0_0_24px_rgba(37,99,235,0.35)] backdrop-blur-sm">
            <div className="text-[10px] uppercase tracking-wider text-blue-200/80 font-bold">Callout</div>
            <div className="mt-1 font-mono text-sm font-bold text-blue-50">{calloutText}</div>
          </div>
        </div>
      )}

      <div
        className={`absolute left-6 lg:left-12 top-16 bottom-28 z-20 pointer-events-auto ${S.instrumentWrap}`}
        data-gaze-aoi="IAS"
        data-gaze-level="fine"
        data-gaze-parent="PFD"
        {...tapeHandlers('IAS')}
      >
        <VerticalTape
          value={data.airspeed}
          position="left"
          label="IAS"
          tickSpacing={2}
          majorTickSpacing={10}
          pixelsPerUnit={6}
          range={80}
          active={activeTargets?.airspeed}
          stagedValue={stagedValues?.airspeed}
        />
      </div>

      <div className="absolute inset-0 z-10 pointer-events-auto">
        <TrackingTask
          config={trackingConfig}
          flightData={data}
          showHud={showTrackingHud}
          onTrackingSample={onTrackingSample}
          onSessionEnd={onSessionEnd}
          onPrimaryTaskWindow={onPrimaryTaskWindow}
          getEventTime={getEventTime}
          timeElapsed={timeElapsed}
          setStickInput={setStickInput}
          setDisturbanceRate={setDisturbanceRate}
          stepAttitude={stepAttitude}
          stickXRef={stickXRef}
          stickYRef={stickYRef}
        />
      </div>

      <div className={`absolute right-6 lg:right-12 top-16 bottom-28 z-20 pointer-events-auto flex ${S.instrumentWrap}`}>
        <div
          {...tapeHandlers('ALT')}
          className="h-full"
          data-gaze-aoi="ALT"
          data-gaze-level="fine"
          data-gaze-parent="PFD"
        >
          <VerticalTape
            value={data.altitude}
            position="right"
            label="ALT"
            tickSpacing={20}
            majorTickSpacing={100}
            pixelsPerUnit={0.8}
            range={600}
            active={activeTargets?.altitude}
            stagedValue={stagedValues?.altitude}
          />
        </div>
        <div {...tapeHandlers('VS')} className="h-full">
          <VSITape vsi={data.vsi} active={activeTargets?.vsi} stagedValue={stagedValues?.vsi} />
        </div>
      </div>

      <div
        className={`absolute bottom-6 left-1/2 -translate-x-1/2 w-[60%] max-w-lg z-20 pointer-events-auto ${S.instrumentWrap}`}
        data-gaze-aoi="HDG"
        data-gaze-level="fine"
        data-gaze-parent="PFD"
        {...tapeHandlers('HDG')}
      >
        <HeadingIndicator heading={data.heading} pixelsPerDegree={6} active={activeTargets?.heading} stagedValue={stagedValues?.heading} />
      </div>
    </div>
  );
};
