import React, { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, X, Check } from 'lucide-react';
import { AudioService } from '../../../utils/audio';
import { useSpeechInput } from '../../../hooks/useSpeechInput';
import * as S from '../../../styles';
import type { ModalityProps } from '../PFDHost';
import { useInterpreter } from '../../../spec/interpreter';
import { VOICE_PTT } from '../../../spec/patterns';

type InputMode = 'IAS' | 'ALT' | 'HDG' | 'VS';

const MODE_META: Record<InputMode, { label: string; min: number; max: number; unit: string; param: 'airspeed' | 'altitude' | 'heading' | 'vsi' }> = {
  IAS: { label: 'SPEED',    min: 0,     max: 500,   unit: 'kts', param: 'airspeed' },
  ALT: { label: 'ALTITUDE', min: 0,     max: 40000, unit: 'ft',  param: 'altitude' },
  HDG: { label: 'HEADING',  min: 1,     max: 360,   unit: '°',   param: 'heading'  },
  VS:  { label: 'VERT SPD', min: -6000, max: 6000,  unit: 'fpm', param: 'vsi'      },
};

interface MicButtonProps {
  state: 'idle' | 'listening' | 'processing' | 'result' | 'error';
  disabled: boolean;
  onClick: () => void;
}

const MicButton: React.FC<MicButtonProps> = ({ state, disabled, onClick }) => {
  const isListening   = state === 'listening';
  const isProcessing  = state === 'processing';
  const isDisabled    = disabled || isProcessing;

  const baseClass = 'relative flex items-center justify-center w-20 h-20 rounded-full border-2 transition-all duration-200 focus:outline-none';
  const stateClass =
    isListening  ? 'bg-fds-error-tint border-red-500 shadow-[0_0_20px_rgba(239,68,68,0.35)]' :
    isProcessing ? 'bg-fds-surface-raised border-fds-border-subtle cursor-wait' :
    disabled     ? 'bg-fds-surface-card border-fds-border opacity-40 cursor-not-allowed' :
                   'bg-fds-surface-raised border-fds-border-subtle hover:border-cyan-600 hover:bg-fds-surface-raised cursor-pointer';
  const iconColor =
    isListening  ? 'text-fds-error' :
    isProcessing ? 'text-fds-text-muted' :
    disabled     ? 'text-fds-text-dim' :
                   'text-fds-text-secondary';

  return (
    <button
      onClick={onClick}
      disabled={isDisabled}
      className={`${baseClass} ${stateClass}`}
      title={isListening ? 'Tap to stop' : 'Tap to speak'}
    >
      {isListening && <span className="absolute inset-0 rounded-full border-2 border-red-500 animate-ping opacity-50" />}
      {isListening
        ? <MicOff size={28} className={iconColor} />
        : <Mic    size={28} className={iconColor} />}
    </button>
  );
};

/**
 * voice.ptt — touch-tap target → touch-tap mic arms the recogniser →
 * voice digit-utterance → touch-tap commit or dismiss. Atom flow:
 *
 *   1. Mode button tap → target_select atom (value: 'IAS' | 'ALT' | …)
 *   2. Mic tap         → mode_activation atom (arms the recogniser)
 *   3. Speech result   → value_entry atom (only if value is in range;
 *                        an out-of-range parse triggers a
 *                        modality_rejection instead so the accumulator
 *                        never carries a value the modality refuses)
 *   4. CONFIRM tap     → confirmation atom → commit
 *      CLR tap         → noteRejection + reset
 *
 * Mode switch mid-flow and CLR both reset the interpreter. If the participant
 * taps the mic and never speaks (or never confirms), the awaiting execution is
 * closed as `incomplete` by the host at the task boundary.
 */
