/**
 * Pure-function tests for the ExecutionLogPanel's exports. The rendered
 * component is exercised indirectly via the modality smoke tests + the
 * PFDHost smoke test (when a log source is registered); here we just
 * pin the JSON / CSV serialisers so future panel refactors don't break
 * the download format researchers will consume.
 */

import { describe, expect, it } from 'vitest';

import { logToJson, logToCsv } from './ExecutionLogPanel';
import type { LogEntry } from './log';

describe('logToJson', () => {
  it('returns pretty-printed JSON of the whole log buffer', () => {
    const log: LogEntry[] = [
      { t: 0.1, kind: 'execution_start', executionId: 'exec-1', patternId: 'touch.keypad' },
      { t: 0.2, kind: 'atom_received', atom: { modality: 'touch', role: 'target_select', mechanism: 'tap', value: 'ALT' } },
    ];

    const out = logToJson(log);
    const parsed = JSON.parse(out);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toMatchObject({ kind: 'execution_start', executionId: 'exec-1' });
    // Indented (2-space) — newlines present.
    expect(out).toContain('\n');
  });
});

describe('logToCsv', () => {
  it('emits a header row and one row per entry', () => {
    const log: LogEntry[] = [
      { t: 0.123, kind: 'execution_start', executionId: 'exec-1', patternId: 'touch.keypad' },
      { t: 0.456, kind: 'atom_match', path: 'composition/children[0]' },
    ];

    const lines = logToCsv(log).split('\n');
    expect(lines[0]).toBe('t,kind,fields');
    expect(lines).toHaveLength(3);
    expect(lines[1]).toMatch(/^0\.123,execution_start,/);
    expect(lines[2]).toMatch(/^0\.456,atom_match,/);
  });

  it('escapes internal quotes in the JSON fields column per RFC 4180', () => {
    const log: LogEntry[] = [
      { t: 0, kind: 'execution_abort', executionId: 'e', reason: 'bad "string"', durationMs: 0 },
    ];
    const csv = logToCsv(log);
    // The fields column should be wrapped in double-quotes and inner
    // quotes doubled: `"...""bad \"\"string\"\"...""`
    expect(csv).toMatch(/""bad \\""string\\""/);
  });

  it('handles an empty log', () => {
    expect(logToCsv([])).toBe('t,kind,fields');
  });
});
