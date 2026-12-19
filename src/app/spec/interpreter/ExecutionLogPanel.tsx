/**
 * `<ExecutionLogPanel />` — a dev-only display of the interpreter's
 * structured log. Renders the rolling tail of `LogEntry` records with one
 * line per entry: `[t=0.420s] atom_match { path: '...' }`.
 *
 * Two variants:
 *  - `inline` (default): collapsible bar suitable for stacking at the
 *    bottom of a panel. Used in unit tests + as a fallback.
 *  - `column`: full-height fixed-width column, intended to be placed as
 *    the third slot inside `splitFrame` (right of the PFD viewport).
 *    PFDHost wires this up via `host.registerLogSource`.
 *
 * Always renders JSON + CSV "save" buttons that produce a downloadable
 * file of the current log buffer. The log is in-memory only during
 * Sprint 002; the buttons let researchers capture a run for review.
 * Sprint 003 will persist the same shape to `pattern_executions`.
 */

import React, { useMemo, useState } from 'react';
import type { LogEntry } from './log';

export type ExecutionLogPanelVariant = 'inline' | 'column';

export interface ExecutionLogPanelProps {
  log: readonly LogEntry[];
  /**
   * Trailing-entries cap. Default 200 (consistent with the contract in
   * docs/platform/reference/interpreter.md §5.5). Older entries are not shown but remain in
   * the underlying log array (and ARE included in JSON/CSV exports).
   */
  maxEntries?: number;
  /** Title above the panel. Default 'Execution log'. */
  title?: string;
  /** Start expanded. Default true. */
  defaultOpen?: boolean;
  /** Override the auto-generated executionId prefix in headings. */
  executionId?: string;
  /** Optional callback for a Clear button — usually `interp.clearLog`. */
  onClear?: () => void;
  /** Layout mode (default 'inline'). */
  variant?: ExecutionLogPanelVariant;
}

const DEFAULT_MAX = 200;

export const ExecutionLogPanel: React.FC<ExecutionLogPanelProps> = ({
  log, maxEntries = DEFAULT_MAX, title = 'Execution log',
  defaultOpen = true, executionId, onClear, variant = 'inline',
}) => {
  const [open, setOpen] = useState(defaultOpen);

  const visible = useMemo(() => {
    return log.length <= maxEntries ? log : log.slice(log.length - maxEntries);
  }, [log, maxEntries]);

  const isColumn = variant === 'column';

  // In column variant, the panel fills its container vertically and is
  // always open (the collapse toggle would be wasted height). In inline
  // variant, the user can collapse the panel like before.
  const effectiveOpen = isColumn ? true : open;

  const handleSaveJson = () => {
    if (log.length === 0) return;
    const filename = `interpreter-log-${executionId ?? 'exec'}-${timestampSuffix()}.json`;
    downloadBlob(filename, logToJson(log), 'application/json');
  };

  const handleSaveCsv = () => {
    if (log.length === 0) return;
    const filename = `interpreter-log-${executionId ?? 'exec'}-${timestampSuffix()}.csv`;
    downloadBlob(filename, logToCsv(log), 'text/csv');
  };

  const containerClass = isColumn
    ? 'flex flex-col h-full bg-fds-surface-card text-xs font-mono'
    : 'border-t border-fds-border bg-fds-surface-card text-xs font-mono';

  const bodyClass = isColumn
    ? 'flex-1 overflow-y-auto px-3 py-2 space-y-0.5 bg-fds-surface'
    : 'max-h-48 overflow-y-auto px-3 py-2 space-y-0.5 bg-fds-surface';

  return (
    <div className={containerClass}>
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-1.5 text-fds-text-secondary border-b border-fds-border bg-fds-surface-card shrink-0">
        {isColumn ? (
          <span className="flex items-center gap-2 truncate">
            <span className="font-bold tracking-wider uppercase text-[10px]">{title}</span>
            <span className="text-fds-text-muted">({log.length})</span>
            {executionId && (
              <span className="text-fds-text-muted truncate">— {executionId}</span>
            )}
          </span>
        ) : (
          <button
            type="button"
            onClick={() => setOpen(o => !o)}
            className="flex items-center gap-2 hover:bg-fds-surface-raised rounded px-1"
          >
            <span className="text-fds-text-muted">{open ? '▾' : '▸'}</span>
            <span>{title}</span>
            <span className="text-fds-text-muted">({log.length})</span>
            {executionId && (
              <span className="text-fds-text-muted">— {executionId}</span>
            )}
          </button>
        )}

        {/* Actions: save JSON / save CSV / clear. Always visible when the
            body is showing entries. */}
        {effectiveOpen && (
          <span className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={handleSaveJson}
              disabled={log.length === 0}
              className="text-fds-text-muted hover:text-fds-text underline disabled:opacity-40 disabled:no-underline disabled:cursor-not-allowed"
              title="Download the full log buffer as JSON"
            >
              JSON
            </button>
            <button
              type="button"
              onClick={handleSaveCsv}
              disabled={log.length === 0}
              className="text-fds-text-muted hover:text-fds-text underline disabled:opacity-40 disabled:no-underline disabled:cursor-not-allowed"
              title="Download the full log buffer as CSV (one row per entry)"
            >
              CSV
            </button>
            {onClear && (
              <button
                type="button"
                onClick={onClear}
                className="text-fds-text-muted hover:text-fds-text underline"
                title="Clear the log buffer"
              >
                clear
              </button>
            )}
          </span>
        )}
      </div>

      {/* Body */}
      {effectiveOpen && (
        <div className={bodyClass}>
          {visible.length === 0 ? (
            <div className="text-fds-text-muted italic">(no entries)</div>
          ) : (
            visible.map((entry, i) => (
              <LogLine key={`${entry.t}-${entry.kind}-${i}`} entry={entry} />
            ))
          )}
        </div>
      )}
    </div>
  );
};

