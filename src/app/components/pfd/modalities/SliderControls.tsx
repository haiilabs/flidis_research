import React, { useEffect, useRef, useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import * as S from '../../../styles';
import { AudioService } from '../../../utils/audio';
import type { ModalityProps } from '../PFDHost';
import type { ActiveTargets } from '../PrimaryFlightDisplay';
import { useInterpreter } from '../../../spec/interpreter';
import { TOUCH_SLIDER_MULTI, TOUCH_SLIDER_SINGLE } from '../../../spec/patterns';

export type SliderVariant = 'multi' | 'single';

interface SliderImplProps extends ModalityProps {
  variant: SliderVariant;
}

const SLIDER_CONFIGS = {
  airspeed: { label: 'Airspeed (IAS)', min: 0,     max: 500,   step: 1,   unit: 'kts' },
  altitude: { label: 'Altitude (ALT)', min: 0,     max: 40000, step: 100, unit: 'ft' },
  vsi:      { label: 'Vertical Speed', min: -6000, max: 6000,  step: 100, unit: 'ft/min' },
  heading:  { label: 'Heading (HDG)',  min: 1,     max: 360,   step: 1,   unit: '°' },
} as const;

type SliderName = keyof typeof SLIDER_CONFIGS;

const SLIDER_TO_PARAM: Record<SliderName, 'IAS' | 'ALT' | 'VS' | 'HDG'> = {
  airspeed: 'IAS', altitude: 'ALT', vsi: 'VS', heading: 'HDG',
};

type ControlMode = 'IAS' | 'ALT' | 'VS' | 'HDG';

const MODE_CONFIGS: Record<ControlMode, { min: number; max: number; step: number; unit: string; label: string; param: keyof typeof SLIDER_CONFIGS }> = {
  IAS: { min: 0,     max: 500,   step: 1,   unit: 'kts',    label: 'Airspeed',       param: 'airspeed' },
  ALT: { min: 0,     max: 40000, step: 100, unit: 'ft',     label: 'Altitude',       param: 'altitude' },
  VS:  { min: -6000, max: 6000,  step: 100, unit: 'ft/min', label: 'Vertical Speed', param: 'vsi' },
  HDG: { min: 1,     max: 360,   step: 1,   unit: '°',      label: 'Heading',        param: 'heading' },
};

/**
 * Internal implementation. Each variant ('multi' | 'single') is exported
 * below as a thin wrapper so the modality registry can bind one
 * `Controls` component per pattern (touch.slider.multi vs touch.slider.single).
 *
 * Both variants are interpreter-migrated. The pattern's value_entry atom
 * is a single discrete event (signal_structure: 'continuous' lives on the
 * atom for channel-load accounting, but the interpreter still advances
 * the cursor after one match). Per-tick onChange updates live in local
 * UI state; the value_entry + confirmation atoms only fire at release /
 * confirm time, carrying the final value. This trades per-tick log
 * detail for a cleaner mapping onto the pattern's two-atom sequence.
 */
const SliderImpl: React.FC<SliderImplProps> = ({ host, variant }) => {
  const isMultiSlider = variant === 'multi';
  const pattern = isMultiSlider ? TOUCH_SLIDER_MULTI : TOUCH_SLIDER_SINGLE;
  const interp = useInterpreter(pattern, { now: host.getTimeElapsed, flushNow: host.flushNow });

  // ── Multi-slider state ──────────────────────────────────────────────────
  const [localTargets, setLocalTargets] = useState<Partial<typeof host.targets>>({});
  const entryStartTimes = useRef<Partial<Record<SliderName, number>>>({});
  const rmseAtEntry     = useRef<Partial<Record<SliderName, number>>>({});
  // Which slider's drag-start has already been recorded for the current
  // execution. Used to fire a single `drag_started` modality_event on the
  // first onChange tick — that lazily creates the interpreter execution,
  // anchoring `startedAt` to first-motion-time so `execution_commit.durationMs`
  // measures actual drag→release duration rather than the ~0 ms gap between
  // the value_entry + confirmation atoms that both fire on release.
  const dragActiveRef = useRef<SliderName | null>(null);

  // ── Single-slider state ─────────────────────────────────────────────────
  const [activeMode,  setActiveMode]  = useState<ControlMode | null>(null);
  const [stagedValue, setStagedValue] = useState<number>(10000);
  const modeSelectTime       = useRef<number | null>(null);
  const singleEntryStartTime = useRef<number | null>(null);
  const rmseAtMode           = useRef(0);
  const valueBefore          = useRef(0);
  // Per-mode adjustment counters — feed the value_entry atom's `meta`
  // field so post-hoc analysis can distinguish drag from +/− usage. Both
  // paths feed `stagedValue` identically; without this, the committed
  // log entry shows only the final number and `mechanism: 'drag'` (the
  // spec doesn't model +/− as a separate mechanism).
  const dragAdjustments       = useRef(0);
  const plusMinusAdjustments  = useRef(0);

  // ── Reset handler ───────────────────────────────────────────────────────
  useEffect(() => {
    host.registerOnReset(() => {
      interp.reset();
      entryStartTimes.current = {};
      rmseAtEntry.current     = {};
      modeSelectTime.current       = null;
      singleEntryStartTime.current = null;
      rmseAtMode.current           = 0;
      valueBefore.current          = 0;
      dragAdjustments.current      = 0;
      plusMinusAdjustments.current = 0;
      dragActiveRef.current        = null;
      setActiveMode(null);
      setStagedValue(10000);
      setLocalTargets({});
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Sync staged value when single-slider mode is selected ───────────────
  useEffect(() => {
    if (!activeMode) return;
    setStagedValue(host.targets[MODE_CONFIGS[activeMode].param]);
  }, [activeMode]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Register the interpreter log with PFDHost's right-column panel ─────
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

  // ── Staging mask → host overlay ─────────────────────────────────────────
  useEffect(() => {
    const mask: Partial<ActiveTargets> = {};
    if (isMultiSlider) {
      (Object.keys(localTargets) as SliderName[]).forEach(name => {
        mask[name] = true;
      });
    } else if (activeMode) {
      const cfg = MODE_CONFIGS[activeMode];
      if (Math.abs(stagedValue - host.targets[cfg.param]) > cfg.step * 0.5) {
        mask[cfg.param] = true;
      }
    }
    host.setStagingMask(mask);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isMultiSlider, localTargets, activeMode, stagedValue]);

  // ── Lifecycle: on abort, clear UI back to idle ─────────────────────────
  // Aborts here are explicit (e.g. dismiss-by-reset). onAbort clears any
  // local entry-start tracking. For single-slider, an abort mid-flow (after
  // mode select but before OK) also drops the active-mode highlight. If the
  // participant simply walks away mid-entry, the host closes the awaiting
  // execution as `incomplete` at the task boundary.
  useEffect(() => {
    return interp.on('execution_abort', () => {
      entryStartTimes.current = {};
      rmseAtEntry.current     = {};
      dragActiveRef.current   = null;
      setLocalTargets({});
      setActiveMode(null);
      setStagedValue(10000);
      modeSelectTime.current       = null;
      singleEntryStartTime.current = null;
      dragAdjustments.current      = 0;
      plusMinusAdjustments.current = 0;
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [interp]);

  // ── Multi-slider handlers ───────────────────────────────────────────────
  const getValue = (name: SliderName): number =>
    localTargets[name] !== undefined ? (localTargets[name] as number) : (host.targets[name] as number);

  const handleSliderChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const name = e.target.name as SliderName;
    const v    = Number(e.target.value);

    if (entryStartTimes.current[name] === undefined) {
      entryStartTimes.current[name] = host.timeElapsed;
      rmseAtEntry.current[name]     = host.latestRmseRef.current;
    }

    // First drag motion of this execution — fire a modality_event so the
    // lazy interpreter creates its execution NOW and anchors `startedAt`
    // to the moment the participant first moved the slider. Without this,
    // value_entry + confirmation only fire on release (both within a
    // millisecond of each other), and the commit's durationMs is ~0.
    // If the user grabs a different slider mid-drag, reset and re-anchor.
    if (dragActiveRef.current !== name) {
      if (dragActiveRef.current !== null) interp.reset();
      interp.noteEvent('drag_started', {
        mode:         SLIDER_TO_PARAM[name],
        initialValue: v,
      });
      dragActiveRef.current = name;
    }

    if (name === 'vsi') {
      const prev = (localTargets.vsi ?? host.targets.vsi) as number;
      if ((prev < 0 && v >= 0) || (prev > 0 && v <= 0)) AudioService.playCenterDetent();
      else AudioService.playKnobTurn();
    } else {
      AudioService.playKnobTurn();
    }

    setLocalTargets(prev => ({ ...prev, [name]: v }));
  };

  const handleSliderCommit = (e: React.SyntheticEvent<HTMLInputElement>) => {
    const input     = e.target as HTMLInputElement;
    const name      = input.name as SliderName;
    const v         = Number(input.value);
    const prevValue = host.targets[name] as number;

    // The execution was already created (and `startedAt` anchored to the
    // first drag motion) via the `drag_started` modality_event in
    // handleSliderChange. Fire value_entry + confirmation against the
    // same execution so durationMs measures first-drag → release.
    interp.fireAtom({ modality: 'touch', role: 'value_entry', mechanism: 'drag', value: v });
    const result = interp.fireAtom({ modality: 'touch', role: 'confirmation', mechanism: 'tap' });

    if (result.kind !== 'committed') return;

    AudioService.playEngagementClack();
    host.setTarget(name, v);

    const tModeSelect = entryStartTimes.current[name] ?? host.timeElapsed;
    const tConfirm    = host.timeElapsed;
    host.logDataEntry({
      tModeSelect, tEntryStart: tModeSelect, tConfirm,
      mode: SLIDER_TO_PARAM[name],
      valueBefore: prevValue, valueEntered: v, valueAfter: v,
      isValid: true, isConfirmed: true,
      timeToEntryMs: 0,
      timeToConfirmMs: Math.round((tConfirm - tModeSelect) * 1000),
      rmseAtEntry:    rmseAtEntry.current[name] ?? host.latestRmseRef.current,
      rmseAtConfirm:  host.latestRmseRef.current,
      pitchAtConfirm: host.latestPitchRef.current,
      rollAtConfirm:  host.latestRollRef.current,
    });

    host.logCalloutResponse(SLIDER_TO_PARAM[name], v);

    delete entryStartTimes.current[name];
    delete rmseAtEntry.current[name];
    setLocalTargets(prev => { const n = { ...prev }; delete n[name]; return n; });
    // Ready for the next drag to anchor a fresh execution.
    dragActiveRef.current = null;
  };

  // ── Single-slider handlers ──────────────────────────────────────────────
  const handleModeSelect = (mode: ControlMode) => {
    // Reset to start a fresh execution before firing target_select. If a
    // prior session was awaiting (mode selected but not confirmed), the
    // reset fires execution_dismiss; that's the right semantic — the user
    // is abandoning the prior partial entry.
    interp.reset();
    interp.fireAtom({ modality: 'touch', role: 'target_select', mechanism: 'tap', value: mode });

    setActiveMode(mode);
    modeSelectTime.current       = host.timeElapsed;
    singleEntryStartTime.current = null;
    rmseAtMode.current           = host.latestRmseRef.current;
    valueBefore.current          = host.targets[MODE_CONFIGS[mode].param];
    dragAdjustments.current      = 0;
    plusMinusAdjustments.current = 0;
  };

  const config = activeMode ? MODE_CONFIGS[activeMode] : MODE_CONFIGS['ALT'];
  const isPanelActive = activeMode
    ? Math.abs(stagedValue - host.targets[config.param]) > config.step * 0.5
    : false;

  const handleSingleSliderChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!activeMode) return;
    if (singleEntryStartTime.current === null) {
      singleEntryStartTime.current = host.timeElapsed;
    }
    const v = Number(e.target.value);
    if (v !== stagedValue) dragAdjustments.current += 1;
    if (activeMode === 'VS') {
      if ((stagedValue < 0 && v >= 0) || (stagedValue > 0 && v <= 0)) AudioService.playCenterDetent();
      else AudioService.playKnobTurn();
    } else {
      AudioService.playKnobTurn();
    }
    setStagedValue(v);
  };

  const handleConfirm = () => {
    if (!activeMode) return;

    // Compute the interaction source from the per-adjustment counters.
    // The pattern's value_entry only allows mechanism: 'drag', so the
    // distinction between slider drag and +/− presses lives in `meta`.
    const drags  = dragAdjustments.current;
    const clicks = plusMinusAdjustments.current;
    const interactionSource: 'drag' | 'plus_minus' | 'mixed' | 'none' =
      drags > 0 && clicks > 0 ? 'mixed' :
      drags > 0               ? 'drag' :
      clicks > 0              ? 'plus_minus' :
                                'none';

    // Fire value_entry (with the final staged value) then confirmation.
    // The interpreter commits synchronously inside the second fireAtom.
    interp.fireAtom({
      modality: 'touch', role: 'value_entry', mechanism: 'drag', value: stagedValue,
      meta: { interactionSource, adjustments: drags + clicks, dragAdjustments: drags, plusMinusAdjustments: clicks },
    });
    const result = interp.fireAtom({ modality: 'touch', role: 'confirmation', mechanism: 'tap' });

    if (result.kind !== 'committed') return;

    AudioService.playEngagementClack();
    host.setTarget(MODE_CONFIGS[activeMode].param, stagedValue);

    const tModeSelect = modeSelectTime.current ?? host.timeElapsed;
    const tEntryStart = singleEntryStartTime.current ?? tModeSelect;
    const tConfirm    = host.timeElapsed;
    host.logDataEntry({
      tModeSelect, tEntryStart, tConfirm,
      mode: activeMode,
      valueBefore: valueBefore.current,
      valueEntered: stagedValue, valueAfter: stagedValue,
      isValid: true, isConfirmed: true,
      timeToEntryMs:   Math.round((tEntryStart - tModeSelect) * 1000),
      timeToConfirmMs: Math.round((tConfirm - tModeSelect) * 1000),
      rmseAtEntry:    rmseAtMode.current,
      rmseAtConfirm:  host.latestRmseRef.current,
      pitchAtConfirm: host.latestPitchRef.current,
      rollAtConfirm:  host.latestRollRef.current,
    });

    host.logCalloutResponse(activeMode, stagedValue);

    setActiveMode(null);
    modeSelectTime.current        = null;
    singleEntryStartTime.current  = null;
    dragAdjustments.current       = 0;
    plusMinusAdjustments.current  = 0;
  };

  // ── Render ──────────────────────────────────────────────────────────────
  if (isMultiSlider) {
    return (
      <>
        <div className="flex-1 overflow-y-auto space-y-8 custom-scrollbar px-6 py-6">
          <div className="space-y-6">
            <h3 className={S.sectionHeader}>Performance</h3>
            {(['airspeed', 'altitude', 'vsi'] as SliderName[]).map(name => {
              const c = SLIDER_CONFIGS[name];
              const isActive = localTargets[name] !== undefined;
              return (
                <div key={name} className="space-y-2">
                  <div className="flex justify-between text-sm">
                    <label className="text-fds-text-secondary font-medium">{c.label}</label>
                    <span className={`font-mono transition-colors duration-300 ${isActive ? 'text-fds-accent' : 'text-fds-text-muted'}`}>
                      {Math.round(getValue(name))} {c.unit}
                    </span>
                  </div>
                  <input
                    type="range" name={name}
                    min={c.min} max={c.max} step={c.step}
                    value={getValue(name)}
                    onChange={handleSliderChange}
                    onMouseUp={handleSliderCommit}
                    onTouchEnd={handleSliderCommit}
                    onKeyUp={handleSliderCommit}
                    className={`w-full bg-fds-surface-raised h-2 rounded-lg appearance-none cursor-pointer transition-all duration-300 ${isActive ? 'accent-cyan-500' : 'accent-neutral-600'}`}
                  />
                </div>
              );
            })}
          </div>

          <div className="space-y-6 pb-6">
            <h3 className={S.sectionHeader}>Navigation</h3>
            {(['heading'] as SliderName[]).map(name => {
              const c = SLIDER_CONFIGS[name];
              const isActive = localTargets[name] !== undefined;
              return (
                <div key={name} className="space-y-2">
                  <div className="flex justify-between text-sm">
                    <label className="text-fds-text-secondary font-medium">{c.label}</label>
                    <span className={`font-mono transition-colors duration-300 ${isActive ? 'text-fds-accent' : 'text-fds-text-muted'}`}>
                      {Math.round(getValue(name))}{c.unit}
                    </span>
                  </div>
                  <input
                    type="range" name={name}
                    min={c.min} max={c.max} step={c.step}
                    value={getValue(name)}
                    onChange={handleSliderChange}
                    onMouseUp={handleSliderCommit}
                    onTouchEnd={handleSliderCommit}
                    onKeyUp={handleSliderCommit}
                    className={`w-full bg-fds-surface-raised h-2 rounded-lg appearance-none cursor-pointer transition-all duration-300 ${isActive ? 'accent-cyan-500' : 'accent-neutral-600'}`}
                  />
                </div>
              );
            })}
          </div>
        </div>
      </>
    );
  }

  // Single-slider
  return (
    <>
      <div className="p-8 border-b border-fds-border">
        <div className="grid grid-cols-2 gap-4">
          {(['IAS', 'ALT', 'VS', 'HDG'] as ControlMode[]).map(mode => (
            <button
              key={mode}
              onClick={() => handleModeSelect(mode)}
              className={`py-3 rounded-md border text-sm font-bold tracking-wider transition-all ${
                activeMode === mode
                  ? 'border-fds-accent-tint-border text-fds-accent bg-fds-accent-tint shadow-fds-accent-glow'
                  : 'border-fds-border-subtle text-fds-text-secondary hover:border-neutral-500 bg-fds-surface-card'
              }`}
            >
              {mode}
            </button>
          ))}
        </div>
      </div>

      <div className={`flex-1 p-8 flex flex-col justify-center gap-8 transition-opacity duration-300 ${activeMode ? 'opacity-100' : 'opacity-50 pointer-events-none'}`}>
        <div className="flex items-center gap-4">
          <div className={`flex-1 bg-[#1a1a1a] border rounded-md py-3 px-4 text-center transition-colors duration-300 ${isPanelActive ? 'border-fds-accent-tint-border shadow-fds-accent-glow' : 'border-fds-border-subtle'}`}>
            <span className={`text-2xl font-bold tracking-wider transition-colors duration-300 ${isPanelActive ? 'text-fds-accent' : 'text-fds-text-secondary'}`}>
              {activeMode ? stagedValue : '--'}
            </span>
          </div>
          <button
            onClick={handleConfirm}
            disabled={!isPanelActive}
            className={`transition-all duration-300 rounded-md py-3 px-6 font-bold text-lg h-full ${
              isPanelActive
                ? 'bg-fds-accent-tint border border-fds-accent-tint-border text-fds-accent hover:bg-cyan-900 hover:text-fds-text shadow-fds-accent-glow'
                : 'bg-fds-surface-card border border-fds-border-subtle text-fds-text-muted'
            }`}
          >
            OK
          </button>
        </div>

        <div className="flex items-center gap-6 mt-4">
          <button
            onClick={() => { if (!activeMode) return; AudioService.playKnobTurn(); plusMinusAdjustments.current += 1; setStagedValue(v => Math.max(config.min, v - config.step)); }}
            disabled={!activeMode}
            className="w-14 h-14 rounded-md border border-fds-border-subtle bg-fds-surface-card text-fds-text-secondary flex items-center justify-center hover:bg-fds-surface-raised hover:text-fds-text transition-colors shadow-lg active:scale-95 disabled:opacity-50 disabled:pointer-events-none"
          >
            <Minus size={24} />
          </button>

          <div className="flex-1 relative h-16 flex items-center group">
            <div className="absolute w-full h-1 bg-fds-surface-raised rounded-full" />
            <input
              type="range"
              min={config.min} max={config.max} step={config.step}
              value={stagedValue}
              onChange={handleSingleSliderChange}
              disabled={!activeMode}
              className="absolute w-full h-10 opacity-0 cursor-pointer z-20 disabled:cursor-not-allowed"
            />
            <div
              className={`absolute w-8 h-8 rounded-full border-2 bg-[#1a1a1a] shadow-[0_0_10px_rgba(0,0,0,0.8)] pointer-events-none z-10 flex items-center justify-center transition-all duration-150 ${isPanelActive ? 'border-cyan-600' : 'border-neutral-600'}`}
              style={{ left: activeMode ? `calc(${((stagedValue - config.min) / (config.max - config.min)) * 100}% - 16px)` : 'calc(50% - 16px)' }}
            >
              <div className={`w-3 h-3 rounded-full transition-colors duration-300 ${isPanelActive ? 'bg-cyan-500 shadow-[0_0_5px_rgba(6,182,212,0.5)]' : 'bg-neutral-500'}`} />
            </div>
          </div>

          <button
            onClick={() => { if (!activeMode) return; AudioService.playKnobTurn(); plusMinusAdjustments.current += 1; setStagedValue(v => Math.min(config.max, v + config.step)); }}
            disabled={!activeMode}
            className="w-14 h-14 rounded-md border border-fds-border-subtle bg-fds-surface-card text-fds-text-secondary flex items-center justify-center hover:bg-fds-surface-raised hover:text-fds-text transition-colors shadow-lg active:scale-95 disabled:opacity-50 disabled:pointer-events-none"
          >
            <Plus size={24} />
          </button>
        </div>
      </div>
    </>
  );
};

/** Multi-slider variant — one dedicated slider per setpoint (touch.slider.multi). */
export const SliderMultiControls: React.FC<ModalityProps> = (props) => (
  <SliderImpl {...props} variant="multi" />
);

/** Single-slider variant — one shared slider with target_select (touch.slider.single). */
export const SliderSingleControls: React.FC<ModalityProps> = (props) => (
  <SliderImpl {...props} variant="single" />
);
