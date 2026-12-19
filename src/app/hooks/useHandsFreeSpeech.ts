/**
 * useHandsFreeSpeech
 *
 * Wake-word → command → confirm voice pipeline for the hands-free modality.
 * Pure browser API — no backend dependency.
 *
 *   STANDBY  — listening for wake word (mic restarts on silence)
 *   ACTIVE   — wake word detected, listening for ATC command
 *   PREVIEW  — command parsed, waiting for spoken "CONFIRM" / "CANCEL"
 *   EXECUTE  — value applied, brief flash, returns to STANDBY
 *   ERROR    — parse/recognition error, auto-returns to STANDBY after delay
 */

import { useState, useRef, useCallback, useEffect } from 'react';
import { parseSpokenNumber } from './useSpeechInput';

export type HandsFreePhase = 'off' | 'standby' | 'active' | 'preview' | 'execute' | 'error';

export type FlightParam = 'IAS' | 'ALT' | 'HDG' | 'VS';

export interface ParsedCommand {
  param: FlightParam;
  value: number;
  raw: string;
}

export interface DebugLogEntry {
  t: number;
  phase: HandsFreePhase;
  text: string;
  event: 'result' | 'error' | 'end' | 'start' | 'wake' | 'command' | 'confirm' | 'cancel' | 'timeout';
}

export type RecognizerEventKind =
  | 'start' | 'speechstart' | 'speechend' | 'soundstart' | 'soundend'
  | 'result' | 'wake' | 'command' | 'confirm' | 'cancel' | 'error' | 'timeout' | 'end';

export interface RecognizerEvent {
  event: RecognizerEventKind;
  phase: HandsFreePhase;
  detail?: { transcript?: string; confidence?: number; error?: string };
}

export interface UseHandsFreeSpeechOptions {
  wakeWord?: string;
  timeoutMs?: number;
  lang?: string;
  onWake?: () => void;
  onCommand?: (cmd: ParsedCommand) => void;
  onConfirm?: (cmd: ParsedCommand) => void;
  onCancel?: () => void;
  onError?: (msg: string) => void;
  onRecognizerEvent?: (ev: RecognizerEvent) => void;
}

