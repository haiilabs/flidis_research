import React, { useEffect, useRef, useState } from 'react';
import { Delete } from 'lucide-react';
import * as S from '../../../styles';
import { AudioService } from '../../../utils/audio';
import type { ModalityProps } from '../PFDHost';
import type { Pattern } from '../../../spec/types';
import { TOUCH_KEYPAD_STRATEGY, useInterpreter } from '../../../spec/interpreter';
import type { AtomEvent, KeypadAtomStrategy, KeypadInputMode } from '../../../spec/interpreter';
import { TOUCH_KEYPAD } from '../../../spec/patterns';

const MODE_META: Record<KeypadInputMode, { label: string; min: number; max: number; param: 'airspeed' | 'altitude' | 'heading' | 'vsi' }> = {
  IAS: { label: 'SPEED',    min: 0,     max: 500,   param: 'airspeed' },
  ALT: { label: 'ALTITUDE', min: 0,     max: 40000, param: 'altitude' },
  HDG: { label: 'HEADING',  min: 0,     max: 360,   param: 'heading'  },
  VS:  { label: 'VERT SPD', min: -6000, max: 6000,  param: 'vsi'      },
};


/**
 * `pattern` is parameterised so the same keypad UI backs two modalities:
 * `touch.keypad` (the default) and `physical.joystick.keypad` (selected
 * by the JoystickKeypadControls wrapper). The pattern's id drives the
 * persistence layer's `patternId` — runtime metric filters, /results
 * groupings, and the predictor join surface all key on it.
 */