export const SpeechControls: React.FC<ModalityProps> = ({ host }) => {
  const interp = useInterpreter(VOICE_PTT, { now: host.getTimeElapsed, flushNow: host.flushNow });

  const [activeMode,   setActiveMode]   = useState<InputMode | null>(null);
  const [flashGreen,   setFlashGreen]   = useState(false);
  const [flashError,   setFlashError]   = useState(false);
  const [isOutOfRange, setIsOutOfRange] = useState(false);

  const modeSelectTime = useRef<number | null>(null);
  const entryStartTime = useRef<number | null>(null);
  const rmseAtMode     = useRef(0);
  const valueBefore    = useRef(0);

  // Ref mirrors used inside the speech onResult closure so it always
  // reads the latest activeMode without being recreated on every render.
  const activeModeRef = useRef<InputMode | null>(null);
  useEffect(() => { activeModeRef.current = activeMode; }, [activeMode]);

  const {
    isSupported, speechState, transcript, parsedValue, errorMsg,
    startListening, stopListening, reset: speechReset,
  } = useSpeechInput({
    onResult: (result) => {
      if (entryStartTime.current === null) entryStartTime.current = host.timeElapsed;
      const mode = activeModeRef.current;
      if (mode === null || result.parsed === null) return;
      const meta = MODE_META[mode];
      const inRange = result.parsed >= meta.min && result.parsed <= meta.max;
      if (inRange) {
        interp.fireAtom({
          modality: 'voice', role: 'value_entry', mechanism: 'digit-utterance',
          value: result.parsed, meta: { raw: result.raw, confidence: result.confidence },
        });
      } else {
        interp.noteRejection('validation_error', {
          rule: 'out_of_range', mode, value: result.parsed, bounds: [meta.min, meta.max],
        });
      }
    },
  });

  // ── Reset registration ──────────────────────────────────────────────────
  useEffect(() => {
    host.registerOnReset(() => {
      speechReset();
      interp.reset();
      modeSelectTime.current = null;
      entryStartTime.current = null;
      rmseAtMode.current     = 0;
      valueBefore.current    = 0;
      setActiveMode(null);
      setFlashGreen(false);
      setFlashError(false);
      setIsOutOfRange(false);
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [speechReset]);

  // ── Register the interpreter log with PFDHost's right-column panel ─────
  useEffect(() => {
    host.registerLogSource({
      log: interp.log,
      executionId: interp.executionId,
      patternId:   VOICE_PTT.id,
      clearLog: interp.clearLog,
      markIncomplete: interp.markIncomplete,
    });
    return () => host.registerLogSource(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [interp.state.version, interp.log.length, interp.executionId]);

  // ── Validation (UI gating only — atom dispatch enforces it at the
  //    interpreter level via the noteRejection path above) ────────────────
  const isValueValid = (() => {
    if (activeMode === null || parsedValue === null) return false;
    const { min, max } = MODE_META[activeMode];
    return parsedValue >= min && parsedValue <= max;
  })();

  useEffect(() => {
    if (speechState === 'result' && parsedValue !== null && !isValueValid) {
      setIsOutOfRange(true);
      setFlashError(true);
      window.setTimeout(() => { setFlashError(false); setIsOutOfRange(false); }, 1500);
    }
  }, [speechState, parsedValue, isValueValid]);

  // ── Staging mask ────────────────────────────────────────────────────────
  useEffect(() => {
    if (activeMode && speechState === 'result' && isValueValid) {
      host.setStagingMask({ [MODE_META[activeMode].param]: true });
    } else {
      host.setStagingMask({});
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeMode, speechState, isValueValid]);

  // ── Helpers ─────────────────────────────────────────────────────────────
  const logEntry = (
    mode: InputMode,
    overrides: { valueEntered: number; valueAfter: number; isValid: boolean; isConfirmed: boolean },
  ) => {
    if (modeSelectTime.current === null) return;
    const tModeSelect = modeSelectTime.current;
    const tEntryStart = entryStartTime.current ?? tModeSelect;
    const tConfirm    = host.timeElapsed;
    host.logDataEntry({
      tModeSelect, tEntryStart, tConfirm,
      mode,
      valueBefore: valueBefore.current,
      ...overrides,
      timeToEntryMs:   Math.round((tEntryStart - tModeSelect) * 1000),
      timeToConfirmMs: Math.round((tConfirm    - tModeSelect) * 1000),
      rmseAtEntry:     rmseAtMode.current,
      rmseAtConfirm:   host.latestRmseRef.current,
      pitchAtConfirm:  host.latestPitchRef.current,
      rollAtConfirm:   host.latestRollRef.current,
    });
  };

  // ── Lifecycle: silent abort clears the UI per docs §3.3.1 ──────────────
  useEffect(() => {
    return interp.on('execution_abort', () => {
      speechReset();
      setActiveMode(null);
      setFlashGreen(false);
      setFlashError(false);
      setIsOutOfRange(false);
      modeSelectTime.current = null;
      entryStartTime.current = null;
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [interp]);

  // ── Mode select ────────────────────────────────────────────────────────
  const handleModeSelect = (mode: InputMode) => {
    // Capture the mid-entry switch BEFORE reset() so we can record the
    // cancellation on the post-reset execution — reset() mints a fresh id +
    // clears the log, so a pre-reset note would be wiped.
    const switchingFrom =
      activeMode && activeMode !== mode && (speechState === 'result' || transcript)
        ? activeMode
        : null;
    if (switchingFrom) {
      logEntry(switchingFrom, {
        valueEntered: parsedValue ?? NaN, valueAfter: valueBefore.current,
        isValid: false, isConfirmed: false,
      });
    }
    speechReset();
    // Reset interpreter so the prior mid-flow execution is dismissed and
    // we're ready for a fresh target_select.
    interp.reset();
    if (switchingFrom) {
      interp.noteRejection('cancelled_by_user', {
        mode: switchingFrom, action: 'mode_switch',
        scratchpadValue: parsedValue ?? null,
      });
    }
    // voice.ptt's first atom is target_select (touch.tap). The cursor
    // then awaits mode_activation, which fires when the participant
    // taps the mic in handleMicToggle.
    interp.fireAtom({ modality: 'touch', role: 'target_select', mechanism: 'tap', value: mode });
    setActiveMode(mode);
    setFlashError(false);
    setIsOutOfRange(false);
    modeSelectTime.current = host.timeElapsed;
    entryStartTime.current = null;
    rmseAtMode.current     = host.latestRmseRef.current;
    valueBefore.current    = host.targets[MODE_META[mode].param];
  };

  // ── Mic toggle ─────────────────────────────────────────────────────────
  const handleMicToggle = () => {
    if (!activeMode) return;
    if (speechState === 'listening') {
      stopListening();
      return;
    }
    // Fresh listen. The interpreter is awaiting at mode_activation (the
    // user already tapped a mode button, which fired target_select). If the
    // user re-taps the mic after a speech result (to retry their utterance),
    // the cursor has advanced past mode_activation to the trailing choice —
    // fireAtom will no_match, and we silently bail out by resetting + re-firing
    // target_select to start a fresh execution in the same mode.
    speechReset();
    const result = interp.fireAtom({ modality: 'touch', role: 'mode_activation', mechanism: 'tap' });
    if (result.kind === 'no_match' || result.kind === 'bad_event') {
      interp.reset();
      interp.fireAtom({ modality: 'touch', role: 'target_select', mechanism: 'tap', value: activeMode });
      interp.fireAtom({ modality: 'touch', role: 'mode_activation', mechanism: 'tap' });
    }
    startListening();
  };

  const handleConfirm = () => {
    if (!activeMode || parsedValue === null || !isValueValid) return;
    AudioService.playEngagementClack();
    const result = interp.fireAtom({ modality: 'touch', role: 'confirmation', mechanism: 'tap' });
    if (result.kind !== 'committed') return;

    const finalValue = activeMode === 'HDG' ? ((parsedValue - 1 + 360) % 360) + 1 : parsedValue;
    host.setTarget(MODE_META[activeMode].param, finalValue);
    logEntry(activeMode, { valueEntered: parsedValue, valueAfter: parsedValue, isValid: true, isConfirmed: true });
    host.logCalloutResponse(activeMode, finalValue);
    setFlashGreen(true);
    window.setTimeout(() => setFlashGreen(false), 600);
    speechReset();
    setActiveMode(null);
    modeSelectTime.current = null;
    entryStartTime.current = null;
  };

  const handleClear = () => {
    // Capture the in-flight entry BEFORE reset() so the cancellation note
    // lands on the post-reset execution (reset clears the log).
    const clearingFrom =
      (speechState === 'result' || transcript) && activeMode ? activeMode : null;
    if (clearingFrom) {
      logEntry(clearingFrom, {
        valueEntered: parsedValue ?? NaN, valueAfter: valueBefore.current,
        isValid: false, isConfirmed: false,
      });
    }
    interp.reset();
    if (clearingFrom) {
      interp.noteRejection('cancelled_by_user', {
        mode: clearingFrom, action: 'clear',
        scratchpadValue: parsedValue ?? null,
      });
    }
    speechReset();
    setFlashError(false);
    setIsOutOfRange(false);
  };

  const getCurrentValue = (mode: InputMode | null): string => {
    if (!mode) return '--';
    return String(Math.round(host.targets[MODE_META[mode].param]));
  };

  const scratchpadText = (() => {
    if (speechState === 'listening')   return null;
    if (speechState === 'processing')  return 'Processing…';
    if (speechState === 'result' && parsedValue !== null) return String(parsedValue);
    if (speechState === 'error' && errorMsg) return null;
    if (transcript && parsedValue === null) return '?';
    return null;
  })();

  const scratchpadBorder =
    flashError                                ? 'border-red-500' :
    flashGreen                                ? 'border-green-500' :
    speechState === 'result' && isValueValid  ? 'border-fds-accent-mid shadow-fds-accent-glow' :
    activeMode                                ? 'border-fds-border-subtle' :
                                                'border-fds-border';

  const canConfirm = speechState === 'result' && parsedValue !== null && isValueValid;
  const canClear   = speechState !== 'idle' || !!transcript;

  return (
    <>
      <div className={S.panelHeader}>
        <div className="grid grid-cols-2 gap-2">
          {(['IAS', 'HDG', 'ALT', 'VS'] as InputMode[]).map(mode => (
            <button
              key={mode}
              onClick={() => handleModeSelect(mode)}
              className={S.modeBtn(activeMode === mode, 'py-2 rounded')}
            >
              {mode}
            </button>
          ))}
        </div>
      </div>

      <div className="px-6 pt-5 pb-3">
        <div className={`bg-fds-surface border-2 rounded-xl shadow-inner ${S.tx} ${scratchpadBorder} p-4`}>
          <div className="flex justify-between items-center mb-1">
            <div className={`text-xs font-bold tracking-widest ${
              flashError ? 'text-fds-error' :
              activeMode ? 'text-fds-accent' :
                           'text-fds-text-muted'
            }`}>
              {activeMode ? `${MODE_META[activeMode].label} · ${MODE_META[activeMode].unit}` : 'SELECT MODE'}
            </div>
            {activeMode && (
              <div className="text-xs text-fds-text-dim font-mono">
                {MODE_META[activeMode].min} – {MODE_META[activeMode].max}
              </div>
            )}
          </div>

          <div className="flex justify-between items-end h-10 mt-1">
            <div className={`font-mono text-sm flex items-center transition-colors ${
              flashGreen ? 'text-fds-staged' : activeMode ? 'text-fds-text-secondary' : 'text-fds-text-dim'
            }`}>
              CUR: {getCurrentValue(activeMode)}
            </div>

            <div className="h-10 flex items-center">
              {speechState === 'listening' ? (
                <div className="flex gap-1 items-end pb-1">
                  {[0, 1, 2].map(i => (
                    <div
                      key={i}
                      className="w-1 bg-fds-error rounded-full animate-bounce"
                      style={{ height: `${12 + i * 6}px`, animationDelay: `${i * 0.15}s` }}
                    />
                  ))}
                </div>
              ) : scratchpadText ? (
                <span className={`font-mono text-3xl tracking-wider ${
                  speechState === 'result' && isValueValid ? 'text-fds-text' :
                  speechState === 'processing'              ? 'text-fds-text-muted text-base' :
                                                              'text-fds-error'
                }`}>
                  {scratchpadText}
                </span>
              ) : (
                <span className={`font-mono text-3xl tracking-wider ${activeMode ? 'text-fds-accent animate-pulse' : 'opacity-0'}`}>
                  _
                </span>
              )}
            </div>
          </div>

          {transcript && speechState !== 'listening' && (
            <div className="mt-2 text-xs text-fds-text-dim font-mono truncate">"{transcript}"</div>
          )}
        </div>

        {(speechState === 'error' || isOutOfRange) && (
          <div className="mt-2 text-xs text-fds-error font-mono">
            {isOutOfRange && activeMode
              ? `Out of range (${MODE_META[activeMode].min}–${MODE_META[activeMode].max})`
              : errorMsg}
          </div>
        )}

        {!isSupported && (
          <div className="mt-2 text-xs text-fds-staged font-mono">
            Speech not supported. Use Chrome or Edge.
          </div>
        )}
      </div>

      <div className="flex-1 flex flex-col items-center justify-center gap-6 px-6 pb-6">
        <MicButton
          state={speechState}
          disabled={!activeMode || !isSupported}
          onClick={handleMicToggle}
        />

        <div className="text-xs font-mono text-fds-text-muted -mt-2 h-4">
          {!activeMode                 ? 'Select a mode first' :
           !isSupported                ? 'Not supported' :
           speechState === 'idle'       ? 'Tap mic to speak' :
           speechState === 'listening'  ? 'Listening… tap to stop' :
           speechState === 'processing' ? 'Parsing…' :
           speechState === 'result' && isValueValid ? 'Confirm or speak again' :
           speechState === 'result' && !isValueValid ? 'Out of range — speak again' :
           speechState === 'error'      ? 'Try again' : ''}
        </div>

        <div className="flex gap-3 w-full">
          <button
            onClick={handleClear}
            disabled={!canClear}
            className="flex-1 flex items-center justify-center gap-2 py-3 rounded-xl border text-sm font-bold transition-colors bg-fds-error-tint border-fds-error-tint-border text-fds-error/60 hover:bg-red-900/30 hover:border-red-700/50 hover:text-fds-error disabled:opacity-25 disabled:cursor-not-allowed"
          >
            <X size={16} /> CLR
          </button>

          <button
            onClick={handleConfirm}
            disabled={!canConfirm}
            className={`flex-[2] flex items-center justify-center gap-2 py-3 rounded-xl border text-sm font-bold transition-colors ${
              canConfirm
                ? 'bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700 text-white border-emerald-500 shadow-emerald-900/50 cursor-pointer'
                : 'bg-fds-success-tint text-fds-success border-fds-success-tint-border cursor-not-allowed'
            }`}
          >
            <Check size={16} /> CONFIRM
          </button>
        </div>
      </div>
    </>
  );
};
