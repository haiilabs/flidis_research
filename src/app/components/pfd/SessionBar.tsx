import React from 'react';
import { Play, Square, Presentation, Webcam } from 'lucide-react';
import * as S from '../../styles';
import { TobiiIcon } from '../gaze/TobiiIcon';
import type { GazeSource, GazeHealth } from '../../utils/gaze/gazeSource';
import type { Scenario, SessionType } from '../../scenarios';
import type { ScenarioOutcome } from '../../hooks/useScenarioEngine';

export type { SessionType };

export interface SessionConfig {
  scenarioId?:    string;
  /**
   * Participant identifier. Required before Start becomes enabled —
   * sessions are attributed to the participant via the `participantId`
   * field on the session row (DB.createSession). No separate participants
   * store; this string is the only link.
   */
  participantId?: string;
  /** Experiment run id — populated by the runner when starting a trial. */
  runId?:         string;
  /** Zero-based index of this trial within the run's trial sequence. */
  trialIndex?:    number;
}

interface SessionBarProps {
  sessionConfig:      SessionConfig | null;
  onChange:           (config: SessionConfig) => void;
  availableScenarios: Scenario[];
  timeElapsed:        number;
  isRunning:          boolean;
  outcome:            ScenarioOutcome | null;
  onStart:            () => void;
  onAbandon:          () => void;
  /**
   * Dev ↔ participant view toggle. In participant mode the experimenter-only
   * panels (execution log, tracking HUD ticks, gaze webcam preview) are hidden
   * in the same window. Persistence lives in the parent (useParticipantMode).
   */
  participantMode?: boolean;
  onParticipantModeToggle?: () => void;
  /**
   * Control-panel side (left/right) for handedness. When `onControlPanelSideToggle`
   * is provided, a compact toggle renders so the panel can be moved to the
   * participant's data-entry hand (keeps the reaching arm off the PFD).
   */
  controlPanelSide?: 'left' | 'right';
  onControlPanelSideToggle?: () => void;
  currentInstruction?: string | null;
  /**
   * Eye-tracking toggle. When `onGazeToggle` is provided (i.e. the browser
   * supports webcam gaze), a pill renders before the launch/play controls.
   * `gazeRunning` reflects whether WebGazer is currently capturing in THIS
   * window; clicking toggles it (off → opens calibration, on → releases camera).
   */
  gazeRunning?:        boolean;
  onGazeToggle?:       () => void;
  /** Active gaze source + connection health for the pill icon/dot (4b). */
  gazeSource?: GazeSource | null;
  gazeHealth?: GazeHealth | null;
  /**
   * Bench recognizer telemetry flag (localStorage `flidis.benchTelemetry`,
   * read once via useBenchTelemetry). When true, a small "BENCH REC" pill
   * renders next to the gaze pill as a researcher-facing reminder that
   * recognizer events are being captured for this session. No toggle here —
   * it's read-only UI reflecting the bench-only flag.
   */
  benchTelemetryOn?: boolean;
  /** Slot for modality-specific controls (e.g. Slider's multi-vs-single toggle). */
  children?:          React.ReactNode;
}

function fmtTime(s: number): string {
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
}

export function resolveSessionType(
  config: SessionConfig | null,
  scenarios: Scenario[],
): SessionType {
  if (!config?.scenarioId) return 'experiment';
  const found = scenarios.find(s => s.id === config.scenarioId);
  return found?.scenarioType ?? 'experiment';
}

const labelClass = `${S.label} whitespace-nowrap`;

/** Status-dot Tailwind color by gaze connection health. */
export function gazeDotClass(health: GazeHealth | null | undefined): string | null {
  switch (health) {
    case 'connected':                  return 'bg-fds-success';
    case 'connecting': case 'reconnecting': return 'bg-fds-staged';
    case 'lost':                       return 'bg-fds-error';
    default:                           return null;
  }
}

