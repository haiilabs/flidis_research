/**
 * parseSpokenNumber — pure function used by both the Speech and HandsFree
 * modalities. This is the most regression-prone surface in the speech
 * pipeline (parser changes are easy to break silently), so cover the
 * representative input shapes.
 */

import { describe, expect, it } from 'vitest';
import { parseSpokenNumber } from './useSpeechInput';

describe('parseSpokenNumber', () => {
  it('returns null for empty / whitespace input', () => {
    expect(parseSpokenNumber('')).toBeNull();
    expect(parseSpokenNumber('   ')).toBeNull();
  });

  it('parses plain digit strings', () => {
    expect(parseSpokenNumber('270')).toBe(270);
    expect(parseSpokenNumber('3500')).toBe(3500);
  });

  it('parses spoken aviation digit strings ("two seven zero" → 270)', () => {
    expect(parseSpokenNumber('two seven zero')).toBe(270);
    expect(parseSpokenNumber('one zero zero zero')).toBe(1000);
  });

  it('accepts the aviation phonetic "niner" for 9', () => {
    expect(parseSpokenNumber('niner zero')).toBe(90);
  });

  it('parses word-number combinations', () => {
    expect(parseSpokenNumber('ten thousand')).toBe(10000);
    expect(parseSpokenNumber('three thousand five hundred')).toBe(3500);
    expect(parseSpokenNumber('twenty five')).toBe(25);
  });

  it('parses flight level — multiplied by 100', () => {
    expect(parseSpokenNumber('flight level one eight zero')).toBe(18000);
    expect(parseSpokenNumber('flight level 350')).toBe(35000);
  });

  it('detects negative intent for VS-style commands', () => {
    expect(parseSpokenNumber('minus five hundred')).toBe(-500);
    expect(parseSpokenNumber('descend 500')).toBe(-500);
    expect(parseSpokenNumber('negative one thousand')).toBe(-1000);
  });

  it('strips intent words like "set", "to", "at"', () => {
    expect(parseSpokenNumber('set altitude to ten thousand')).toBe(10000);
  });

  it('returns null for unparseable junk', () => {
    expect(parseSpokenNumber('hello world')).toBeNull();
  });

  // Regression: browser speech recognisers commonly emit thousands
  // separators ("climb 12,000", "speed 1,200"). Before this fix the
  // token-split on commas turned "12,000" into ["12", "000"] and the
  // parser returned 12 instead of 12000.
  it('parses comma-formatted thousands ("12,000" → 12000)', () => {
    expect(parseSpokenNumber('climb 12,000')).toBe(12000);
    expect(parseSpokenNumber('12,000')).toBe(12000);
    expect(parseSpokenNumber('speed 1,200')).toBe(1200);
    expect(parseSpokenNumber('altitude 35,000')).toBe(35000);
  });

  it('parses comma-formatted numbers with multiple separators ("1,234,567")', () => {
    expect(parseSpokenNumber('1,234,567')).toBe(1234567);
  });

  // Regression: Chrome's speech recogniser sometimes transcribes plain
  // three-digit numbers as time-of-day ("250" → "2:50", "1230" → "12:30").
  // Before this fix the token loop hit `parseInt("2:50", 10) = 2` and
  // returned 2 instead of 250.
  it('normalises clock-style transcriptions ("2:50" → 250)', () => {
    expect(parseSpokenNumber('set speed to 2:50')).toBe(250);
    expect(parseSpokenNumber('2:50')).toBe(250);
    expect(parseSpokenNumber('climb to 12:30')).toBe(1230);
    expect(parseSpokenNumber('heading 2:70')).toBe(270);
  });
});
