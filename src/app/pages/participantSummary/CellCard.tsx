import React from 'react';
import { Link } from 'react-router';
import type { CellData, Load } from './types';

const Stat: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="flex items-baseline justify-between gap-2">
    <span className="text-[10px] uppercase tracking-wider text-fds-text-muted">{label}</span>
    <span className="font-mono text-xs text-fds-text">{value}</span>
  </div>
);

function fmt(v: number | null, digits = 2): string {
  return typeof v === 'number' && Number.isFinite(v) ? v.toFixed(digits) : '—';
}

export const CellCard: React.FC<{ modalityLabel: string; load: Load; cell: CellData }> = ({
  modalityLabel, load, cell,
}) => {
  if (!cell.session) {
    return (
      <div className="border border-fds-border-subtle rounded-lg bg-fds-surface p-3 text-fds-text-muted text-xs italic">
        <div className="flex items-baseline justify-between mb-2">
          <span className="text-[10px] uppercase tracking-wider">{modalityLabel} — {load}</span>
        </div>
        No session
      </div>
    );
  }
  const sessionId = cell.session.id;
  return (
    <Link
      to={`/results/${sessionId}`}
      className="block border border-fds-border-subtle rounded-lg bg-fds-surface-card p-3 hover:bg-fds-surface-raised hover:border-fds-accent transition-colors"
    >
      <div className="flex items-baseline justify-between mb-2">
        <span className="text-[10px] uppercase tracking-wider text-fds-text-muted">
          {modalityLabel} — {load}
        </span>
        {cell.extras.length > 0 && (
          <span className="text-[10px] text-fds-text-muted">+{cell.extras.length} more</span>
        )}
      </div>
      <div className="space-y-1">
        <Stat label="RMSE"      value={fmt(cell.session.summary?.rmseMean ?? null)} />
        <Stat label="Stick RMS" value={fmt(cell.session.summary?.stickRms ?? null)} />
        <Stat label="TLX"       value={fmt(cell.tlxOverall, 1)} />
        <Stat label="Ease"      value={fmt(cell.flidisEase, 1)} />
        <div className="pt-1 flex items-center gap-2 text-[10px] font-mono text-fds-text-muted">
          <span className="text-fds-success">{cell.counts.commits} ✓</span>
          <span className="text-fds-error">{cell.counts.cancelled} ✗</span>
          <span className="text-fds-staged">{cell.counts.incomplete} ⏳</span>
        </div>
      </div>
    </Link>
  );
};
