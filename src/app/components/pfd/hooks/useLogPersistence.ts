import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { DB } from '../../../utils/db';
import type { LogPanelSource } from '../PFDHost';
import { computeFlush, EMPTY_FLUSH_CURSOR, type FlushCursor } from '../persistLogSource';
import {
  mapWindowEventToWrite,
  type ContinuousWindowState,
} from '../persistContinuousWindow';
import type { PrimaryTaskWindowEvent } from '../../../hooks/usePrimaryControlTask';

export interface LogPersistence {
  logSource: LogPanelSource | null;
  registerLogSource: (source: LogPanelSource | null) => void;
  flushNow: () => void;
  handlePrimaryTaskWindow: (event: PrimaryTaskWindowEvent) => void;
  setPendingAbortReason: (reason: string) => void;
}

export function useLogPersistence(sessionIdRef: MutableRefObject<string | null>): LogPersistence {
  const [logSource, setLogSource] = useState<LogPanelSource | null>(null);

  const registerLogSource = useCallback((source: LogPanelSource | null) => {
    setLogSource(source);
  }, []);

  // ── Persist interpreter log → DB adapter (Sprint 003 Ticket 02) ──────────
  //
  // PFDHost watches the active modality's log source and writes new entries
  // to `pattern_log_entries` via DB.logPatternEntry. Diff/cursor logic lives
  // in `persistLogSource.ts` as a pure function so it's testable in
  // isolation; this effect just owns the cursor ref + dispatches writes.
  //
  // `flushNow` is extracted as a stable callback (over a live `logSourceRef`)
  // so the engine-outcome effect can synchronously close the awaiting
  // execution as `incomplete` and persist the terminal row BEFORE
  // `fullReset()` clears the interpreter log.
  const flushCursorRef = useRef<FlushCursor>(EMPTY_FLUSH_CURSOR);
  const logSourceRef = useRef<LogPanelSource | null>(logSource);

  const flushNow = useCallback(() => {
    const { writes, cursor } = computeFlush(
      flushCursorRef.current,
      sessionIdRef.current,
      logSourceRef.current,
    );
    flushCursorRef.current = cursor;
    for (const w of writes) {
      DB.logPatternEntry(w.sessionId, {
        executionId: w.executionId,
        patternId:   w.patternId,
        entry:       w.entry,
      });
    }
  }, []);

  useEffect(() => {
    logSourceRef.current = logSource;
    flushNow();
  // sessionIdRef is mutable; we read .current at call time on purpose.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [logSource]);

  // ── Continuous-pattern window persistence (Sprint 004 Ticket 02) ─────────
  //
  // Per ADR 0008, when the primary-control task's tracking status flips
  // `stopped → running` and back, that window is persisted into
  // pattern_log_entries as a 2-row group (`execution_start` +
  // `execution_commit` or `_abort`). The hook fires `open`/`close`/`abort`;
  // mapping the event to a row + tracking the open executionId lives in
  // `persistContinuousWindow.ts` so it's unit-testable. `pendingAbortReasonRef`
  // lets us override the abort reason when the host knows more than the
  // hook (e.g. the user clicked Reset rather than the scenario ending
  // organically).
  const continuousWindowRef    = useRef<ContinuousWindowState | null>(null);
  const pendingAbortReasonRef  = useRef<string | null>(null);

  const handlePrimaryTaskWindow = useCallback((event: PrimaryTaskWindowEvent) => {
    const reasonOverride = event.kind === 'abort' && pendingAbortReasonRef.current
      ? pendingAbortReasonRef.current
      : undefined;
    const result = mapWindowEventToWrite(event, continuousWindowRef.current, reasonOverride);
    if (event.kind !== 'open') pendingAbortReasonRef.current = null;
    if (!result) return;
    continuousWindowRef.current = result.nextState;
    const sessionId = sessionIdRef.current;
    if (sessionId) {
      DB.logPatternEntry(sessionId, result.write);
    }
  }, []);

  const setPendingAbortReason = useCallback((reason: string) => {
    pendingAbortReasonRef.current = reason;
  }, []);

  return {
    logSource,
    registerLogSource,
    flushNow,
    handlePrimaryTaskWindow,
    setPendingAbortReason,
  };
}
