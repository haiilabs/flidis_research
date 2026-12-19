/**
 * JoystickCalibrationWizard — guided capture of a controller's
 * activate button + focus button + hat-switch directions.
 *
 * Step machine (linear, restartable):
 *
 *   idle
 *     ↓ "Start"
 *   awaiting-activate   ← prompts: "Press your ACTIVATE button (your '1')"
 *     ↓ button captured
 *   awaiting-focus      ← prompts: "Press your FOCUS button (your '3')"
 *     ↓ button captured
 *   awaiting-hat-up     ← prompts: "Push the HAT UP"
 *     ↓ button OR axis captured (sets `hat.kind`)
 *   awaiting-hat-down   ← same kind as up
 *     ↓
 *   awaiting-hat-left
 *     ↓
 *   awaiting-hat-right
 *     ↓
 *   review              ← shows captured mapping, allows Save or Restart
 *     ↓ "Save"
 *   saved
 *
 * Capture mechanics: at each prompt we snapshot the gamepad's button
 * + axis state, then poll at 60 Hz looking for the first transition
 * (button flip false→true OR axis crossing the AXIS_THRESHOLD from
 * below). The first transition is the answer; advance to the next
 * step. Hat-direction captures reuse the hat-kind detected on UP so
 * mixing button-style + axis-style hat captures within one mapping
 * isn't possible (shouldn't happen for real hardware).
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Gamepad2, RotateCcw, Save, X, AlertCircle, Check } from 'lucide-react';
import {
  CaptureTracker,
  readActiveGamepad,
  AXIS_DELTA_FROM_BASELINE,
  type GamepadCapture,
  type GamepadSnapshot,
} from '../../utils/gamepadCapture';
import { useGamepadState } from '../../hooks/useGamepadState';
import {
  useJoystickMapping,
  type HatMapping,
  type JoystickMapping,
} from '../../hooks/useJoystickMapping';

// ── Steps ───────────────────────────────────────────────────────────────────

type StepKey =
  | 'idle'
  | 'awaiting-activate'
  | 'awaiting-hat-up'
  | 'awaiting-hat-down'
  | 'awaiting-hat-left'
  | 'awaiting-hat-right'
  | 'review'
  | 'saved';

interface StepInfo {
  prompt: string;
  hint:   string;
}

const STEP_INFO: Partial<Record<StepKey, StepInfo>> = {
  'awaiting-activate':  { prompt: 'Press your ACTIVATE / SELECT button', hint: 'A single button does both jobs: clicks the focused element, AND focuses the panel when nothing is focused. Your physical button 1.' },
  'awaiting-hat-up':    { prompt: 'Push the HAT UP',                     hint: 'The cursor navigation direction. Hold for ~1 second. Stick X/Y axes are ignored so you can rest your hand on the stick.' },
  'awaiting-hat-down':  { prompt: 'Push the HAT DOWN',                   hint: 'Hold for ~1 second.' },
  'awaiting-hat-left':  { prompt: 'Push the HAT LEFT',                   hint: 'Hold for ~1 second.' },
  'awaiting-hat-right': { prompt: 'Push the HAT RIGHT',                  hint: 'Hold for ~1 second.' },
};

/** Stick X/Y are universally on axes 0 and 1. Ignored during hat capture so an incidental stick nudge can't beat the hat. */
const HAT_IGNORED_AXES = new Set<number>([0, 1]);

interface WizardDraft {
  controllerId:   string | null;
  activateIndex:  number | null;
  hatKind:        'buttons' | 'axis' | null;
  hatUp:          GamepadCapture | null;
  hatDown:        GamepadCapture | null;
  hatLeft:        GamepadCapture | null;
  hatRight:       GamepadCapture | null;
}

function emptyDraft(): WizardDraft {
  return {
    controllerId:   null,
    activateIndex:  null,
    hatKind:        null,
    hatUp:          null,
    hatDown:        null,
    hatLeft:        null,
    hatRight:       null,
  };
}

// ── Component ───────────────────────────────────────────────────────────────

interface Props {
  /** Optional callback fired after the user saves. The new mapping is also retrievable via `useJoystickMapping`. */
  onSaved?: (mapping: JoystickMapping) => void;
  /** Optional close affordance — when present, renders an X button in the header. */
  onClose?: () => void;
}

