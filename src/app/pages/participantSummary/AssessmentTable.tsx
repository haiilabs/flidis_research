import React from 'react';
import { Link } from 'react-router';
import type { AssessmentRow } from './types';

const COLS: Array<{ key: keyof AssessmentRow; label: string; digits: number }> = [
  { key: 'tlxMental',            label: 'TLX Mental',      digits: 1 },
  { key: 'tlxPhysical',          label: 'TLX Physical',    digits: 1 },
  { key: 'tlxTemporal',          label: 'TLX Temporal',    digits: 1 },
  { key: 'tlxPerformance',       label: 'TLX Perf',        digits: 1 },
  { key: 'tlxEffort',            label: 'TLX Effort',      digits: 1 },
  { key: 'tlxFrustration',       label: 'TLX Frust',       digits: 1 },
  { key: 'tlxOverall',           label: 'TLX Overall',     digits: 1 },
  { key: 'flidisEase',           label: 'Ease',            digits: 1 },
  { key: 'flidisConfidence',     label: 'Confidence',      digits: 1 },
  { key: 'flidisUseWhileFlying', label: 'Use-while-flying',digits: 1 },
  { key: 'flidisErrorRecovery',  label: 'Error recovery',  digits: 1 },
  { key: 'flidisPerceivedSpeed', label: 'Speed',           digits: 1 },
];

function fmt(v: number | null, digits: number): string {
  return typeof v === 'number' && Number.isFinite(v) ? v.toFixed(digits) : '—';
}

export const AssessmentTable: React.FC<{ rows: AssessmentRow[] }> = ({ rows }) => {
  if (rows.length === 0) {
    return (
      <section className="text-fds-text-muted text-sm italic">No assessments to show.</section>
    );
  }
  return (
    <section>
      <h2 className="text-xs font-bold text-fds-text-muted uppercase tracking-wider mb-2">
        Assessments
      </h2>
      <div className="border border-fds-border-subtle rounded-xl bg-fds-surface-card overflow-x-auto">
        <table className="w-full text-xs font-mono">
          <thead className="text-fds-text-muted">
            <tr className="border-b border-fds-border-subtle">
              <th className="text-left px-2 py-1.5">Session</th>
              <th className="text-left px-2 py-1.5">Modality</th>
              <th className="text-left px-2 py-1.5">Load</th>
              {COLS.map(c => (
                <th key={c.key as string} className="text-right px-2 py-1.5">{c.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.sessionId} className="border-t border-fds-border-subtle hover:bg-fds-surface-raised">
                <td className="px-2 py-1.5">
                  <Link to={`/results/${r.sessionId}`} className="text-fds-accent hover:underline">
                    {r.sessionId.slice(0, 8)}…
                  </Link>
                </td>
                <td className="px-2 py-1.5">{r.interactionStyle}</td>
                <td className="px-2 py-1.5">{r.load ?? '—'}</td>
                {COLS.map(c => (
                  <td key={c.key as string} className="text-right px-2 py-1.5">
                    {fmt(r[c.key] as number | null, c.digits)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
};
