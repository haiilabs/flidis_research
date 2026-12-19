import React, { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Volume2 } from 'lucide-react';
import * as S from '../../../styles';
import { AudioService } from '../../../utils/audio';
import { useHandsFreeSpeech, DEFAULT_HANDSFREE_TIMEOUT_MS, HandsFreePhase, FlightParam, ParsedCommand, RecognizerEvent } from '../../../hooks/useHandsFreeSpeech';
import type { ModalityProps } from '../PFDHost';
import { useInterpreter } from '../../../spec/interpreter';
import { VOICE_HANDSFREE } from '../../../spec/patterns';
import { DB } from '../../../utils/db';

type InputMode = 'IAS' | 'ALT' | 'HDG' | 'VS';

const MODE_META: Record<InputMode, { label: string; min: number; max: number; unit: string; param: 'airspeed' | 'altitude' | 'heading' | 'vsi' }> = {
  IAS: { label: 'SPEED',    min: 0,     max: 500,   unit: 'kts', param: 'airspeed' },
  ALT: { label: 'ALTITUDE', min: 0,     max: 40000, unit: 'ft',  param: 'altitude' },
  HDG: { label: 'HEADING',  min: 1,     max: 360,   unit: '°',   param: 'heading'  },
  VS:  { label: 'VERT SPD', min: -6000, max: 6000,  unit: 'fpm', param: 'vsi'      },
};

interface PhaseIndicatorProps {
  phase: HandsFreePhase;
  wakeWord: string;
  micListening: boolean;
}

const PhaseIndicator: React.FC<PhaseIndicatorProps> = ({ phase, wakeWord, micListening }) => {
  const isStandby  = phase === 'standby';
  const isActive   = phase === 'active';
  const isPreview  = phase === 'preview';
  const isExecute  = phase === 'execute';
  const isError    = phase === 'error';
  const isOff      = phase === 'off';

  // Mic-dead affordance (ADR 0038) — the one-shot recognizer restarts on
  // silence and is briefly dead between cycles; the prompt must not invite
  // speech the instrument can't hear. Luminance/motion only, no new text,
  // and only in the phases where the prompt is actually asking for speech.
  const isListeningPhase = isStandby || isActive || isPreview;
  const micDead = isListeningPhase && !micListening;

  const ringColor =
    isStandby  ? 'border-fds-text-dim' :
    isActive   ? 'border-fds-accent shadow-[0_0_25px_rgba(6,182,212,0.4)]' :
    isPreview  ? 'border-fds-staged shadow-[0_0_25px_rgba(245,158,11,0.3)]' :
    isExecute  ? 'border-fds-success-tint-border shadow-[0_0_25px_rgba(34,197,94,0.4)]' :
    isError    ? 'border-fds-error shadow-[0_0_20px_rgba(239,68,68,0.3)]' :
                 'border-fds-surface-raised';

  const fillColor =
    isStandby  ? 'bg-fds-surface-card' :
    isActive   ? 'bg-fds-accent-tint' :
    isPreview  ? 'bg-fds-staged-tint' :
    isExecute  ? 'bg-fds-success-tint' :
    isError    ? 'bg-fds-error-tint' :
                 'bg-fds-surface-card';

  const iconColor =
    isStandby  ? 'text-fds-text-muted' :
    isActive   ? 'text-fds-accent' :
    isPreview  ? 'text-fds-staged' :
    isExecute  ? 'text-fds-success' :
    isError    ? 'text-fds-error' :
                 'text-fds-text-dim';

  return (
    <div className="flex flex-col items-center gap-4">
      <div className={`relative flex items-center justify-center w-24 h-24 rounded-full border-2 transition-all duration-300 ${ringColor} ${fillColor}`}>
        {isStandby && !micDead && <span className="absolute inset-0 rounded-full border-2 border-fds-text-muted animate-pulse opacity-30" />}
        {isActive && !micDead && (
          <>
            <span className="absolute inset-0 rounded-full border-2 border-fds-accent animate-ping opacity-40" />
            <span className="absolute inset-[-4px] rounded-full border border-fds-accent/20 animate-pulse" />
          </>
        )}
        {isPreview && !micDead && <span className="absolute inset-0 rounded-full border-2 border-fds-staged animate-pulse opacity-50" />}
        {isExecute && <span className="absolute inset-0 rounded-full border-2 border-fds-success animate-ping opacity-60" />}

        {isOff
          ? <MicOff size={32} className={iconColor} />
          : <Mic size={32} className={iconColor} />}
      </div>

      <div className={`text-xs font-mono font-bold uppercase tracking-widest${micDead ? ' opacity-40' : ''} ${
        isStandby  ? 'text-fds-text-muted' :
        isActive   ? 'text-fds-accent' :
        isPreview  ? 'text-fds-staged' :
        isExecute  ? 'text-fds-success' :
        isError    ? 'text-fds-error' :
                     'text-fds-text-dim'
      }`}>
        {isOff      && 'MICROPHONE OFF'}
        {isStandby  && `SAY "${wakeWord}"`}
        {isActive   && 'LISTENING...'}
        {isPreview  && 'SAY "CONFIRM"'}
        {isExecute  && 'CONFIRMED'}
        {isError    && 'TRY AGAIN'}
      </div>
    </div>
  );
};