// ── One-line renderer ────────────────────────────────────────────────────────

/**
 * Single-line entry: time, then kind in its colour, then the packet of
 * details. No fixed-width columns — they crowded the narrow right column
 * and forced details to wrap into a sliver. Text wraps naturally on
 * overflow; the next entry starts on its own line.
 */
const LogLine: React.FC<{ entry: LogEntry }> = ({ entry }) => {
  return (
    <div className="break-all leading-snug">
      <span className="text-fds-text-muted">{formatTime(entry.t)}</span>
      {' '}
      <span className={kindColor(entry.kind)}>{entry.kind}</span>
      {' '}
      <span className="text-fds-text-secondary">{formatDetails(entry)}</span>
    </div>
  );
};

function formatTime(t: number): string {
  return `t=${t.toFixed(3)}s`;
}

function kindColor(kind: LogEntry['kind']): string {
  switch (kind) {
    case 'execution_start':
    case 'execution_commit':
      return 'text-fds-success';
    case 'execution_dismiss':
    case 'execution_incomplete':
      return 'text-fds-text-muted';
    case 'execution_abort':
    case 'validation_error':
    case 'bad_event':
    case 'modality_rejection':
      return 'text-fds-error';
    case 'modality_event':
      return 'text-fds-text-secondary';
    case 'atom_received':
    case 'atom_match':
      return 'text-fds-accent';
    case 'atom_no_match':
      return 'text-fds-text-muted';
    case 'accumulator_write':
    case 'accumulator_action':
      return 'text-fds-staged';
    case 'cursor_advance':
    case 'iteration_continue':
    case 'iteration_complete':
    case 'iteration_below_min':
      return 'text-fds-text-secondary';
    case 'timer_start':
    case 'timer_fire':
    case 'timer_cancel':
      return 'text-fds-text-muted';
  }
}