export const JoystickCalibrationWizard: React.FC<Props> = ({ onSaved, onClose }) => {
  const { mapping, setMapping } = useJoystickMapping();
  const [step, setStep]         = useState<StepKey>('idle');
  const [draft, setDraft]       = useState<WizardDraft>(emptyDraft());
  const [gamepadConnected, setGamepadConnected] = useState<boolean>(false);
  const [error, setError]       = useState<string | null>(null);
  const liveState               = useGamepadState();

  // CaptureTracker owns the per-step baseline + axis hold timers.
  // Re-instantiated on each step (and on Retry within a step) so the
  // debounce starts clean. Hat steps construct a tracker that ignores
  // stick axes 0/1 so an incidental nudge can't beat the hat.
  const trackerRef = useRef<CaptureTracker>(new CaptureTracker());

  /**
   * Build the right tracker for a step. Hat steps always exclude stick
   * axes 0/1. Once UP has captured an axis-style hat, DOWN/LEFT/RIGHT
   * further restrict the tracker to that single axis index so phantom
   * axes (e.g. ax5 flicker on Thrustmaster) can't interfere. If UP
   * captured a button-style hat, no axis lock is applied and the
   * remaining directions accept button presses on any index.
   */
  const makeTrackerForStep = useCallback((s: StepKey, currentDraft: WizardDraft): CaptureTracker => {
    if (!s.startsWith('awaiting-hat-')) {
      return new CaptureTracker();
    }
    if (s === 'awaiting-hat-up') {
      return new CaptureTracker({ ignoreAxisIndices: HAT_IGNORED_AXES });
    }
    // hat-down / hat-left / hat-right — UP has captured.
    // Axis-style → lock to that single axis; button-style → no axis lock
    // (button captures are unaffected by onlyAxisIndices).
    if (currentDraft.hatKind === 'axis' && currentDraft.hatUp?.kind === 'axis') {
      return new CaptureTracker({
        ignoreAxisIndices: HAT_IGNORED_AXES,
        onlyAxisIndices:   new Set([currentDraft.hatUp.index]),
      });
    }
    return new CaptureTracker({ ignoreAxisIndices: HAT_IGNORED_AXES });
  }, []);

  // Gamepad detection — fires when the OS reports a stick connecting / disconnecting.
  useEffect(() => {
    const update = (): void => {
      const pads = Array.from(navigator.getGamepads?.() ?? []);
      setGamepadConnected(pads.some(p => p !== null));
    };
    update();
    window.addEventListener('gamepadconnected',    update);
    window.addEventListener('gamepaddisconnected', update);
    // Some browsers don't fire those events until first user input — poll once a second as a fallback.
    const id = window.setInterval(update, 1000);
    return () => {
      window.removeEventListener('gamepadconnected',    update);
      window.removeEventListener('gamepaddisconnected', update);
      window.clearInterval(id);
    };
  }, []);

  // ── Capture loop ─────────────────────────────────────────────────
  const handleCapture = useCallback((capture: GamepadCapture): void => {
    setDraft(prev => {
      const next = { ...prev };
      switch (step) {
        case 'awaiting-activate':
          if (capture.kind !== 'button') {
            setError('ACTIVATE/SELECT must be a button — try a different input.');
            return prev;
          }
          next.activateIndex = capture.index;
          setStep('awaiting-hat-up');
          break;
        case 'awaiting-hat-up':
          // GamepadCapture uses 'button' (singular); HatMapping uses 'buttons' (plural)
          // because it stores all four directions in one record. Map at the boundary.
          next.hatKind = capture.kind === 'button' ? 'buttons' : 'axis';
          next.hatUp   = capture;
          setStep('awaiting-hat-down');
          break;
        case 'awaiting-hat-down':
          if (!matchesHatKind(capture, prev.hatKind)) {
            setError(`HAT DOWN must be a ${prev.hatKind} (matching UP) — try again.`);
            return prev;
          }
          next.hatDown = capture;
          setStep('awaiting-hat-left');
          break;
        case 'awaiting-hat-left':
          if (!matchesHatKind(capture, prev.hatKind)) {
            setError(`HAT LEFT must be a ${prev.hatKind} (matching UP) — try again.`);
            return prev;
          }
          next.hatLeft = capture;
          setStep('awaiting-hat-right');
          break;
        case 'awaiting-hat-right':
          if (!matchesHatKind(capture, prev.hatKind)) {
            setError(`HAT RIGHT must be a ${prev.hatKind} (matching UP) — try again.`);
            return prev;
          }
          next.hatRight = capture;
          setStep('review');
          break;
        default:
          return prev;
      }
      setError(null);
      return next;
    });
  }, [step]);

  // Re-instantiate the tracker when the step changes, so hat steps get
  // an axis-filtered tracker (and hat-down/left/right additionally
  // lock to the axis UP captured).
  useEffect(() => {
    trackerRef.current = makeTrackerForStep(step, draft);
  // `draft` deliberately omitted from deps — we only want a fresh
  // tracker on step changes, not on every draft mutation (which would
  // wipe the baseline mid-capture).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, makeTrackerForStep]);

  // Poll the gamepad at ~60 Hz while in an awaiting-* step. The
  // CaptureTracker holds the baseline + debounce state across ticks.
  useEffect(() => {
    if (!step.startsWith('awaiting-')) {
      return;
    }
    let raf = 0;
    const tick = (): void => {
      const fresh = readActiveGamepad();
      if (fresh) {
        const capture = trackerRef.current.poll(fresh, performance.now());
        if (!draft.controllerId && trackerRef.current.getBaselineId()) {
          setDraft(p => ({ ...p, controllerId: trackerRef.current.getBaselineId() }));
        }
        if (capture) handleCapture(capture);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [step, handleCapture, draft.controllerId]);

  // ── Actions ───────────────────────────────────────────────────────
  const handleStart = (): void => {
    setDraft(emptyDraft());
    setError(null);
    setStep('awaiting-activate');
  };
  const handleRestart = (): void => {
    const fresh = emptyDraft();
    setDraft(fresh);
    setError(null);
    trackerRef.current = makeTrackerForStep('awaiting-activate', fresh);
    setStep('awaiting-activate');
  };

  /**
   * Per-step retry: clears the value the wizard mistakenly captured for the
   * step the user is ABOUT to do (or just did), re-arms the tracker, and
   * stays on the same step. Use when "the hat captured axis 0 instead of
   * axis 9" — you don't lose ACTIVATE already captured.
   */
  const handleStepRetry = (): void => {
    setError(null);
    setDraft(prev => {
      const next = { ...prev };
      switch (step) {
        case 'awaiting-hat-up':    next.activateIndex = null; setStep('awaiting-activate'); break;
        case 'awaiting-hat-down':  next.hatUp         = null; next.hatKind = null;
                                   setStep('awaiting-hat-up'); break;
        case 'awaiting-hat-left':  next.hatDown       = null; setStep('awaiting-hat-down'); break;
        case 'awaiting-hat-right': next.hatLeft       = null; setStep('awaiting-hat-left'); break;
      }
      return next;
    });
  };
  const handleSave = (): void => {
    if (
      draft.controllerId === null ||
      draft.activateIndex === null ||
      draft.hatKind === null ||
      !draft.hatUp || !draft.hatDown || !draft.hatLeft || !draft.hatRight
    ) {
      setError('Mapping incomplete — finish all steps before saving.');
      return;
    }
    const hat: HatMapping = draft.hatKind === 'buttons'
      ? {
          kind:  'buttons',
          up:    (draft.hatUp    as { kind: 'button'; index: number }).index,
          down:  (draft.hatDown  as { kind: 'button'; index: number }).index,
          left:  (draft.hatLeft  as { kind: 'button'; index: number }).index,
          right: (draft.hatRight as { kind: 'button'; index: number }).index,
        }
      : {
          kind:  'axis',
          up:    extractAxis(draft.hatUp),
          down:  extractAxis(draft.hatDown),
          left:  extractAxis(draft.hatLeft),
          right: extractAxis(draft.hatRight),
        };
    const next: JoystickMapping = {
      controllerId:  draft.controllerId,
      capturedAt:    new Date().toISOString(),
      activateIndex: draft.activateIndex,
      // `focusIndex` retained in the type for back-compat with older
      // mappings; new captures alias it to activateIndex so the runtime
      // behaves identically whether a saved mapping has both fields or
      // only the activate one.
      focusIndex:    draft.activateIndex,
      hat,
    };
    setMapping(next);
    setStep('saved');
    onSaved?.(next);
    // Dump a paste-ready snippet to the console so the developer can
    // commit the mapping to `src/app/config/joystickMapping.ts` without
    // hunting for the values. The wizard's session override keeps the
    // current page alive; this snippet survives reloads.
    // eslint-disable-next-line no-console
    console.info('[joystick] new mapping — paste into src/app/config/joystickMapping.ts:\n\n' +
      `export const JOYSTICK_MAPPING: JoystickMapping | null = ${JSON.stringify(next, null, 2)};\n`);
  };

  // ── Render ────────────────────────────────────────────────────────
  return (
    <div className="border border-fds-border rounded-xl bg-fds-surface-card p-6 space-y-4 max-w-xl">
      <div className="flex items-start justify-between">
        <div className="flex items-start gap-3">
          <Gamepad2 className="w-5 h-5 text-fds-accent mt-0.5" />
          <div>
            <h3 className="text-sm font-bold text-fds-text uppercase tracking-wider">Joystick calibration</h3>
            <p className="text-xs text-fds-text-muted mt-0.5">
              Captures your controller's button + hat indices so the joystick modality can
              drive the keypad UI. Re-run any time you swap hardware.
            </p>
          </div>
        </div>
        {onClose && (
          <button
            type="button" onClick={onClose}
            aria-label="close-wizard"
            className="p-1 rounded text-fds-text-muted hover:text-fds-text hover:bg-fds-surface-raised transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Connection status */}
      <div className={`text-xs font-mono px-3 py-1.5 rounded border ${
        gamepadConnected
          ? 'bg-fds-success-tint text-fds-success border-fds-success-tint-border'
          : 'bg-fds-error-tint text-fds-error border-fds-error-tint-border'
      }`}>
        {gamepadConnected
          ? '✓ Controller detected — press any button to confirm'
          : '✗ No controller detected — plug in / move the stick to wake it'}
      </div>

      {/* Live state inspector — shown during idle + awaiting-* steps so
       *  the user can see exactly which buttons / axes change when they
       *  press an input. Diagnostic for "the wizard isn't capturing but
       *  my OS gamepad properties IS showing input" cases. */}
      {(step === 'idle' || step.startsWith('awaiting-')) && liveState && (
        <GamepadStateInspector snapshot={liveState} />
      )}

      {/* Steps */}
      {step === 'idle' && (
        <div className="space-y-3">
          {mapping && (
            <div className="bg-fds-surface border border-fds-border-subtle rounded-lg p-3 text-xs font-mono space-y-1">
              <div className="text-fds-text-muted uppercase tracking-wider text-[10px] font-bold mb-1">Current mapping</div>
              <div>controller: <span className="text-fds-text">{mapping.controllerId}</span></div>
              <div>activate/select:  <span className="text-fds-text">button {mapping.activateIndex}</span></div>
              <div>hat:              <span className="text-fds-text">{summariseHat(mapping.hat)}</span></div>
              <div>captured:   <span className="text-fds-text-muted">{mapping.capturedAt}</span></div>
            </div>
          )}
          <button
            type="button"
            onClick={handleStart}
            disabled={!gamepadConnected}
            className={`${ACTION_BTN} disabled:opacity-40 disabled:cursor-not-allowed`}
          >
            {mapping ? 'Re-calibrate' : 'Start calibration'}
          </button>
        </div>
      )}

      {step.startsWith('awaiting-') && (
        <CaptureStep
          info={STEP_INFO[step]!}
          stepIndex={awaitingStepIndex(step)}
          totalSteps={5}
          error={error}
          onRestart={handleRestart}
          onStepRetry={step !== 'awaiting-activate' ? handleStepRetry : undefined}
        />
      )}

      {step === 'review' && (
        <ReviewStep
          draft={draft}
          onSave={handleSave}
          onRestart={handleRestart}
          error={error}
        />
      )}

      {step === 'saved' && mapping && (
        <SavedStep mapping={mapping} onRestart={() => setStep('idle')} />
      )}
    </div>
  );
};

// ── Sub-components ──────────────────────────────────────────────────────────

const CaptureStep: React.FC<{
  info:        StepInfo;
  stepIndex:   number;
  totalSteps:  number;
  error:       string | null;
  onRestart:   () => void;
  /** Undo the prior step's capture and stay near this one — for "the wizard caught the wrong input." */
  onStepRetry?: () => void;
}> = ({ info, stepIndex, totalSteps, error, onRestart, onStepRetry }) => (
  <div className="space-y-3">
    <div className="text-[10px] text-fds-text-muted font-mono">Step {stepIndex} / {totalSteps}</div>
    <div className="text-base font-bold text-fds-text">{info.prompt}</div>
    <div className="text-xs text-fds-text-secondary">{info.hint}</div>
    {error && (
      <div className="flex items-start gap-2 bg-fds-error-tint border border-fds-error-tint-border rounded p-2 text-xs text-fds-error">
        <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
        <span>{error}</span>
      </div>
    )}
    <div className="flex items-center gap-2">
      {onStepRetry && (
        <button type="button" onClick={onStepRetry} className={ACTION_BTN}>
          <RotateCcw className="w-3 h-3" /> Wrong input — re-do previous
        </button>
      )}
      <button type="button" onClick={onRestart} className={ACTION_BTN}>
        <RotateCcw className="w-3 h-3" /> Restart wizard
      </button>
    </div>
  </div>
);

const ReviewStep: React.FC<{
  draft:     WizardDraft;
  onSave:    () => void;
  onRestart: () => void;
  error:     string | null;
}> = ({ draft, onSave, onRestart, error }) => (
  <div className="space-y-3">
    <div className="text-base font-bold text-fds-text">Review</div>
    <div className="bg-fds-surface border border-fds-border-subtle rounded-lg p-3 text-xs font-mono space-y-1">
      <div>controller: <span className="text-fds-text">{draft.controllerId}</span></div>
      <div>activate/select: <span className="text-fds-text">button {draft.activateIndex}</span></div>
      <div>hat kind:        <span className="text-fds-text">{draft.hatKind}</span></div>
      <div>hat up:     <span className="text-fds-text">{summariseCapture(draft.hatUp)}</span></div>
      <div>hat down:   <span className="text-fds-text">{summariseCapture(draft.hatDown)}</span></div>
      <div>hat left:   <span className="text-fds-text">{summariseCapture(draft.hatLeft)}</span></div>
      <div>hat right:  <span className="text-fds-text">{summariseCapture(draft.hatRight)}</span></div>
    </div>
    {error && (
      <div className="flex items-start gap-2 bg-fds-error-tint border border-fds-error-tint-border rounded p-2 text-xs text-fds-error">
        <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
        <span>{error}</span>
      </div>
    )}
    <div className="flex items-center gap-2">
      <button type="button" onClick={onSave} className={`${ACTION_BTN} text-fds-success`}>
        <Save className="w-3 h-3" /> Save mapping
      </button>
      <button type="button" onClick={onRestart} className={ACTION_BTN}>
        <RotateCcw className="w-3 h-3" /> Restart
      </button>
    </div>
  </div>
);

const SavedStep: React.FC<{
  mapping:   JoystickMapping;
  onRestart: () => void;
}> = ({ mapping, onRestart }) => {
  const [copied, setCopied] = useState(false);
  const snippet =
    `export const JOYSTICK_MAPPING: JoystickMapping | null = ${JSON.stringify(mapping, null, 2)};`;
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(snippet);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked — the textarea below is the fallback */
    }
  };
  return (
    <div className="bg-fds-success-tint border border-fds-success-tint-border rounded-lg p-3 text-xs space-y-3">
      <div>
        <div className="flex items-center gap-2 text-fds-success font-bold uppercase tracking-wider mb-1">
          <Check className="w-4 h-4" /> Applied for this session
        </div>
        <p className="text-fds-text-secondary">
          The joystick modality now uses this mapping <strong>for the current page load only</strong>.
          To make it survive reloads, paste the snippet below into
          {' '}<code className="font-mono">src/app/config/joystickMapping.ts</code>.
        </p>
      </div>
      <textarea
        className="w-full h-40 bg-fds-surface border border-fds-border-subtle rounded p-2 text-[10px] font-mono text-fds-text"
        readOnly
        value={snippet}
        onFocus={e => e.currentTarget.select()}
        aria-label="captured joystick mapping snippet"
        title="Captured joystick mapping — copy into src/app/config/joystickMapping.ts"
      />
      <div className="flex items-center gap-2">
        <button type="button" onClick={copy} className={ACTION_BTN}>
          {copied ? 'Copied!' : 'Copy snippet'}
        </button>
        <button type="button" onClick={onRestart} className={ACTION_BTN}>
          <RotateCcw className="w-3 h-3" /> Re-calibrate
        </button>
      </div>
    </div>
  );
};

// ── Live state inspector ────────────────────────────────────────────────────

const GamepadStateInspector: React.FC<{ snapshot: GamepadSnapshot }> = ({ snapshot }) => {
  // Highlight any axis whose value moved more than the capture delta — that's
  // the input the wizard *would* consider a candidate. Helps the user spot
  // "the wizard is picking the wrong axis" before it commits.
  return (
    <details className="bg-fds-surface border border-fds-border-subtle rounded-lg text-[10px] font-mono" open>
      <summary className="px-3 py-1.5 cursor-pointer text-fds-text-muted uppercase tracking-wider font-bold">
        Live gamepad state — press inputs to verify they're seen
      </summary>
      <div className="px-3 pb-3 space-y-2">
        <div>
          <div className="text-fds-text-muted text-[9px] mb-1">BUTTONS</div>
          <div className="flex flex-wrap gap-1">
            {snapshot.buttons.map((pressed, i) => (
              <span
                key={i}
                className={`inline-block min-w-[28px] text-center px-1 py-0.5 rounded ${
                  pressed
                    ? 'bg-fds-success-tint text-fds-success font-bold'
                    : 'bg-fds-surface-raised text-fds-text-muted'
                }`}
                title={pressed ? `Button ${i} pressed` : `Button ${i}`}
              >
                {i}
              </span>
            ))}
          </div>
        </div>
        <div>
          <div className="text-fds-text-muted text-[9px] mb-1">AXES (highlighted = moved &gt; {AXIS_DELTA_FROM_BASELINE.toFixed(1)} from neutral)</div>
          <div className="flex flex-wrap gap-2">
            {snapshot.axes.map((value, i) => {
              const moved = Math.abs(value) > AXIS_DELTA_FROM_BASELINE;
              return (
                <span
                  key={i}
                  className={`inline-block px-1.5 py-0.5 rounded ${
                    moved
                      ? 'bg-fds-success-tint text-fds-success font-bold'
                      : 'bg-fds-surface-raised text-fds-text-muted'
                  }`}
                  title={`Axis ${i} = ${value.toFixed(3)}`}
                >
                  ax{i}={value.toFixed(2)}
                </span>
              );
            })}
          </div>
        </div>
        <div className="text-[9px] text-fds-text-muted leading-snug">
          Press / move an input. If nothing here changes, your browser isn't seeing it (try a different browser or
          re-plug the controller). If a button or axis lights up but capture still fails, copy the index and tell the engineer.
        </div>
      </div>
    </details>
  );
};

// ── Helpers ─────────────────────────────────────────────────────────────────

const ACTION_BTN =
  'flex items-center gap-2 px-3 py-1.5 rounded-md border border-fds-border-subtle text-xs font-bold uppercase tracking-wider text-fds-text-secondary hover:bg-fds-surface-raised hover:text-fds-text transition-colors';

/** Bridge from the capture-side kind ('button' | 'axis') to the storage-side kind ('buttons' | 'axis'). */
function matchesHatKind(capture: GamepadCapture, kind: WizardDraft['hatKind']): boolean {
  if (kind === null) return true;
  if (kind === 'buttons') return capture.kind === 'button';
  return capture.kind === 'axis';
}

function awaitingStepIndex(step: StepKey): number {
  switch (step) {
    case 'awaiting-activate':  return 1;
    case 'awaiting-hat-up':    return 2;
    case 'awaiting-hat-down':  return 3;
    case 'awaiting-hat-left':  return 4;
    case 'awaiting-hat-right': return 5;
    default:                   return 0;
  }
}

function summariseHat(hat: HatMapping): string {
  if (hat.kind === 'buttons') {
    return `buttons up=${hat.up} down=${hat.down} left=${hat.left} right=${hat.right}`;
  }
  return `axis (up: ax${hat.up.axisIndex}=${hat.up.value.toFixed(2)}, down: ax${hat.down.axisIndex}=${hat.down.value.toFixed(2)}, ` +
         `left: ax${hat.left.axisIndex}=${hat.left.value.toFixed(2)}, right: ax${hat.right.axisIndex}=${hat.right.value.toFixed(2)})`;
}

function summariseCapture(capture: GamepadCapture | null): string {
  if (!capture) return '—';
  if (capture.kind === 'button') return `button ${capture.index}`;
  return `axis ${capture.index} = ${capture.value.toFixed(2)}`;
}

function extractAxis(capture: GamepadCapture | null): { axisIndex: number; value: number } {
  if (!capture || capture.kind !== 'axis') {
    // Defensive — the caller validates hatKind first, this branch only runs if the type system was bypassed.
    return { axisIndex: -1, value: 0 };
  }
  return { axisIndex: capture.index, value: capture.value };
}