export const KeypadControls: React.FC<ModalityProps & {
  pattern?:        Pattern;
  atomStrategy?:   KeypadAtomStrategy;
  /**
   * Block *real* pointer/touch input on the keys (used by the joystick modality,
   * where entry must come from the hat + select). The joystick nav selects via a
   * programmatic `element.click()` / `.focus()`, which `pointer-events: none`
   * does NOT intercept — so hat entry still works while stray taps are ignored.
   */
  pointerInputDisabled?: boolean;
}> = ({
  host,
  pattern        = TOUCH_KEYPAD,
  atomStrategy   = TOUCH_KEYPAD_STRATEGY,
  pointerInputDisabled = false,
}) => {
  const interp = useInterpreter(pattern, { now: host.getTimeElapsed, flushNow: host.flushNow });
  // Keep a ref so handlers always see the latest strategy without
  // re-running the reset/abort/commit effects below.
  const strategyRef = useRef(atomStrategy);
  useEffect(() => { strategyRef.current = atomStrategy; }, [atomStrategy]);
  const fireSequence = (events: AtomEvent[]): void => {
    for (const ev of events) interp.fireAtom(ev);
  };

  // UI mirror of the interpreter state. `activeMode` and `keypadValue`
  // stay local because they carry display state the spec doesn't model
  // (e.g. the VS sign prefix isn't an atom slot). They mirror the
  // interpreter's accumulator (`target` and `digits`) but with extra
  // affordances for the keypad UI.
  const [activeMode, setActiveMode]   = useState<KeypadInputMode | null>(null);
  const [keypadValue, setKeypadValue] = useState('');
  const [flashGreen, setFlashGreen]   = useState(false);
  const [flashError, setFlashError]   = useState(false);

  const modeSelectTime  = useRef<number | null>(null);
  const entryStartTime  = useRef<number | null>(null);
  const hasEntryStarted = useRef(false);
  const rmseAtMode      = useRef(0);
  const valueBefore     = useRef(0);
  const flashGreenTimer = useRef<number | null>(null);

  // Latest local-state mirrors for the onCommit callback — refs survive
  // the synchronous interpreter callback even if we've already cleared
  // React state in the handler.
  const activeModeRef = useRef<KeypadInputMode | null>(null);
  const keypadValueRef = useRef('');
  useEffect(() => { activeModeRef.current = activeMode; }, [activeMode]);
  useEffect(() => { keypadValueRef.current = keypadValue; }, [keypadValue]);

  // ── Reset registration ──────────────────────────────────────────────────
  useEffect(() => {
    host.registerOnReset(() => {
      interp.reset();
      modeSelectTime.current  = null;
      entryStartTime.current  = null;
      hasEntryStarted.current = false;
      rmseAtMode.current      = 0;
      valueBefore.current     = 0;
      setActiveMode(null);
      setKeypadValue('');
      setFlashGreen(false);
      setFlashError(false);
      if (flashGreenTimer.current !== null) {
        window.clearTimeout(flashGreenTimer.current);
        flashGreenTimer.current = null;
      }
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    return () => {
      if (flashGreenTimer.current !== null) {
        window.clearTimeout(flashGreenTimer.current);
        flashGreenTimer.current = null;
      }
    };
  }, []);

  // ── Register the interpreter log with PFDHost's right-column panel ─────
  // Re-registers on every interp mutation so the panel always sees the
  // live log + executionId. Cleanup removes the source on unmount.
  useEffect(() => {
    host.registerLogSource({
      log: interp.log,
      executionId: interp.executionId,
      patternId:   pattern.id,
      clearLog: interp.clearLog,
      markIncomplete: interp.markIncomplete,
    });
    return () => host.registerLogSource(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [interp.state.version, interp.log.length, interp.executionId]);

  // ── Staging mask: highlight active param when scratchpad has digits ────
  // host.setStagingMask is stable (memoized in PFDHost). Including `host`
  // in deps would re-fire this on every host re-render and infinite-loop.
  useEffect(() => {
    if (activeMode && keypadValue !== '') {
      host.setStagingMask({ [MODE_META[activeMode].param]: true });
    } else {
      host.setStagingMask({});
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeMode, keypadValue]);

  // ── Helpers ─────────────────────────────────────────────────────────────
  const logEntry = (
    mode: KeypadInputMode,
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

  const logAbandoned = (mode: KeypadInputMode | null, kv: string) => {
    if (!mode || !kv || kv === '-') return;
    logEntry(mode, { valueEntered: NaN, valueAfter: valueBefore.current, isValid: false, isConfirmed: false });
  };

  // ── Lifecycle: on abort, clear the UI silently ─────────────────────────
  //
  // When the interpreter aborts (e.g. validation_error after an out-of-range
  // commit attempt), the Controls clear the panel back to idle so the
  // participant re-selects a mode to start over. No warning, no in-place
  // message: the pause itself is the research signal.
  useEffect(() => {
    return interp.on('execution_abort', () => {
      setActiveMode(null);
      setKeypadValue('');
      setFlashError(false);
      setFlashGreen(false);
      modeSelectTime.current  = null;
      entryStartTime.current  = null;
      hasEntryStarted.current = false;
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [interp]);

  // ── Lifecycle: on commit, fire side effects ────────────────────────────
  //
  // The interpreter commits exactly when the user taps ENT on a valid value
  // (the ENT handler range-checks BEFORE firing the confirmation atom; an
  // out-of-range value never reaches commit). The commit payload carries
  // `target` and `digits` from the accumulator; we use the local
  // keypadValue to get the signed numeric value (the pattern's atoms don't
  // model the VS sign prefix — it's a UI affordance).
  useEffect(() => {
    return interp.on('execution_commit', () => {
      const mode = activeModeRef.current;
      const kv   = keypadValueRef.current;
      if (!mode) return;
      const num  = parseFloat(kv);
      if (isNaN(num)) return;
      const meta = MODE_META[mode];
      const finalValue = mode === 'HDG' ? ((num - 1 + 360) % 360) + 1 : num;

      AudioService.playEngagementClack();
      host.setTarget(meta.param, finalValue);
      logEntry(mode, { valueEntered: num, valueAfter: num, isValid: true, isConfirmed: true });
      host.logCalloutResponse(mode, finalValue);

      setFlashGreen(true);
      if (flashGreenTimer.current !== null) window.clearTimeout(flashGreenTimer.current);
      flashGreenTimer.current = window.setTimeout(() => {
        setFlashGreen(false);
        flashGreenTimer.current = null;
      }, 600);
      setActiveMode(null);
      setKeypadValue('');
      modeSelectTime.current  = null;
      entryStartTime.current  = null;
      hasEntryStarted.current = false;
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [interp]);

  // ── Mode select ────────────────────────────────────────────────────────
  const handleModeSelect = (mode: KeypadInputMode) => {
    if (activeMode && activeMode !== mode) logAbandoned(activeMode, keypadValue);

    // Reset the interpreter to start a fresh execution. If we were mid-entry
    // this fires execution_dismiss for the prior session (visible in the log).
    interp.reset();
    fireSequence(strategyRef.current.modeSelect(mode));

    setActiveMode(mode);
    setKeypadValue('');
    setFlashError(false);
    modeSelectTime.current  = host.timeElapsed;
    entryStartTime.current  = null;
    hasEntryStarted.current = false;
    rmseAtMode.current      = host.latestRmseRef.current;
    valueBefore.current     = host.targets[MODE_META[mode].param];
  };

  // ── Key press ──────────────────────────────────────────────────────────
  const handleKeyPress = (key: string) => {
    if (!activeMode) return;
    AudioService.playKeyTap();

    if (key === 'CLR') {
      if (keypadValue !== '' && keypadValue !== '-') {
        logAbandoned(activeMode, keypadValue);
        // Reset first (starts a fresh execution with a new id + clean log),
        // then record the cancellation on that new execution so it stays
        // visible — reset clears the log, so a pre-reset note would be wiped.
        // Re-fire the mode-select sequence to keep the user in the same mode;
        // the participant just sees their scratchpad clear.
        interp.reset();
        interp.noteRejection('cancelled_by_user', {
          mode: activeMode, scratchpad: keypadValue,
        });
        fireSequence(strategyRef.current.modeSelect(activeMode));
      }
      setKeypadValue('');
      hasEntryStarted.current = false;
      entryStartTime.current  = null;
      return;
    }

    if (key === 'ENT') {
      if (!keypadValue || keypadValue === '-') return;
      const num  = parseFloat(keypadValue);
      const meta = MODE_META[activeMode];

      if (isNaN(num) || num < meta.min || num > meta.max) {
        // Out-of-range: log the failed attempt to the host DB, record an
        // explicit modality_rejection in the interpreter log BEFORE the
        // reset (so the rejection isn't masked by the trailing
        // execution_dismiss that would otherwise be the only visible
        // aftermath), then reset + re-fire target_select to keep the
        // participant in the same mode for a retry.
        logEntry(activeMode, { valueEntered: num, valueAfter: valueBefore.current, isValid: false, isConfirmed: false });
        AudioService.playErrorBoop();
        setFlashError(true);
        // Reset first (new execution, clean log), then record the rejection
        // on it + re-fire mode-select to keep the participant in the same
        // mode for a retry. reset clears the log, so the note must follow it.
        interp.reset();
        interp.noteRejection('validation_error', {
          rule:  'out_of_range',
          mode:  activeMode,
          value: num,
          bounds: [meta.min, meta.max],
        });
        fireSequence(strategyRef.current.modeSelect(activeMode));
        setKeypadValue('');
        hasEntryStarted.current = false;
        entryStartTime.current  = null;
        window.setTimeout(() => setFlashError(false), 1500);
        return;
      }

      // Range-valid: fire the confirmation atom sequence. The
      // interpreter's execution_commit hook (see useEffect above) runs
      // synchronously inside the terminal fireAtom call and handles
      // host.setTarget, logDataEntry, logCalloutResponse, and clearing
      // local state.
      fireSequence(strategyRef.current.confirmation());
      return;
    }

    if (key === '-' && activeMode === 'VS') {
      // Sign-flag is UI-only; the pattern's value_entry atoms don't model
      // it. We toggle the local prefix on keypadValue but don't dispatch.
      setKeypadValue(prev => prev.startsWith('-') ? prev.slice(1) : '-' + prev);
      return;
    }

    // Digit key — record entry-start time, fire value_entry atom sequence,
    // update the local scratchpad.
    if (!hasEntryStarted.current) {
      entryStartTime.current  = host.timeElapsed;
      hasEntryStarted.current = true;
    }
    if (keypadValue.length < 6) {
      setKeypadValue(prev => prev + key);
      fireSequence(strategyRef.current.valueEntry(Number(key)));
    }
  };

  const getCurrentValue = (mode: KeypadInputMode | null): string => {
    if (!mode) return '--';
    return String(Math.round(host.targets[MODE_META[mode].param]));
  };

  const scratchpadBorder = flashError
    ? 'border-red-500'
    : flashGreen
      ? 'border-green-500'
      : activeMode
        ? 'border-fds-accent-mid shadow-fds-accent-glow'
        : 'border-fds-border-subtle';

  return (
    <>
      <div className={S.panelHeader}>
        {/*
         * Target IAS/HDG/ALT/VS buttons sized to match a keypad row (py-4 +
         * text-lg) so the participant has a single consistent press-target
         * size across mode-select and digit-entry. Tracked under the
         * 2026-05-20 polish pass.
         */}
        {/*
         * Gaze AOI "Target" = the fixed mode-select container (the parameters
         * the operator can be asked to change), NOT any shrink-to-fit text.
         * AOIs are tagged on stable layout boxes so the measured rect is
         * content-invariant (see measureGazeAois).
         */}
        <div className={`grid grid-cols-2 gap-2 ${pointerInputDisabled ? 'pointer-events-none' : ''}`} data-gaze-aoi="Target" data-gaze-level="fine" data-gaze-parent="Control panel">
          {(['IAS', 'HDG', 'ALT', 'VS'] as KeypadInputMode[]).map(mode => (
            <button
              key={mode}
              onClick={() => handleModeSelect(mode)}
              className={S.modeBtn(activeMode === mode, 'py-4 rounded-xl text-lg')}
            >
              {mode}
            </button>
          ))}
        </div>
      </div>

      <div className="px-6 pt-6 pb-2">
        {/*
         * Gaze AOI "Value preview" = the whole scratchpad box (mode label +
         * CUR readout + typed digits) — the verify-before-commit surface.
         * Tagged on the fixed container: the old per-text-div tags produced
         * glyph-sized rects (18–54 px) below eye-tracker accuracy.
         */}
        <div className={`bg-fds-surface border-2 rounded-xl shadow-inner ${S.tx} ${scratchpadBorder} p-4`} data-gaze-aoi="Value preview" data-gaze-level="fine" data-gaze-parent="Control panel">
          <div className="flex justify-between items-center mb-1">
            <div className={`text-xs font-bold tracking-widest ${flashError ? 'text-fds-error' : activeMode ? 'text-fds-accent' : 'text-fds-text-muted'}`}>
              {activeMode ? MODE_META[activeMode].label : 'SELECT MODE'}{flashError ? ' — INVALID' : ''}
            </div>
          </div>
          <div className="flex justify-between items-end h-10">
            <div className={`font-mono text-sm transition-colors duration-300 flex items-center ${flashGreen ? 'text-fds-staged' : activeMode ? 'text-fds-text-secondary' : 'text-fds-text-dim'}`}>
              CUR: {getCurrentValue(activeMode)}
            </div>
            <div className={`font-mono text-3xl tracking-wider h-10 flex items-center ${activeMode ? 'text-fds-text' : 'text-fds-text-dim'}`}>
              {keypadValue || (activeMode ? <span className="text-fds-accent animate-pulse">_</span> : <span className="opacity-0">_</span>)}
            </div>
          </div>
        </div>
      </div>

      <div className="px-6 pb-6 flex-1 flex flex-col justify-start">
        <div className={`grid grid-cols-3 gap-3 my-6 transition-opacity duration-300 ${activeMode ? 'opacity-100' : 'opacity-50 pointer-events-none'} ${pointerInputDisabled ? 'pointer-events-none' : ''}`} data-gaze-aoi="Keypad" data-gaze-level="fine" data-gaze-parent="Control panel">
          {[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => (
            <button
              key={n}
              onClick={() => handleKeyPress(String(n))}
              disabled={!activeMode}
              className={S.keypadDigit}
            >
              {n}
            </button>
          ))}
          <button
            onClick={() => handleKeyPress('-')}
            disabled={!activeMode || activeMode !== 'VS'}
            className={`${S.keypadDigit} disabled:opacity-30`}
          >
            +/-
          </button>
          <button
            onClick={() => handleKeyPress('0')}
            disabled={!activeMode}
            className={S.keypadDigit}
          >
            0
          </button>
          <button
            onClick={() => handleKeyPress('CLR')}
            disabled={!activeMode}
            className="bg-fds-error-tint hover:bg-red-800/40 active:bg-red-700/50 text-fds-error font-bold text-sm py-4 rounded-xl border border-fds-error-tint-border transition-colors shadow-sm flex items-center justify-center gap-1 disabled:cursor-not-allowed"
          >
            <Delete size={16} /> CLR
          </button>
          <div className="col-span-3 mt-2">
            <button
              onClick={() => handleKeyPress('ENT')}
              disabled={!activeMode || !keypadValue || keypadValue === '-'}
              className={S.enterBtn(!!(activeMode && keypadValue && keypadValue !== '-'))}
            >
              ENTER
            </button>
          </div>
        </div>
      </div>

    </>
  );
};
