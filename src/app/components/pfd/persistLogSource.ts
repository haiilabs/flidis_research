/**
 * Pure helper for diffing a LogPanelSource against the last-flushed
 * cursor and producing the list of entries that need writing to
 * `pattern_log_entries`. PFDHost wraps this in a useEffect; tests can
 * drive the same logic directly without rendering.
 *
 * See [docs/persistence.md](../../../../docs/platform/reference/persistence.md) §4 for the
 * pipeline contract.
 */

import type { LogEntry } from '../../spec/interpreter/log';
import type { LogPanelSource } from './PFDHost';

export interface FlushCursor {
  /** `<sessionId>|<executionId>` identifying the run we're flushing. */
  key:   string | null;
  /** Number of entries from this source's log already written through DB. */
  index: number;
  /** The source we last saw — used to detect modality switches. */
  source: LogPanelSource | null;
}

export interface FlushOutput {
  /** Entries to hand to DB.logPatternEntry, in order. */
  writes: Array<{
    sessionId:   string;
    executionId: string;
    patternId:   string;
    entry:       LogEntry;
  }>;
  /** Cursor state to persist back into the caller's ref. */
  cursor: FlushCursor;
}

export const EMPTY_FLUSH_CURSOR: FlushCursor = { key: null, index: 0, source: null };

/**
 * Compute the writes needed to bring `pattern_log_entries` up to date
 * with the current `source`. Handles three transitions:
 *
 *  1. **Same source, new entries** — slice from the last flushed index
 *     to the current log length; flush the delta.
 *  2. **New execution (executionId changed)** — reset cursor to 0 and
 *     flush the whole log of the new source.
 *  3. **Source replaced (modality switch, or null on unmount)** — flush
 *     the tail of the PREVIOUS source first using its own patternId,
 *     then track the new source. Without this, entries emitted just
 *     before unmount can be orphaned in the un-flushed interpreter
 *     closure.
 *
 * Also defensively resets when the log buffer SHRINKS (e.g. `clearLog`
 * was called) — otherwise the slice would silently miss entries once
 * the buffer regrew past the stale index.
 */
export function computeFlush(
  cursor:    FlushCursor,
  sessionId: string | null,
  source:    LogPanelSource | null,
): FlushOutput {
  const writes: FlushOutput['writes'] = [];
  let nextCursor: FlushCursor = cursor;

  // Transition 3: the previous source has genuinely been switched away —
  // a different execution (new executionId) or removed (null on unmount).
  // Key off executionId, NOT object identity: a modality rebuilds its
  // LogPanelSource wrapper on every atom (its registerLogSource effect deps
  // include log.length), so an identity check would treat each re-registration
  // of the SAME execution as a switch, reset the cursor, and re-flush the whole
  // log from 0 — the cause of the pattern_log_entries duplication. Same
  // executionId → fall through to the incremental cursor path below.
  const prev = cursor.source;
  const switchedAway = !source || (!!prev && prev.executionId !== source.executionId);
  if (prev && switchedAway && sessionId) {
    const tail = prev.log.slice(cursor.index);
    for (const entry of tail) {
      writes.push({
        sessionId,
        executionId: prev.executionId,
        patternId:   prev.patternId,
        entry,
      });
    }
    nextCursor = { key: null, index: 0, source };
  } else {
    nextCursor = { ...cursor, source };
  }

  if (!source || !sessionId) {
    return { writes, cursor: nextCursor };
  }

  const key = `${sessionId}|${source.executionId}`;
  let startIndex = nextCursor.index;

  // Transitions 1 + 2 (and the clearLog defensive reset).
  if (nextCursor.key !== key || source.log.length < startIndex) {
    startIndex = 0;
    nextCursor = { ...nextCursor, key, index: 0 };
  }

  const fresh = source.log.slice(startIndex);
  for (const entry of fresh) {
    writes.push({
      sessionId,
      executionId: source.executionId,
      patternId:   source.patternId,
      entry,
    });
  }

  nextCursor = { ...nextCursor, key, index: source.log.length };
  return { writes, cursor: nextCursor };
}
