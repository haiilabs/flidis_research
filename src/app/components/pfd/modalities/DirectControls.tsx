import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Hand, Check, X } from 'lucide-react';
import * as S from '../../../styles';
import { AudioService } from '../../../utils/audio';
import type { ModalityProps } from '../PFDHost';
import type { TapeId } from '../PrimaryFlightDisplay';
import { useInterpreter } from '../../../spec/interpreter';
import { TOUCH_GESTURE_TAPE } from '../../../spec/patterns';

type InputMode = 'IAS' | 'ALT' | 'HDG' | 'VS';

const MODE_META: Record<InputMode, {
  label: string; min: number; max: number; param: 'airspeed' | 'altitude' | 'heading' | 'vsi';
  step: number; unit: string; pxPerStep: number;
}> = {
  IAS: { label: 'AIRSPEED',  min: 0,     max: 500,   param: 'airspeed', step: 5,   unit: 'kt',     pxPerStep: 15 },
  ALT: { label: 'ALTITUDE',  min: 0,     max: 40000, param: 'altitude', step: 100, unit: 'ft',     pxPerStep: 8  },
  HDG: { label: 'HEADING',   min: 1,     max: 360,   param: 'heading',  step: 5,   unit: '°',      pxPerStep: 20 },
  VS:  { label: 'VERT SPD',  min: -6000, max: 6000,  param: 'vsi',      step: 100, unit: 'ft/min', pxPerStep: 10 },
};

/**
 * touch.gesture.tape — tap PFD tape → drag to scrub → tap again (or
 * CONFIRM button) to commit. Migrated onto the interpreter, with a
 * deliberate trade-off: drag ticks don't fire value_entry atoms (the
 * pattern's atom-leaf advances the cursor after one match, so a second
 * value_entry would no_match). Instead, drags accumulate in local
 * stagedValue and a single value_entry atom (with the final value)
 * fires at confirm time, immediately followed by the confirmation atom.
 *
 * Atom flow:
 *   First tape tap on T   → reset() + target_select atom (value: T)
 *   Drag                  → local accumulator only; no atom dispatch
 *   Second tap on T       → value_entry (final value) + confirmation
 *   Tap on a different T  → noteRejection (cancelled_by_user: tape_switch)
 *                           + reset() + new target_select
 *   CANCEL button         → noteRejection (cancelled_by_user: cancel) + reset
 *   Escape key            → log abandoned + noteRejection + reset
 *
 * If the user selects a tape and walks away without committing, the host
 * closes the awaiting execution as `incomplete` at the task boundary.
 */
