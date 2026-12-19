/**
 * TrackingTask
 *
 * Thin renderer for the primary continuous-control HUD. All runtime
 * concerns (frame loop, metric accumulators, status transitions, sample
 * emission, input capture) live in `usePrimaryControlTask`; this
 * component reads the hook's HUD state and draws the reticle + chips.
 */

import React from 'react';
import type { TrackingSample, SessionSummary } from '../../utils/db';
import type { PrimaryTaskConfig } from '../../sim/primaryControl';
import {
  usePrimaryControlTask,
  type PrimaryTaskWindowEvent,
} from '../../hooks/usePrimaryControlTask';

export interface TrackingConfig {
  visibility:        'show' | 'hide';
  status:            'stopped' | 'running' | 'paused';
  sensitivity:       number;
  resolverMode?:     'auto' | 'manual';
  disturbance?:      { preset: string };
  disturbanceActive?: boolean;
  primaryTask?:      PrimaryTaskConfig;
}

export type { TrackingSample };

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

interface TrackingTaskProps {
  config?: TrackingConfig;
  flightData?: { pitch: number; roll: number; airspeed?: number; altitude?: number };
  showHud?: boolean;
  onTrackingSample?: (sample: TrackingSample) => void;
  onSessionEnd?:     (summary: SessionSummary) => void;
  onPrimaryTaskWindow?: (event: PrimaryTaskWindowEvent) => void;
  getEventTime?:        () => number;
  timeElapsed?:      number;
  setStickInput:       (sx: number, sy: number, opts?: { mode?: 'absolute' }) => void;
  setDisturbanceRate:  (pitchDegPerSec: number, rollDegPerSec: number) => void;
  stepAttitude:        (dt: number) => void;
  stickXRef:           React.MutableRefObject<number>;
  stickYRef:           React.MutableRefObject<number>;
}

export const TrackingTask: React.FC<TrackingTaskProps> = ({
  config,
  flightData,
  showHud = true,
  onTrackingSample,
  onSessionEnd,
  onPrimaryTaskWindow,
  getEventTime,
  timeElapsed = 0,
  setStickInput,
  setDisturbanceRate,
  stepAttitude,
  stickXRef,
  stickYRef,
}) => {
  const visibility   = config?.visibility   ?? 'show';
  const status       = config?.status       ?? 'running';
  const resolverMode = 'manual';

  const { hud, primaryTask } = usePrimaryControlTask({
    status,
    sensitivity:       config?.sensitivity,
    resolverMode,
    disturbanceActive: config?.disturbanceActive,
    primaryTask:       config?.primaryTask,
    flightData,
    timeElapsed,
    onTrackingSample,
    onSessionEnd,
    onPrimaryTaskWindow,
    getEventTime,
    setStickInput,
    setDisturbanceRate,
    stepAttitude,
    stickXRef,
    stickYRef,
  });

  if (visibility === 'hide') return null;

  const targetLeftPx = clamp(hud.targetRoll * 4, -120, 120);
  const targetTopPx = clamp(-hud.targetPitch * 4, -90, 90);
  const taskLabel = primaryTask.kind.replace('-', ' ');
  const showTargetCue = status !== 'stopped';

  return (
    <div className="absolute inset-0 z-30 pointer-events-none flex flex-col justify-start items-center pt-2 overflow-hidden">
      {showTargetCue && (
        <>
          <div className="absolute left-1/2 top-1/2 w-8 h-8 -translate-x-1/2 -translate-y-1/2 border border-white/35 rounded-full" />
          <div
            className={`absolute left-1/2 top-1/2 w-10 h-10 -translate-x-1/2 -translate-y-1/2 border-2 rounded-full shadow-[0_0_12px_rgba(0,0,0,0.55)] ${
              hud.holdComplete ? 'border-emerald-300' : 'border-cyan-300'
            }`}
            style={{
              marginLeft: targetLeftPx,
              marginTop: targetTopPx,
            }}
          >
            <div className="absolute left-1/2 top-0 bottom-0 w-px -translate-x-1/2 bg-current text-cyan-300/80" />
            <div className="absolute top-1/2 left-0 right-0 h-px -translate-y-1/2 bg-current text-cyan-300/80" />
          </div>
        </>
      )}
      {showHud && (
      <div className="flex flex-col items-center gap-1">
        <div className="font-mono text-[10px] font-bold px-2 py-0.5 rounded bg-black/80 border border-slate-700 backdrop-blur-sm z-40 transition-colors shadow-lg">
          {status === 'stopped' ? (
            <span className="text-neutral-400">TRACKING: STOPPED</span>
          ) : status === 'paused' ? (
            <span className="text-yellow-400">TRACKING: PAUSED</span>
          ) : (
            <span className="text-amber-400">TRACKING: MANUAL</span>
          )}
        </div>

        {status !== 'stopped' && visibility === 'show' && (
          <div className="flex flex-wrap justify-center gap-2 max-w-full px-2">
            <div className="font-mono text-[11px] font-bold px-2 py-0.5 rounded bg-slate-900/80 border border-slate-700 text-white backdrop-blur-sm shadow-[0_0_10px_rgba(0,0,0,0.5)] flex items-center gap-2">
              <span className="text-fds-text-on-dark">STICK:</span>
              <span className="text-blue-400">
                x={stickXRef.current.toFixed(2)} y={stickYRef.current.toFixed(2)}
              </span>
            </div>
            <div className="font-mono text-[11px] font-bold px-2 py-0.5 rounded bg-slate-900/80 border border-slate-700 text-white backdrop-blur-sm flex items-center gap-2">
              <span className="text-fds-text-on-dark">RMSE:</span>
              <span className="text-fds-text-dim">
                {hud.frames > 0 ? hud.rmse.toFixed(2) : '-'}
              </span>
            </div>
            <div
              className="font-mono text-[11px] font-bold px-2 py-0.5 rounded bg-slate-900/80 border border-slate-700 text-white backdrop-blur-sm flex items-center gap-2"
              title="McRuer stick RMS (sqrt of mean stick energy). Coherent control fraction (CCF) and disturbance rejection (DRR) are computed post-session on /results."
            >
              <span className="text-fds-text-on-dark">CONTROL EFFORT:</span>
              <span className="text-fds-text-dim">
                {hud.frames > 0 ? hud.stickRms.toFixed(2) : '-'}
              </span>
            </div>
            <div className="font-mono text-[11px] font-bold px-2 py-0.5 rounded bg-slate-900/80 border border-slate-700 text-white backdrop-blur-sm flex items-center gap-2">
              <span className="text-fds-text-on-dark">TASK:</span>
              <span className="text-fds-text-dim uppercase">{taskLabel}</span>
            </div>
            {primaryTask.kind === 'precision-acquisition' && (
              <div className="font-mono text-[11px] font-bold px-2 py-0.5 rounded bg-slate-900/80 border border-slate-700 text-white backdrop-blur-sm flex items-center gap-2">
                <span className="text-fds-text-on-dark">HOLD:</span>
                <span className={hud.holdComplete ? 'text-emerald-300' : 'text-fds-text-dim'}>
                  {hud.holdProgressS.toFixed(1)}s
                </span>
              </div>
            )}
            {primaryTask.kind !== 'regulator' && (
              <div className="font-mono text-[11px] font-bold px-2 py-0.5 rounded bg-slate-900/80 border border-slate-700 text-white backdrop-blur-sm flex items-center gap-2">
                <span className="text-fds-text-on-dark">PHASE:</span>
                <span className="text-fds-text-dim uppercase">{hud.phase}</span>
              </div>
            )}
          </div>
        )}
      </div>
      )}
    </div>
  );
};
