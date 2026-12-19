/**
 * parseATCCommand — pure parser used by the HandsFree modality.
 * Verifies the (param, value) extraction across the ATC phraseology
 * the original spec called out as supported.
 */

import { describe, expect, it } from 'vitest';
import { parseATCCommand, DEFAULT_HANDSFREE_TIMEOUT_MS } from './useHandsFreeSpeech';

describe('parseATCCommand', () => {
  it('returns null for empty / unparseable input', () => {
    expect(parseATCCommand('')).toBeNull();
    expect(parseATCCommand('hello world')).toBeNull();
  });

  it('parses altitude commands', () => {
    expect(parseATCCommand('set altitude to ten thousand')).toMatchObject({ param: 'ALT', value: 10000 });
    expect(parseATCCommand('climb to five thousand')).toMatchObject({ param: 'ALT', value: 5000 });
  });

  it('treats ALT values as positive even when the verb is "descend"', () => {
    const cmd = parseATCCommand('descend to flight level zero two zero');
    expect(cmd?.param).toBe('ALT');
    expect(cmd?.value).toBe(2000);
  });

  it('parses speed commands', () => {
    expect(parseATCCommand('speed two five zero')).toMatchObject({ param: 'IAS', value: 250 });
    expect(parseATCCommand('increase speed to 300')).toMatchObject({ param: 'IAS', value: 300 });
  });

  it('parses heading commands', () => {
    expect(parseATCCommand('heading three six zero')).toMatchObject({ param: 'HDG', value: 360 });
    expect(parseATCCommand('turn left heading 270')).toMatchObject({ param: 'HDG', value: 270 });
  });

  it('parses vertical-speed commands and forces sign for descend', () => {
    expect(parseATCCommand('vertical speed minus 500')).toMatchObject({ param: 'VS', value: -500 });
    const descend = parseATCCommand('vertical speed descend 500');
    expect(descend?.param).toBe('VS');
    expect(descend?.value).toBeLessThan(0);
  });

  it('preserves the raw transcript', () => {
    const cmd = parseATCCommand('  set altitude to ten thousand  ');
    expect(cmd?.raw).toBe('set altitude to ten thousand');
  });
});

describe('DEFAULT_HANDSFREE_TIMEOUT_MS', () => {
  it('is 10000ms (ADR 0038 §5: dead-default harmonized to the Sprint-00 call-site value)', () => {
    expect(DEFAULT_HANDSFREE_TIMEOUT_MS).toBe(10_000);
  });
});