function formatDetails(entry: LogEntry): string {
  switch (entry.kind) {
    case 'execution_start':
      return `executionId=${entry.executionId} pattern=${entry.patternId}`;
    case 'execution_commit':
      return `payload=${stringifyPayload(entry.payload)} duration=${entry.durationMs}ms`;
    case 'execution_dismiss':
      return `duration=${entry.durationMs}ms`;
    case 'execution_incomplete':
      return `incomplete duration=${entry.durationMs}ms`;
    case 'execution_abort':
      return `reason="${entry.reason}" duration=${entry.durationMs}ms`;
    case 'atom_received':
    case 'atom_no_match':
      return formatAtom(entry.atom)
        + (entry.kind === 'atom_no_match' ? ` (expected ${entry.expected})` : '');
    case 'atom_match':
      return `path=${entry.path}${entry.routedToBoth ? ' routedToBoth=true' : ''}`;
    case 'accumulator_write':
      return `${entry.field}.${entry.op}=${stringifyValue(entry.value)}`;
    case 'accumulator_action':
      return `${entry.action}${entry.payload ? ` payload=${stringifyPayload(entry.payload)}` : ''}`;
    case 'cursor_advance':
      return `${entry.from} → ${entry.to}`;
    case 'iteration_continue':
      return `completed=${entry.completed}`;
    case 'iteration_complete':
      return `iterations=${entry.iterations}`;
    case 'iteration_below_min':
      return `completed=${entry.completed} min=${entry.min}`;
    case 'timer_start':
    case 'timer_cancel':
    case 'timer_fire':
      return `${entry.which}${'durationMs' in entry ? ` ${entry.durationMs}ms` : ''} @ ${entry.nodePath}`;
    case 'validation_error':
      return `missing=[${entry.missing.join(', ')}]`;
    case 'bad_event':
      return `${formatAtom(entry.atom)} reason="${entry.reason}"`;
    case 'modality_rejection':
      return `reason="${entry.reason}"${entry.details ? ` ${stringifyPayload(entry.details)}` : ''}`;
    case 'modality_event':
      return `name="${entry.name}"${entry.details ? ` ${stringifyPayload(entry.details)}` : ''}`;
  }
}

function formatAtom(atom: {
  modality: string; role: string; mechanism: string;
  value?: unknown; meta?: Record<string, unknown>;
}): string {
  const head = `${atom.modality}.${atom.role}.${atom.mechanism}`;
  const valuePart = atom.value === undefined ? '' : `=${stringifyValue(atom.value)}`;
  const metaPart  = atom.meta && Object.keys(atom.meta).length > 0
    ? ` meta=${stringifyPayload(atom.meta)}`
    : '';
  return `${head}${valuePart}${metaPart}`;
}

function stringifyValue(v: unknown): string {
  if (v === null) return 'null';
  if (typeof v === 'string') return `"${v}"`;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return JSON.stringify(v);
}

function stringifyPayload(p: Record<string, unknown>): string {
  return '{' + Object.entries(p).map(([k, v]) => `${k}:${stringifyValue(v)}`).join(', ') + '}';
}

// ── Export helpers ──────────────────────────────────────────────────────────

function timestampSuffix(): string {
  // Compact ISO-ish stamp safe for filenames: 20260516T182345
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`
    + `T${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
  );
}

function downloadBlob(filename: string, content: string, mimeType: string): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/** Pretty-printed JSON of the whole log buffer. Exported for tests. */
export function logToJson(log: readonly LogEntry[]): string {
  return JSON.stringify(log, null, 2);
}

/**
 * One row per log entry. Common columns (`t`, `kind`) are first; the
 * remaining per-kind fields are serialized as a single JSON-encoded
 * `fields` column. Quoting follows RFC 4180 (double-quotes around the
 * field; internal quotes escaped by doubling). Exported for tests.
 */
export function logToCsv(log: readonly LogEntry[]): string {
  const lines = ['t,kind,fields'];
  for (const entry of log) {
    const { t, kind, ...rest } = entry;
    const fieldsJson = JSON.stringify(rest);
    const escaped = fieldsJson.replace(/"/g, '""');
    lines.push(`${t.toFixed(3)},${kind},"${escaped}"`);
  }
  return lines.join('\n');
}
