/**
 * useSpeechInput
 *
 * Wraps the Web Speech API for one-shot push-to-talk number entry.
 * Pure browser API — no backend dependency.
 */

import { useState, useRef, useCallback, useEffect } from 'react';

export type SpeechState = 'idle' | 'listening' | 'processing' | 'result' | 'error';

export interface SpeechResult {
  raw: string;
  parsed: number | null;
  confidence: number;
}

interface UseSpeechInputOptions {
  onResult?: (result: SpeechResult) => void;
  onError?:  (msg: string) => void;
  lang?:     string;
}

const ONES: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7,
  eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13,
  fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18,
  nineteen: 19,
  niner: 9,
};

const TENS: Record<string, number> = {
  twenty: 20, thirty: 30, forty: 40, fifty: 50,
  sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};

export function parseSpokenNumber(raw: string): number | null {
  if (!raw || !raw.trim()) return null;

  let text = raw.toLowerCase().trim();

  // Browser speech recognisers commonly emit thousands separators
  // ("climb 12,000", "speed 1,200"). Strip the commas BEFORE any other
  // parsing so the direct-numeric path catches the value cleanly —
  // without this, the token-split (`/[\s,\-]+/`) breaks "12,000" into
  // ["12", "000"] and the final result becomes 12 + 0 = 12.
  text = text.replace(/(\d),(\d)/g, '$1$2');

  // Same recognisers also coerce three- and four-digit numbers into
  // time-of-day format ("250" → "2:50", "1230" → "12:30") when the
  // utterance is short. Normalise back to plain digits BEFORE token-split,
  // otherwise parseInt("2:50") = 2 and the whole value collapses.
  text = text.replace(/(\d{1,2}):(\d{2})\b/g, '$1$2');

  const isNegative = /\b(minus|negative|descend|descending|down)\b/.test(text);

  text = text
    .replace(/\b(minus|negative|descend|descending|down|climb|climbing|up|set|to|at|is|the|and|a)\b/g, ' ')
    .trim();

  let flightLevel = false;
  if (/\bflight\s*level\b/.test(text)) {
    flightLevel = true;
    text = text.replace(/\bflight\s*level\b/, '').trim();
  }

  const directNum = parseFloat(text.replace(/[^0-9.\-]/g, ''));
  if (!isNaN(directNum) && text.replace(/[^0-9.\- ]/g, '').trim() === text.trim()) {
    let val = Math.abs(directNum);
    if (flightLevel) val *= 100;
    return isNegative ? -val : val;
  }

  const tokens = text.split(/[\s,\-]+/).filter(Boolean);

  const allSingleDigits = tokens.every(t => t in ONES && ONES[t] <= 9);
  if (allSingleDigits && tokens.length >= 2) {
    const val = parseInt(tokens.map(t => ONES[t]).join(''), 10);
    if (!isNaN(val)) {
      const result = flightLevel ? val * 100 : val;
      return isNegative ? -result : result;
    }
  }

  let total = 0;
  let current = 0;

  for (const token of tokens) {
    if (token in ONES) {
      current += ONES[token];
    } else if (token in TENS) {
      current += TENS[token];
    } else if (token === 'hundred') {
      current = current === 0 ? 100 : current * 100;
    } else if (token === 'thousand') {
      current = current === 0 ? 1000 : current * 1000;
      total += current;
      current = 0;
    } else {
      const n = parseInt(token, 10);
      if (!isNaN(n)) current += n;
    }
  }
  total += current;

  if (total === 0) return null;

  const result = flightLevel ? total * 100 : total;
  return isNegative ? -result : result;
}

const SpeechRecognitionAPI =
  (typeof window !== 'undefined' &&
    ((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition)) || null;

export function useSpeechInput(options: UseSpeechInputOptions = {}) {
  const { onResult, onError, lang = 'en-US' } = options;

  const [speechState, setSpeechState] = useState<SpeechState>('idle');
  const [transcript, setTranscript]   = useState('');
  const [parsedValue, setParsedValue] = useState<number | null>(null);
  const [errorMsg, setErrorMsg]       = useState('');

  const recognitionRef = useRef<any>(null);
  const isSupported    = SpeechRecognitionAPI !== null;

  useEffect(() => {
    return () => {
      recognitionRef.current?.abort();
    };
  }, []);

  const startListening = useCallback(() => {
    if (!isSupported) {
      setErrorMsg('Speech recognition is not supported in this browser. Use Chrome or Edge.');
      setSpeechState('error');
      onError?.('not_supported');
      return;
    }
    if (speechState === 'listening') return;

    // Tear down any previous recognizer before replacing it so an orphaned
    // instance can't fire a late onend/onresult and set state on a recognizer
    // the hook no longer tracks (mirrors useHandsFreeSpeech).
    const previous = recognitionRef.current;
    if (previous) {
      previous.onstart = null;
      previous.onresult = null;
      previous.onerror = null;
      previous.onend = null;
      try { previous.abort(); } catch { /* noop */ }
    }

    const recognition = new SpeechRecognitionAPI();
    recognitionRef.current = recognition;

    recognition.lang          = lang;
    recognition.interimResults = false;
    recognition.maxAlternatives = 3;
    recognition.continuous    = false;

    recognition.onstart = () => {
      setSpeechState('listening');
      setTranscript('');
      setParsedValue(null);
      setErrorMsg('');
    };

    recognition.onresult = (event: any) => {
      setSpeechState('processing');

      const result = event.results[0];
      let bestTranscript  = result[0].transcript;
      let bestConfidence  = result[0].confidence;

      for (let i = 1; i < result.length; i++) {
        if (result[i].confidence > bestConfidence) {
          bestTranscript = result[i].transcript;
          bestConfidence = result[i].confidence;
        }
      }

      const parsed = parseSpokenNumber(bestTranscript);
      setTranscript(bestTranscript);
      setParsedValue(parsed);
      setSpeechState(parsed !== null ? 'result' : 'error');

      if (parsed === null) {
        setErrorMsg(`Couldn't parse "${bestTranscript}". Try again.`);
        onError?.('parse_failed');
      } else {
        onResult?.({ raw: bestTranscript, parsed, confidence: bestConfidence });
      }
    };

    recognition.onerror = (event: any) => {
      const msg =
        event.error === 'no-speech'   ? 'No speech detected. Try again.' :
        event.error === 'not-allowed' ? 'Microphone access denied.' :
        event.error === 'network'     ? 'Network error. Check connection.' :
        event.error === 'aborted'     ? '' :
        `Speech error: ${event.error}`;

      if (msg) {
        setErrorMsg(msg);
        setSpeechState('error');
        onError?.(event.error);
      } else {
        setSpeechState('idle');
      }
    };

    recognition.onend = () => {
      setSpeechState(prev => prev === 'listening' ? 'error' : prev);
      if ((speechState as string) === 'listening') {
        setErrorMsg('No speech detected. Try again.');
      }
    };

    recognition.start();
  }, [isSupported, lang, onResult, onError, speechState]);

  const stopListening = useCallback(() => {
    recognitionRef.current?.stop();
  }, []);

  const reset = useCallback(() => {
    recognitionRef.current?.abort();
    setSpeechState('idle');
    setTranscript('');
    setParsedValue(null);
    setErrorMsg('');
  }, []);

  return {
    isSupported,
    speechState,
    transcript,
    parsedValue,
    errorMsg,
    startListening,
    stopListening,
    reset,
  };
}