const SpeechRecognitionAPI =
  (typeof window !== 'undefined' &&
    ((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition)) || null;

// Order matters: more-specific patterns first. "vertical speed" must match
// VS before "speed" can match IAS.
const PARAM_PATTERNS: { pattern: RegExp; param: FlightParam }[] = [
  { pattern: /\b(vertical\s*speed|vert\s*spd|vsi|rate\s*of\s*(climb|descent))\b/i, param: 'VS' },

  { pattern: /\b(altitude|alt)\b/i,                          param: 'ALT' },
  { pattern: /\b(climb|ascend|ascending)\b/i,                param: 'ALT' },
  { pattern: /\b(descend|descending|descent)\b/i,            param: 'ALT' },
  { pattern: /\bflight\s*level\b/i,                          param: 'ALT' },

  { pattern: /\b(heading|hdg)\b/i,                           param: 'HDG' },
  { pattern: /\bturn\s+(left|right)\b/i,                     param: 'HDG' },

  { pattern: /\b(airspeed|ias|knots|mach|speed)\b/i,         param: 'IAS' },
  { pattern: /\b(accelerate|decelerate|slow\s*down)\b/i,     param: 'IAS' },
  { pattern: /\b(increase\s+speed|decrease\s+speed)\b/i,     param: 'IAS' },
];

// Stripped from the utterance before passing the residue to parseSpokenNumber.
// Negative-intent words like "descend" / "minus" are NOT here — parseSpokenNumber
// uses them to detect sign.
const PARAM_KEYWORD_STRIP =
  /\b(altitude|alt|heading|hdg|airspeed|ias|knots|mach|speed|vertical\s*speed|vert\s*spd|vsi|rate\s*of\s*(climb|descent)|turn\s+(left|right)|increase|decrease|accelerate|decelerate|slow\s*down)\b/gi;

export function parseATCCommand(raw: string): ParsedCommand | null {
  if (!raw || !raw.trim()) return null;

  const text = raw.trim();

  let param: FlightParam | null = null;
  for (const { pattern, param: p } of PARAM_PATTERNS) {
    if (pattern.test(text)) { param = p; break; }
  }
  if (!param) return null;

  const value = parseSpokenNumber(text.replace(PARAM_KEYWORD_STRIP, ' '));
  if (value === null) return null;

  let finalValue = value;
  if (param === 'ALT' && finalValue < 0) finalValue = Math.abs(finalValue);
  if (param === 'VS' && /\b(descend|descending|down|minus|negative)\b/i.test(text) && finalValue > 0) {
    finalValue = -finalValue;
  }

  return { param, value: finalValue, raw: text };
}

function isConfirmUtterance(text: string): boolean {
  return /\b(confirm|affirm|affirmative|roger|execute|accept|yes)\b/i.test(text);
}

function isCancelUtterance(text: string): boolean {
  return /\b(cancel|reject|disregard|negative|abort|clear|reset|scratch\s*that|never\s*mind)\b/i.test(text);
}

const MAX_DEBUG_LOG = 12;

// Dead-default harmonization (ADR 0038 §5, 2026-07-03): the sole production
// call site (HandsFreeControls) has passed timeoutMs: 10000 since Sprint 00,
// so the old 5000 default was never live — the effective participant timeout
// was always 10 s (bench max utterance 5.20 s had ~4.8 s headroom). Raising
// the default to match is ZERO behaviour change; it only guards a future
// consumer from silently inheriting a tighter timeout than the studied
// instrument.
export const DEFAULT_HANDSFREE_TIMEOUT_MS = 10_000;

export function useHandsFreeSpeech(options: UseHandsFreeSpeechOptions = {}) {
  const {
    wakeWord = 'AIRCRAFT',
    timeoutMs = DEFAULT_HANDSFREE_TIMEOUT_MS,
    lang = 'en-US',
    onWake,
    onCommand,
    onConfirm,
    onCancel,
    onError,
    onRecognizerEvent,
  } = options;

  const [phase, setPhase]                 = useState<HandsFreePhase>('off');
  const [transcript, setTranscript]       = useState('');
  const [errorMsg, setErrorMsg]           = useState('');
  const [parsedCommand, setParsedCommand] = useState<ParsedCommand | null>(null);
  const [debugLog, setDebugLog]           = useState<DebugLogEntry[]>([]);
  // Mic-affordance (ADR 0038): mirrors the recognizer's own onstart/onend so
  // the UI can reflect actual mic-open state, not just the logical phase.
  const [micListening, setMicListening]   = useState(false);

  const recognitionRef    = useRef<any>(null);
  const phaseRef          = useRef<HandsFreePhase>('off');
  const timeoutRef        = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef        = useRef(true);
  const wakeWordRef       = useRef(wakeWord);
  const restartDelayRef   = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recoveryRef       = useRef<ReturnType<typeof setTimeout> | null>(null);
  const parsedCommandRef  = useRef<ParsedCommand | null>(null);

  const onWakeRef    = useRef(onWake);
  const onCommandRef = useRef(onCommand);
  const onConfirmRef = useRef(onConfirm);
  const onCancelRef  = useRef(onCancel);
  const onErrorRef   = useRef(onError);
  const onRecognizerEventRef = useRef(onRecognizerEvent);

  const isSupported = SpeechRecognitionAPI !== null;

  useEffect(() => { wakeWordRef.current = wakeWord; }, [wakeWord]);
  useEffect(() => { parsedCommandRef.current = parsedCommand; }, [parsedCommand]);
  useEffect(() => { onWakeRef.current = onWake; }, [onWake]);
  useEffect(() => { onCommandRef.current = onCommand; }, [onCommand]);
  useEffect(() => { onConfirmRef.current = onConfirm; }, [onConfirm]);
  useEffect(() => { onCancelRef.current = onCancel; }, [onCancel]);
  useEffect(() => { onErrorRef.current = onError; }, [onError]);
  useEffect(() => { onRecognizerEventRef.current = onRecognizerEvent; }, [onRecognizerEvent]);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const pushDebug = useCallback((event: DebugLogEntry['event'], text: string) => {
    const entry: DebugLogEntry = { t: Date.now(), phase: phaseRef.current, text, event };
    setDebugLog(prev => [...prev.slice(-(MAX_DEBUG_LOG - 1)), entry]);
  }, []);

  const emitRecognizer = useCallback((event: RecognizerEventKind, detail?: RecognizerEvent['detail']) => {
    onRecognizerEventRef.current?.({ event, phase: phaseRef.current, detail });
  }, []);

  const setPhaseSync = useCallback((p: HandsFreePhase) => {
    phaseRef.current = p;
    setPhase(p);
  }, []);

  const clearTimers = useCallback(() => {
    if (timeoutRef.current) { clearTimeout(timeoutRef.current); timeoutRef.current = null; }
    if (restartDelayRef.current) { clearTimeout(restartDelayRef.current); restartDelayRef.current = null; }
    if (recoveryRef.current) { clearTimeout(recoveryRef.current); recoveryRef.current = null; }
  }, []);

  const startRecognitionRef = useRef<() => void>(() => {});

  const scheduleRestart = useCallback(() => {
    if (restartDelayRef.current) clearTimeout(restartDelayRef.current);
    restartDelayRef.current = setTimeout(() => {
      if (mountedRef.current && phaseRef.current !== 'off') {
        startRecognitionRef.current();
      }
    }, 150);
  }, []);

  const startRecognition = useCallback(() => {
    if (!isSupported || !mountedRef.current) return;

    const old = recognitionRef.current;
    if (old) {
      old.onend = null;
      old.onerror = null;
      old.onresult = null;
      old.onstart = null;
      old.onspeechstart = null;
      old.onspeechend = null;
      old.onsoundstart = null;
      old.onsoundend = null;
      try { old.abort(); } catch { /* noop */ }
    }

    const recognition = new SpeechRecognitionAPI();
    recognitionRef.current = recognition;

    recognition.lang            = lang;
    recognition.interimResults  = false;
    recognition.maxAlternatives = 3;
    recognition.continuous      = false;

    recognition.onstart = () => {
      if (!mountedRef.current) return;
      setMicListening(true);
      pushDebug('start', `Mic open (${phaseRef.current})`);
      emitRecognizer('start');
    };

    recognition.onspeechstart = () => {
      if (!mountedRef.current) return;
      emitRecognizer('speechstart');
    };

    recognition.onspeechend = () => {
      if (!mountedRef.current) return;
      emitRecognizer('speechend');
    };

    recognition.onsoundstart = () => {
      if (!mountedRef.current) return;
      emitRecognizer('soundstart');
    };

    recognition.onsoundend = () => {
      if (!mountedRef.current) return;
      emitRecognizer('soundend');
    };

    recognition.onresult = (event: any) => {
      if (!mountedRef.current) return;

      const result = event.results[0];
      let bestTranscript = result[0].transcript;
      let bestConfidence = result[0].confidence;
      for (let i = 1; i < result.length; i++) {
        if (result[i].confidence > bestConfidence) {
          bestTranscript = result[i].transcript;
          bestConfidence = result[i].confidence;
        }
      }

      const currentPhase = phaseRef.current;
      pushDebug('result', `"${bestTranscript}" (conf: ${bestConfidence.toFixed(2)})`);
      emitRecognizer('result', { transcript: bestTranscript, confidence: bestConfidence });

      if (currentPhase === 'standby') {
        const ww    = wakeWordRef.current.toLowerCase().replace(/\s+/g, '');
        const heard = bestTranscript.toLowerCase().replace(/\s+/g, '');
        if (heard.includes(ww)) {
          pushDebug('wake', `Matched: "${ww}" in "${bestTranscript}"`);
          setPhaseSync('active');
          setTranscript('');
          setErrorMsg('');
          onWakeRef.current?.();
          emitRecognizer('wake', { transcript: bestTranscript });

          const cmd = parseATCCommand(bestTranscript);
          if (cmd) {
            pushDebug('command', `Same-utterance command: ${cmd.param} = ${cmd.value}`);
            setParsedCommand(cmd);
            setTranscript(bestTranscript);
            setPhaseSync('preview');
            onCommandRef.current?.(cmd);
            emitRecognizer('command', { transcript: bestTranscript });
            clearTimers();
            timeoutRef.current = setTimeout(() => {
              if (!mountedRef.current || phaseRef.current !== 'preview') return;
              pushDebug('timeout', 'Confirm timeout — returning to standby');
              setParsedCommand(null);
              setPhaseSync('standby');
              setTranscript('');
              onCancelRef.current?.();
              emitRecognizer('timeout');
            }, timeoutMs);
            return;
          }

          clearTimers();
          timeoutRef.current = setTimeout(() => {
            if (!mountedRef.current || phaseRef.current !== 'active') return;
            pushDebug('timeout', 'Command timeout — returning to standby');
            setPhaseSync('error');
            setErrorMsg('No command heard. Say the wake word again.');
            onErrorRef.current?.('command_timeout');
            emitRecognizer('timeout');
            recoveryRef.current = setTimeout(() => {
              if (mountedRef.current) {
                setPhaseSync('standby');
                setErrorMsg('');
              }
            }, 2000);
          }, timeoutMs);
          return;
        }
        pushDebug('result', `No wake match: heard="${bestTranscript}" vs wake="${wakeWordRef.current}"`);
        return;
      }

      if (currentPhase === 'active') {
        clearTimers();
        setTranscript(bestTranscript);

        const cmd = parseATCCommand(bestTranscript);
        if (cmd) {
          pushDebug('command', `Parsed: ${cmd.param} = ${cmd.value}`);
          setParsedCommand(cmd);
          setPhaseSync('preview');
          onCommandRef.current?.(cmd);
          emitRecognizer('command', { transcript: bestTranscript });

          timeoutRef.current = setTimeout(() => {
            if (!mountedRef.current || phaseRef.current !== 'preview') return;
            pushDebug('timeout', 'Confirm timeout — returning to standby');
            setParsedCommand(null);
            setPhaseSync('standby');
            setTranscript('');
            onCancelRef.current?.();
            emitRecognizer('timeout');
          }, timeoutMs);
        } else {
          pushDebug('error', `Could not parse: "${bestTranscript}"`);
          setPhaseSync('error');
          setErrorMsg(`Could not parse: "${bestTranscript}"`);
          onErrorRef.current?.('parse_failed');
          emitRecognizer('error', { error: 'parse_failed' });
          recoveryRef.current = setTimeout(() => {
            if (mountedRef.current) {
              setPhaseSync('standby');
              setErrorMsg('');
              setTranscript('');
            }
          }, 2000);
        }
        return;
      }

      if (currentPhase === 'preview') {
        clearTimers();

        if (isConfirmUtterance(bestTranscript)) {
          const cmd = parsedCommandRef.current;
          pushDebug('confirm', `Confirmed: ${cmd?.param} = ${cmd?.value}`);
          setPhaseSync('execute');
          if (cmd) onConfirmRef.current?.(cmd);
          emitRecognizer('confirm', { transcript: bestTranscript });

          recoveryRef.current = setTimeout(() => {
            if (mountedRef.current) {
              setParsedCommand(null);
              setTranscript('');
              setPhaseSync('standby');
            }
          }, 600);
          return;
        }

        if (isCancelUtterance(bestTranscript)) {
          pushDebug('cancel', `Cancelled: "${bestTranscript}"`);
          setParsedCommand(null);
          setTranscript('');
          setPhaseSync('standby');
          onCancelRef.current?.();
          emitRecognizer('cancel', { transcript: bestTranscript });
          return;
        }

        const newCmd = parseATCCommand(bestTranscript);
        if (newCmd) {
          pushDebug('command', `Replaced command: ${newCmd.param} = ${newCmd.value}`);
          setParsedCommand(newCmd);
          setTranscript(bestTranscript);
          onCommandRef.current?.(newCmd);
          emitRecognizer('command', { transcript: bestTranscript });
        }
        timeoutRef.current = setTimeout(() => {
          if (!mountedRef.current || phaseRef.current !== 'preview') return;
          pushDebug('timeout', 'Confirm timeout — returning to standby');
          setParsedCommand(null);
          setPhaseSync('standby');
          setTranscript('');
          onCancelRef.current?.();
          emitRecognizer('timeout');
        }, timeoutMs);
        return;
      }
    };

    recognition.onerror = (event: any) => {
      if (!mountedRef.current) return;

      if (event.error === 'not-allowed') {
        pushDebug('error', 'Microphone access denied');
        setErrorMsg('Microphone access denied. Check browser permissions.');
        setPhaseSync('error');
        onErrorRef.current?.('not_allowed');
        emitRecognizer('error', { error: event.error });
        return;
      }
      if (event.error === 'no-speech') {
        pushDebug('error', 'no-speech (will restart)');
        emitRecognizer('error', { error: event.error });
        return;
      }
      if (event.error === 'aborted') return;
      pushDebug('error', `Speech error: ${event.error}`);
      emitRecognizer('error', { error: event.error });
    };

    recognition.onend = () => {
      if (!mountedRef.current) return;

      setMicListening(false);
      const currentPhase = phaseRef.current;
      pushDebug('end', `Recognition ended (${currentPhase})`);
      emitRecognizer('end');

      if (currentPhase === 'off') return;
      if (currentPhase === 'error' || currentPhase === 'execute') return;

      scheduleRestart();
    };

    try {
      recognition.start();
    } catch (e) {
      pushDebug('error', `recognition.start() threw: ${e}`);
    }
  }, [isSupported, lang, timeoutMs, clearTimers, scheduleRestart, pushDebug, emitRecognizer, setPhaseSync]);

  useEffect(() => { startRecognitionRef.current = startRecognition; }, [startRecognition]);

  const start = useCallback(() => {
    if (!isSupported) {
      setErrorMsg('Speech recognition not supported. Use Chrome or Edge.');
      setPhaseSync('error');
      return;
    }
    setPhaseSync('standby');
    setTranscript('');
    setParsedCommand(null);
    setErrorMsg('');
    setDebugLog([]);
  }, [isSupported, setPhaseSync]);

  const stop = useCallback(() => {
    clearTimers();
    try { recognitionRef.current?.abort(); } catch { /* noop */ }
    setPhaseSync('off');
    setMicListening(false);
    setTranscript('');
    setParsedCommand(null);
    setErrorMsg('');
  }, [clearTimers, setPhaseSync]);

  const cancel = useCallback(() => {
    clearTimers();
    setParsedCommand(null);
    setTranscript('');
    setPhaseSync('standby');
    onCancelRef.current?.();
  }, [clearTimers, setPhaseSync]);

  useEffect(() => {
    if (phase === 'standby') {
      startRecognitionRef.current();
    }
  }, [phase]);

  useEffect(() => {
    return () => {
      clearTimers();
      try { recognitionRef.current?.abort(); } catch { /* noop */ }
    };
  }, [clearTimers]);

  return {
    isSupported,
    phase,
    transcript,
    parsedCommand,
    errorMsg,
    debugLog,
    micListening,
    start,
    stop,
    cancel,
  };
}