export const DirectControls: React.FC<ModalityProps> = ({ host }) => {
  const interp = useInterpreter(TOUCH_GESTURE_TAPE, { now: host.getTimeElapsed, flushNow: host.flushNow });

  const [activeMode,  setActiveMode]  = useState<InputMode | null>(null);
  const [stagedValue, setStagedValue] = useState<number | null>(null);
  const [flashGreen,  setFlashGreen]  = useState(false);

  const modeSelectTime = useRef<number | null>(null);
  const rmseAtMode     = useRef(0);
  const valueBefore    = useRef(0);
  const dragAccumRef   = useRef(0);

  // Refs mirroring the latest mode/staged so the keyboard handler closure
  // (registered once on mount) sees current values without re-binding.
  const activeModeRef  = useRef<InputMode | null>(null);
  const stagedValueRef = useRef<number | null>(null);
  useEffect(() => { activeModeRef.current  = activeMode;  }, [activeMode]);
  useEffect(() => { stagedValueRef.current = stagedValue; }, [stagedValue]);

  const getTargetValue = useCallback((mode: InputMode): number => host.targets[MODE_META[mode].param], [host.targets]);

  // ── Reset registration ──────────────────────────────────────────────────
  useEffect(() => {
    host.registerOnReset(() => {
      interp.reset();
      modeSelectTime.current = null;
      rmseAtMode.current     = 0;
      valueBefore.current    = 0;
      dragAccumRef.current   = 0;
      setActiveMode(null);
      setStagedValue(null);
      setFlashGreen(false);
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Register the interpreter log with PFDHost's right-column panel ─────
  useEffect(() => {
    host.registerLogSource({
      log: interp.log,
      executionId: interp.executionId,
      patternId:   TOUCH_GESTURE_TAPE.id,
      clearLog: interp.clearLog,
      markIncomplete: interp.markIncomplete,
    });
    return () => host.registerLogSource(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [interp.state.version, interp.log.length, interp.executionId]);

  // ── Helpers ─────────────────────────────────────────────────────────────
  const logEntry = (
    mode: InputMode,
    overrides: { valueEntered: number; valueAfter: number; isValid: boolean; isConfirmed: boolean },
  ) => {
    if (modeSelectTime.current === null) return;
    const tModeSelect = modeSelectTime.current;
    const tConfirm    = host.timeElapsed;
    host.logDataEntry({
      tModeSelect, tEntryStart: tModeSelect, tConfirm,
      mode,
      valueBefore: valueBefore.current,
      ...overrides,
      timeToEntryMs: 0,
      timeToConfirmMs: Math.round((tConfirm - tModeSelect) * 1000),
      rmseAtEntry:    rmseAtMode.current,
      rmseAtConfirm:  host.latestRmseRef.current,
      pitchAtConfirm: host.latestPitchRef.current,
      rollAtConfirm:  host.latestRollRef.current,
    });
  };

  // ── Lifecycle: on abort (explicit cancel / tape-switch), clear UI ──────
  useEffect(() => {
    return interp.on('execution_abort', () => {
      setActiveMode(null);
      setStagedValue(null);
      setFlashGreen(false);
      modeSelectTime.current = null;
      dragAccumRef.current   = 0;
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [interp]);

  // ── Tape click → activate / confirm ─────────────────────────────────────
  const handleTapeClick = useCallback((tape: TapeId) => {
    const mode = tape as InputMode;
    if (activeMode === mode) {
      // Second click on the same tape → CONFIRM
      if (stagedValue != null) {
        AudioService.playEngagementClack();
        const meta = MODE_META[mode];
        let finalValue = Math.max(meta.min, Math.min(meta.max, stagedValue));
        if (mode === 'HDG') finalValue = ((finalValue - 1 + 360) % 360) + 1;

        interp.fireAtom({
          modality: 'touch', role: 'value_entry', mechanism: 'scroll-gesture', value: finalValue,
        });
        const result = interp.fireAtom({ modality: 'touch', role: 'confirmation', mechanism: 'tap' });

        if (result.kind === 'committed') {
          host.setTarget(meta.param, finalValue);
          logEntry(mode, { valueEntered: finalValue, valueAfter: finalValue, isValid: true, isConfirmed: true });
          host.logCalloutResponse(mode, finalValue);

          setFlashGreen(true);
          window.setTimeout(() => setFlashGreen(false), 600);
        }
      }
      setActiveMode(null);
      setStagedValue(null);
      modeSelectTime.current = null;
    } else {
      // Tap on a different tape → either start fresh, or switch mid-entry.
      const switchedMidEntry = activeMode && stagedValue != null;
      if (switchedMidEntry) {
        logEntry(activeMode, { valueEntered: stagedValue, valueAfter: valueBefore.current, isValid: true, isConfirmed: false });
      }
      AudioService.playKeyTap();
      // reset() clears the log, so record the switch rejection AFTER it (on the
      // new execution) rather than before (where it would be wiped).
      interp.reset();
      if (switchedMidEntry) {
        interp.noteRejection('cancelled_by_user', {
          mode: activeMode, action: 'tape_switch', stagedValue,
        });
      }
      interp.fireAtom({ modality: 'touch', role: 'target_select', mechanism: 'tap', value: mode });

      setActiveMode(mode);
      dragAccumRef.current = 0;
      const currentTarget = getTargetValue(mode);
      setStagedValue(currentTarget);
      modeSelectTime.current = host.timeElapsed;
      rmseAtMode.current     = host.latestRmseRef.current;
      valueBefore.current    = currentTarget;
    }
  // `interp` is omitted from deps on purpose: useInterpreter returns a
  // fresh wrapper object each render, so including it would recreate
  // handleTapeClick every render, which through the registerTapeHandlers
  // useEffect below cascades into a tight PFDHost re-render loop. The
  // interp methods are read at call time via the closure, which is fine.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeMode, stagedValue, getTargetValue, host.setTarget, host.timeElapsed]);

  // ── Tape drag → adjust staged value (local; no atom fired) ──────────────
  const handleTapeDrag = useCallback((tape: TapeId, deltaPixels: number) => {
    const mode = tape as InputMode;
    if (activeMode !== mode || stagedValue == null) return;

    const meta = MODE_META[mode];
    dragAccumRef.current += deltaPixels;
    const steps = Math.trunc(dragAccumRef.current / meta.pxPerStep);
    if (steps !== 0) {
      dragAccumRef.current -= steps * meta.pxPerStep;
      const isHorizontal = mode === 'HDG';
      const direction = isHorizontal ? steps : -steps;
      const newValue = Math.max(meta.min, Math.min(meta.max, stagedValue + direction * meta.step));
      if (newValue !== stagedValue) AudioService.playTapeTick();
      setStagedValue(newValue);
    }
  }, [activeMode, stagedValue]);

  // ── Register tape handlers with host ────────────────────────────────────
  useEffect(() => {
    host.registerTapeHandlers({ onTapeClick: handleTapeClick, onTapeDrag: handleTapeDrag });
    return () => host.registerTapeHandlers(undefined);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handleTapeClick, handleTapeDrag]);

  // ── Push staged values into the PFD overlay ─────────────────────────────
  useEffect(() => {
    if (activeMode && stagedValue != null) {
      host.setStagedValues({ [MODE_META[activeMode].param]: stagedValue });
      host.setStagingMask({ [MODE_META[activeMode].param]: true });
    } else {
      host.setStagedValues(undefined);
      host.setStagingMask({});
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeMode, stagedValue]);

  // ── Cancel button (no log entry, no rejection note — just abort) ───────
  const handleCancel = () => {
    // reset() clears the log → record the rejection on the post-reset
    // execution so it persists.
    const cancelledMode = activeMode;
    interp.reset();
    if (cancelledMode) {
      interp.noteRejection('cancelled_by_user', { mode: cancelledMode, action: 'cancel_button' });
    }
    setActiveMode(null);
    setStagedValue(null);
    modeSelectTime.current = null;
  };

  // ── Cancel on Escape ────────────────────────────────────────────────────
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && activeModeRef.current) {
        const mode  = activeModeRef.current;
        const staged = stagedValueRef.current;
        if (staged != null) {
          logEntry(mode, { valueEntered: staged, valueAfter: valueBefore.current, isValid: true, isConfirmed: false });
        }
        // reset() clears the log → record the rejection after it.
        interp.reset();
        if (staged != null) {
          interp.noteRejection('cancelled_by_user', { mode, action: 'escape_key', stagedValue: staged });
        }
        setActiveMode(null);
        setStagedValue(null);
        modeSelectTime.current = null;
      }
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <>
      <div className={S.panelHeader}>
        <div className="flex items-center gap-3">
          <Hand className="w-5 h-5 text-fds-accent" />
          <h2 className="text-sm font-bold text-fds-text tracking-wider">DIRECT MANIPULATION</h2>
        </div>
        <p className="text-[11px] text-fds-text-muted mt-2 leading-relaxed">
          Tap a tape to select it. Drag to adjust the value. Tap again to confirm.
        </p>
      </div>

      <div className="p-4 flex-1 flex flex-col gap-4">
        <div className={`bg-fds-surface border-2 rounded-xl p-4 ${S.tx} ${
          flashGreen ? 'border-green-500' : activeMode ? 'border-fds-accent-mid shadow-fds-accent-glow' : 'border-fds-border-subtle'
        }`}>
          {activeMode ? (
            <>
              <div className="text-xs font-bold text-fds-accent tracking-widest mb-3">
                {MODE_META[activeMode].label}
              </div>
              <div className="flex justify-between items-center">
                <div className="text-fds-text-muted text-xs font-mono">CURRENT</div>
                <div className="text-fds-text-secondary font-mono text-lg">
                  {Math.round(getTargetValue(activeMode))}
                </div>
              </div>
              <div className="w-full h-px bg-fds-surface-raised my-2" />
              <div className="flex justify-between items-center">
                <div className="text-fds-staged text-xs font-mono font-bold">STAGED</div>
                <div className="text-fds-staged font-mono text-2xl font-bold">
                  {stagedValue != null ? Math.round(stagedValue) : '—'}
                </div>
              </div>
              <div className="text-[10px] text-fds-text-dim text-right mt-1">
                {MODE_META[activeMode].unit}
              </div>

              {stagedValue != null && stagedValue !== getTargetValue(activeMode) && (
                <div className={`mt-3 text-center font-mono text-sm font-bold ${
                  stagedValue > getTargetValue(activeMode) ? 'text-fds-success' : 'text-fds-staged'
                }`}>
                  {stagedValue > getTargetValue(activeMode) ? '▲' : '▼'}{' '}
                  {Math.abs(Math.round(stagedValue - getTargetValue(activeMode)))} {MODE_META[activeMode].unit}
                </div>
              )}
            </>
          ) : (
            <div className="text-center py-6">
              <div className="text-fds-text-dim text-xs font-bold tracking-widest mb-2">
                {flashGreen ? 'VALUE SET' : 'NO TARGET SELECTED'}
              </div>
              <div className="text-fds-text-dim text-[10px] leading-relaxed">
                Click any tape on the PFD to begin
              </div>
            </div>
          )}
        </div>

        {activeMode && (
          <div className="flex gap-2">
            <button
              onClick={() => handleTapeClick(activeMode)}
              disabled={stagedValue == null}
              className="flex-1 flex items-center justify-center gap-2 py-3 rounded-xl border font-bold text-sm transition-colors bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700 text-white border-emerald-500 shadow-emerald-900/50"
            >
              <Check size={16} /> CONFIRM
            </button>
            <button
              onClick={handleCancel}
              className="flex-1 flex items-center justify-center gap-2 py-3 rounded-xl border font-bold text-sm transition-colors bg-fds-surface-raised hover:bg-fds-surface-raised text-fds-text-secondary border-fds-border-subtle"
            >
              <X size={16} /> CANCEL
            </button>
          </div>
        )}

        {activeMode && (
          <div className="text-center text-[10px] text-fds-text-dim mt-auto">
            Drag step: {MODE_META[activeMode].step} {MODE_META[activeMode].unit} per {MODE_META[activeMode].pxPerStep}px
          </div>
        )}
      </div>
    </>
  );
};