/**
 * voice.handsfree — wake-word → command-utterance → spoken confirm/cancel.
 *
 * Atom flow mapped from useHandsFreeSpeech's callbacks:
 *   onWake     → reset() + mode_activation atom (wake-word)
 *   onCommand  → value_entry atom (command-utterance, carrying parsed
 *                value) — or noteRejection if the value is out of range
 *                for the target param (the pattern doesn't model range
 *                checks; the modality enforces them)
 *   onConfirm  → confirmation atom → host.setTarget + logDataEntry
 *   onCancel   → noteRejection (when mid-flow) + reset
 *
 * If the participant doesn't confirm the parsed command, the awaiting execution
 * is closed as `incomplete` by the host at the task boundary. The hook has its
 * own 10 s timeout for preview phase (hook-internal, unrelated to the
 * interpreter); if the hook fires onCancel after the participant has already
 * cancelled, that branch is a no-op.
 */
export const HandsFreeControls: React.FC<ModalityProps> = ({ host }) => {
  const interp = useInterpreter(VOICE_HANDSFREE, { now: host.getTimeElapsed, flushNow: host.flushNow });

  const [flashGreen,    setFlashGreen]    = useState(false);
  const [lastConfirmed, setLastConfirmed] = useState<ParsedCommand | null>(null);

  const commandStartTime = useRef<number | null>(null);
  const rmseAtCommand    = useRef(0);

  const resolvedWakeWord = host.activeScenario?.wakeWord || 'AIRCRAFT';

  const isValueInRange = (param: FlightParam, value: number): boolean => {
    const { min, max } = MODE_META[param];
    return value >= min && value <= max;
  };

  const getTargetValue = (param: FlightParam): number => host.targets[MODE_META[param].param];

  const logEntry = (mode: FlightParam, overrides: { valueEntered: number; valueAfter: number; isValid: boolean; isConfirmed: boolean }) => {
    const tModeSelect = commandStartTime.current ?? host.timeElapsed;
    const tConfirm    = host.timeElapsed;
    host.logDataEntry({
      tModeSelect,
      tEntryStart: tModeSelect,
      tConfirm,
      mode,
      valueBefore: getTargetValue(mode),
      ...overrides,
      timeToEntryMs:   0,
      timeToConfirmMs: Math.round((tConfirm - tModeSelect) * 1000),
      rmseAtEntry:     rmseAtCommand.current,
      rmseAtConfirm:   host.latestRmseRef.current,
      pitchAtConfirm:  host.latestPitchRef.current,
      rollAtConfirm:   host.latestRollRef.current,
    });
  };

  // Bench recognizer telemetry (task 3): only wired when the researcher has
  // opted in via localStorage (host.benchTelemetryOn) AND a session is
  // active — with no active session there's nowhere to persist the event,
  // so it's dropped rather than buffered/lost. Off (the default), this
  // handler is never passed to the hook at all, so the hook never even
  // constructs RecognizerEvent objects — zero cost when the flag is off.
  const handleRecognizerEvent = (ev: RecognizerEvent): void => {
    const sessionId = host.sessionIdRef.current;
    if (!sessionId) return;
    const t = host.getBenchTime();
    DB.logRecognizerEvent(sessionId, { t, ...ev });
  };

  // The hook keeps fresh refs to these callbacks, so we don't need to
  // memoise them and they always see the latest interp / state.
  const {
    isSupported, phase, transcript, parsedCommand, errorMsg, debugLog, micListening,
    start: startHandsFree, stop: stopHandsFree,
  } = useHandsFreeSpeech({
    wakeWord: resolvedWakeWord,
    timeoutMs: DEFAULT_HANDSFREE_TIMEOUT_MS,
    onRecognizerEvent: host.benchTelemetryOn ? handleRecognizerEvent : undefined,
    onWake: () => {
      AudioService.playWakeActivation();
      commandStartTime.current = host.timeElapsed;
      rmseAtCommand.current    = host.latestRmseRef.current;
      interp.reset();
      interp.fireAtom({ modality: 'voice', role: 'mode_activation', mechanism: 'wake-word' });
    },
    onCommand: (cmd) => {
      // Hook has parsed a command and entered 'preview' phase. Fire
      // value_entry into the interpreter — or, if the value is out of
      // range, record the rejection and reset so a subsequent user
      // "confirm" finds an awaiting-for-wake-word cursor and no-matches.
      if (!isValueInRange(cmd.param, cmd.value)) {
        // Reset first (fresh execution + clean log), then record the
        // rejection on it — reset clears the log, so a pre-reset note is
        // wiped before it can be persisted.
        interp.reset();
        interp.noteRejection('validation_error', {
          rule:   'out_of_range',
          mode:   cmd.param,
          value:  cmd.value,
          bounds: [MODE_META[cmd.param].min, MODE_META[cmd.param].max],
          raw:    cmd.raw,
        });
        return;
      }
      interp.fireAtom({
        modality:  'voice',
        role:      'value_entry',
        mechanism: 'command-utterance',
        value:     cmd.value,
        meta:      { raw: cmd.raw, target: cmd.param },
      });
    },
    onConfirm: (cmd) => {
      // User has spoken "confirm" while the hook is in preview phase.
      // If the value is out of range we never fired value_entry; play
      // the error boop and bail (the interpreter wouldn't accept the
      // confirmation atom either — cursor is back at mode_activation).
      if (!isValueInRange(cmd.param, cmd.value)) {
        AudioService.playErrorBoop();
        return;
      }
      const result = interp.fireAtom({
        modality:  'voice',
        role:      'confirmation',
        mechanism: 'confirm-utterance',
      });
      if (result.kind !== 'committed') return;

      AudioService.playHandsFreeConfirm();
      const finalValue = cmd.param === 'HDG' ? ((cmd.value - 1 + 360) % 360) + 1 : cmd.value;
      host.setTarget(MODE_META[cmd.param].param, finalValue);

      logEntry(cmd.param, { valueEntered: cmd.value, valueAfter: cmd.value, isValid: true, isConfirmed: true });
      host.logCalloutResponse(cmd.param, finalValue);

      setLastConfirmed(cmd);
      setFlashGreen(true);
      window.setTimeout(() => { setFlashGreen(false); setLastConfirmed(null); }, 600);
      commandStartTime.current = null;
    },
    onCancel: () => {
      const cancelled =
        commandStartTime.current !== null && parsedCommand ? parsedCommand : null;
      if (cancelled) {
        logEntry(cancelled.param, {
          valueEntered: cancelled.value,
          valueAfter:   getTargetValue(cancelled.param),
          isValid:      false,
          isConfirmed:  false,
        });
      }
      // Reset only if the interpreter is still awaiting — otherwise a prior
      // abort already ended the execution and a reset would start a fresh
      // one needlessly. reset() clears the log + mints a new id, so when we
      // do reset, the cancellation note must follow it to survive; when we
      // skip reset, the note lands on the still-live execution as before.
      if (interp.state.phase === 'awaiting') {
        interp.reset();
      }
      if (cancelled) {
        interp.noteRejection('cancelled_by_user', {
          mode:  cancelled.param,
          value: cancelled.value,
          raw:   cancelled.raw,
        });
      }
      commandStartTime.current = null;
    },
  });

  // ── Reset registration ──────────────────────────────────────────────────
  useEffect(() => {
    host.registerOnReset(() => {
      stopHandsFree();
      interp.reset();
      commandStartTime.current = null;
      rmseAtCommand.current    = 0;
      setFlashGreen(false);
      setLastConfirmed(null);
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stopHandsFree]);

  // ── Register the interpreter log with PFDHost's right-column panel ─────
  useEffect(() => {
    host.registerLogSource({
      log: interp.log,
      executionId: interp.executionId,
      patternId:   VOICE_HANDSFREE.id,
      clearLog: interp.clearLog,
      markIncomplete: interp.markIncomplete,
    });
    return () => host.registerLogSource(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [interp.state.version, interp.log.length, interp.executionId]);

  // ── Auto-start listening when scenario starts ───────────────────────────
  useEffect(() => {
    if (host.isRunning && phase === 'off' && isSupported) {
      startHandsFree();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [host.isRunning, phase, isSupported, startHandsFree]);

  // ── Lifecycle: on abort, clear local UI state ──────────────────────────
  // The hook keeps its own state machine; if the interpreter aborts (e.g.
  // explicit cancel) before the hook does, this handler runs first and any
  // subsequent onCancel from the hook bails on the awaiting-check.
  useEffect(() => {
    return interp.on('execution_abort', () => {
      setFlashGreen(false);
      setLastConfirmed(null);
      commandStartTime.current = null;
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [interp]);

  // ── Staging mask: highlight active param while previewing a command ────
  useEffect(() => {
    if (parsedCommand && phase === 'preview') {
      host.setStagingMask({ [MODE_META[parsedCommand.param].param]: true });
    } else {
      host.setStagingMask({});
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parsedCommand, phase]);

  const getCurrentValue = (mode: InputMode): string =>
    String(Math.round(getTargetValue(mode)));

  return (
    <>
      <div className={S.panelHeader}>
        <div className="flex items-center gap-2">
          <Volume2 className="w-4 h-4 text-fds-accent" />
          <span className="text-xs font-bold text-fds-accent uppercase tracking-widest">
            Hands-Free Voice Control
          </span>
        </div>
        <div className="mt-1 text-[10px] text-fds-text-dim font-mono">
          Wake word: "{resolvedWakeWord}"
        </div>
      </div>

      <div className="flex-1 flex flex-col items-center justify-center gap-6 px-6">
        <PhaseIndicator phase={phase} wakeWord={resolvedWakeWord} micListening={micListening} />

        <div className="w-full" data-gaze-aoi="Value preview" data-gaze-level="fine" data-gaze-parent="Control panel">
          {phase === 'preview' && parsedCommand && (
            <div className="bg-fds-surface border-2 border-fds-staged-tint-border rounded-xl p-4 shadow-[0_0_20px_rgba(245,158,11,0.1)]">
              <div className="flex justify-between items-center mb-2">
                <span className="text-[10px] font-bold text-fds-staged uppercase tracking-widest">
                  {MODE_META[parsedCommand.param].label}
                </span>
                <span className="text-[10px] text-fds-text-muted font-mono">
                  {MODE_META[parsedCommand.param].min} – {MODE_META[parsedCommand.param].max} {MODE_META[parsedCommand.param].unit}
                </span>
              </div>
              <div className="text-3xl font-mono text-fds-text tracking-wider text-center py-2">
                {parsedCommand.value}
              </div>
              <div className="text-[10px] text-fds-text-muted font-mono text-center truncate mt-1">
                "{parsedCommand.raw}"
              </div>
              <div className="mt-3 py-2 rounded-lg border border-fds-staged-tint-border bg-fds-staged-tint text-center animate-pulse">
                <span className="text-xs font-bold text-fds-staged tracking-widest">SAY "CONFIRM"</span>
              </div>
              {!isValueInRange(parsedCommand.param, parsedCommand.value) && (
                <div className="mt-2 text-[10px] text-fds-error font-mono text-center">
                  Out of range ({MODE_META[parsedCommand.param].min} – {MODE_META[parsedCommand.param].max})
                </div>
              )}
            </div>
          )}

          {phase === 'execute' && lastConfirmed && (
            <div className="bg-fds-surface border-2 border-fds-success-tint-border rounded-xl p-4 shadow-[0_0_20px_rgba(34,197,94,0.15)]">
              <div className="text-[10px] font-bold text-fds-success uppercase tracking-widest text-center mb-1">
                {MODE_META[lastConfirmed.param].label} SET
              </div>
              <div className="text-3xl font-mono text-fds-success tracking-wider text-center py-2">
                {lastConfirmed.value}
              </div>
            </div>
          )}

          {phase === 'active' && (
            <div className="bg-fds-surface border border-fds-accent-tint-border rounded-xl p-4">
              <div className="flex gap-1 items-end justify-center pb-1">
                {[0, 1, 2, 3, 4].map(i => (
                  <div
                    key={i}
                    className="w-1 bg-fds-accent rounded-full animate-bounce"
                    style={{ height: `${8 + i * 4}px`, animationDelay: `${i * 0.12}s` }}
                  />
                ))}
              </div>
              <div className="text-[10px] text-fds-accent font-mono text-center mt-2">
                Speak your command...
              </div>
            </div>
          )}

          {phase === 'error' && errorMsg && (
            <div className="bg-fds-surface border border-fds-error-tint-border rounded-xl p-4">
              <div className="text-xs text-fds-error font-mono text-center">{errorMsg}</div>
            </div>
          )}

          {phase === 'standby' && (
            <div className="bg-fds-surface/50 border border-fds-border rounded-xl p-4">
              {debugLog.length > 0 ? (
                <>
                  <div className="text-[10px] font-bold text-fds-text-dim uppercase tracking-widest mb-2 text-center">
                    Mic Transcript Log
                  </div>
                  <div className="space-y-1 max-h-28 overflow-y-auto">
                    {debugLog.filter(e => e.event === 'result' || e.event === 'wake' || e.event === 'error').slice(-6).map((entry, i) => (
                      <div key={i} className={`text-[10px] font-mono truncate ${
                        entry.event === 'wake'  ? 'text-fds-accent' :
                        entry.event === 'error' ? 'text-fds-error/60' :
                                                  'text-fds-text-muted'
                      }`}>
                        {entry.text}
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <>
                  <div className="text-[10px] font-bold text-fds-text-dim uppercase tracking-widest mb-2 text-center">
                    Example Commands
                  </div>
                  <div className="space-y-1">
                    {[
                      `"${resolvedWakeWord}, set altitude to ten thousand"`,
                      `"${resolvedWakeWord}, speed two five zero"`,
                      `"${resolvedWakeWord}, heading three six zero"`,
                      `"${resolvedWakeWord}, descend to flight level zero two zero"`,
                    ].map((ex, i) => (
                      <div key={i} className="text-[10px] text-fds-text-dim font-mono truncate">{ex}</div>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}

          {phase === 'off' && (
            <div className="bg-fds-surface/50 border border-fds-border rounded-xl p-4 text-center">
              <div className="text-xs text-fds-text-dim font-mono">
                {!isSupported
                  ? 'Speech not supported. Use Chrome or Edge.'
                  : 'Start a scenario to enable voice control'}
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="p-4 border-t border-fds-border bg-fds-surface-base" data-gaze-aoi="Target" data-gaze-level="fine" data-gaze-parent="Control panel">
        <div className="text-[10px] font-bold text-fds-text-dim uppercase tracking-widest mb-2">
          Current Targets
        </div>
        <div className="grid grid-cols-2 gap-2">
          {(['IAS', 'HDG', 'ALT', 'VS'] as InputMode[]).map(mode => (
            <div
              key={mode}
              className={`px-3 py-2 rounded-lg border text-xs font-mono transition-colors ${
                flashGreen && lastConfirmed?.param === mode
                  ? 'border-fds-success-tint-border bg-fds-success-tint text-fds-success'
                  : parsedCommand?.param === mode && phase === 'preview'
                    ? 'border-fds-staged-tint-border bg-fds-staged-tint text-fds-staged'
                    : 'border-fds-border bg-fds-surface-card text-fds-text-dim'
              }`}
            >
              <span className="text-[9px] font-bold tracking-wider">{mode}</span>
              <span className="ml-2">{getCurrentValue(mode)}</span>
              <span className="ml-1 text-[9px] text-fds-text-dim">{MODE_META[mode].unit}</span>
            </div>
          ))}
        </div>
      </div>
    </>
  );
};