export const SessionBar: React.FC<SessionBarProps> = ({
  sessionConfig,
  onChange,
  availableScenarios,
  timeElapsed,
  isRunning,
  outcome,
  onStart,
  onAbandon,
  participantMode,
  onParticipantModeToggle,
  controlPanelSide,
  onControlPanelSideToggle,
  gazeRunning,
  onGazeToggle,
  gazeSource,
  gazeHealth,
  benchTelemetryOn,
  children,
}) => {
  const scenarioId     = sessionConfig?.scenarioId;
  const participantId  = sessionConfig?.participantId ?? '';
  const hasScenario    = !!scenarioId;
  const hasParticipant = participantId.trim().length > 0;
  const activeScenario = availableScenarios.find(s => s.id === scenarioId) ?? null;

  const typeBadge = activeScenario
    ? activeScenario.scenarioType === 'practice'
      ? { label: 'Practice',   cls: 'text-fds-staged bg-fds-staged-tint border-fds-staged-tint-border' }
      : { label: 'Experiment', cls: 'text-fds-accent bg-fds-accent-tint border-fds-accent-tint-border' }
    : null;

  const outcomeBadge = outcome
    ? outcome === 'completed'
      ? { label: 'Completed', cls: 'text-fds-success bg-fds-success-tint border-fds-success-tint-border' }
      : outcome === 'abandoned'
      ? { label: 'Abandoned', cls: 'text-fds-error bg-fds-error-tint border-fds-error-tint-border' }
      : { label: 'Orphaned',  cls: 'text-fds-error bg-fds-error-tint border-fds-error-tint-border' }
    : null;

  const handleScenarioChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const val = e.target.value;
    onChange({ ...(sessionConfig ?? {}), scenarioId: val || undefined });
  };

  const handleParticipantChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    onChange({ ...(sessionConfig ?? {}), participantId: e.target.value });
  };

  const sessionLabel = activeScenario
    ? activeScenario.name
    : availableScenarios.length === 0
      ? 'No scenarios available — sandbox mode'
      : 'Select a scenario';

  // Start is enabled only when a scenario is picked, a participant id has
  // been entered, no outcome is in play, and the engine isn't already
  // running. The PID requirement makes every session attributable —
  // DB.createSession persists it on the session row (2026-05-21).
  const canStart = hasScenario && hasParticipant && outcome === null && !isRunning;
  const startTitle = canStart
    ? 'Start scenario'
    : !hasScenario
      ? 'Pick a scenario to start'
      : !hasParticipant
        ? 'Enter a participant ID to start'
        : 'Start scenario';

  return (
    <div className="w-full bg-fds-surface-inset border-b border-fds-border flex items-center gap-4 px-6 py-3 shrink-0 flex-wrap min-h-[52px]">
      <div className="flex items-center gap-2.5">
        <span className={labelClass}>Session</span>
        <select
          value={scenarioId ?? ''}
          onChange={handleScenarioChange}
          className={S.select}
          disabled={isRunning}
          aria-label="Scenario"
        >
          {!hasScenario && (
            <option value="" disabled>
              {availableScenarios.length === 0 ? 'No scenarios' : '— select scenario —'}
            </option>
          )}
          {availableScenarios.map(s => (
            <option key={s.id} value={s.id}>{s.name}</option>
          ))}
        </select>
      </div>

      <div className="flex items-center gap-2.5">
        <span className={labelClass}>PID</span>
        <input
          type="text"
          value={participantId}
          onChange={handleParticipantChange}
          placeholder="participant id"
          disabled={isRunning}
          aria-label="Participant id"
          className={`${S.select} w-32`}
        />
      </div>

      {typeBadge && (
        <span className={`text-[10px] font-bold uppercase tracking-widest px-2 py-0.5 rounded-full border ${typeBadge.cls}`}>
          {typeBadge.label}
        </span>
      )}

      {outcomeBadge && (
        <span className={`text-[10px] font-bold uppercase tracking-widest px-2 py-0.5 rounded-full border ${outcomeBadge.cls}`}>
          {outcomeBadge.label}
        </span>
      )}

      <div className={S.divider} />

      {children && (
        <>
          {children}
          <div className={S.divider} />
        </>
      )}

      <div className="flex-1 min-w-0">
        <span className="text-xs font-mono text-fds-text-dim uppercase tracking-widest truncate block">
          {sessionLabel}
        </span>
      </div>

      <div className="flex items-center gap-3 shrink-0">
        <span className="font-mono text-sm text-fds-text-secondary tabular-nums">
          {fmtTime(timeElapsed)}
        </span>
        <div className="flex items-center gap-1">
          {benchTelemetryOn && (
            <span
              title="Bench recognizer telemetry is recording for this session"
              className="text-[10px] font-bold uppercase tracking-widest px-2 py-0.5 rounded-full border text-fds-staged bg-fds-staged-tint border-fds-staged-tint-border"
            >
              BENCH REC
            </span>
          )}
          {onGazeToggle && (() => {
            const dot = gazeDotClass(gazeHealth);
            return (
              <button
                type="button"
                onClick={onGazeToggle}
                aria-pressed={gazeRunning === true}
                aria-label="toggle-eye-tracking"
                title={gazeRunning
                  ? `Eye tracking on (${gazeSource ?? 'tobii'}) — click to turn off`
                  : 'Enable eye tracking'}
                className={`relative rounded-full ${S.playbackBtn} ${
                  gazeRunning ? 'text-fds-text' : 'text-fds-text-secondary hover:text-fds-text'
                }`}
              >
                {gazeSource === 'webcam' ? <Webcam size={16} /> : <TobiiIcon size={16} />}
                {dot && (
                  <span
                    data-gaze-dot={gazeHealth ?? undefined}
                    className={`absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full ring-1 ring-fds-surface-inset ${dot}`}
                  />
                )}
              </button>
            );
          })()}
          {onParticipantModeToggle && (
            <button
              type="button"
              onClick={onParticipantModeToggle}
              aria-pressed={participantMode === true}
              aria-label="toggle-participant-mode"
              title={participantMode
                ? 'Participant mode on — dev panels hidden (click for dev mode)'
                : 'Dev mode — click to hide dev panels for a participant'}
              className={`${S.playbackBtn} ${
                participantMode ? 'text-fds-accent' : 'text-fds-text-secondary hover:text-fds-text'
              }`}
            >
              <Presentation size={16} />
            </button>
          )}
          {onControlPanelSideToggle && (
            <button
              type="button"
              onClick={onControlPanelSideToggle}
              aria-label="toggle-control-panel-side"
              title={`Control panel on the ${controlPanelSide ?? 'right'} — click to move it to the participant's data-entry hand`}
              className={`${S.playbackBtn} text-fds-text-secondary hover:text-fds-text text-xs font-bold tabular-nums`}
            >
              {`Panel: ${controlPanelSide === 'left' ? 'Left' : 'Right'}`}
            </button>
          )}
          {!isRunning ? (
            <button
              type="button"
              onClick={onStart}
              disabled={!canStart}
              title={startTitle}
              className={`text-fds-success hover:text-fds-success disabled:opacity-40 disabled:cursor-not-allowed ${S.playbackBtn}`}
            >
              <Play size={16} />
            </button>
          ) : (
            <button
              type="button"
              onClick={onAbandon}
              title="Abandon scenario (records as incomplete)"
              className={`text-fds-error hover:text-fds-error ${S.playbackBtn}`}
            >
              <Square size={16} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
