import React from 'react';
import type { ParticipantSummaryData } from './types';

export const ParticipantSummaryHeader: React.FC<{ data: ParticipantSummaryData }> = ({ data }) => {
  const pillBase = 'inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider border';
  const range = data.dateRange
    ? data.dateRange.first.toDateString() === data.dateRange.last.toDateString()
      ? data.dateRange.first.toLocaleDateString()
      : `${data.dateRange.first.toLocaleDateString()} → ${data.dateRange.last.toLocaleDateString()}`
    : '—';
  return (
    <section className="border border-fds-border-subtle rounded-xl bg-fds-surface-card px-4 py-3">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <h2 className="text-base font-bold text-fds-text">{data.label}</h2>
        <span className="text-xs text-fds-text-muted font-mono">{data.totalSessions} sessions</span>
        <span className="text-xs text-fds-text-muted font-mono">·</span>
        <span className={`${pillBase} border-fds-success-tint-border bg-fds-success-tint text-fds-success`}>
          {data.completedSessions} completed
        </span>
        {data.abandonedSessions > 0 && (
          <span className={`${pillBase} border-fds-staged-tint-border bg-fds-staged-tint text-fds-staged`}>
            {data.abandonedSessions} abandoned
          </span>
        )}
        {data.orphanedSessions > 0 && (
          <span className={`${pillBase} border-fds-error-tint-border bg-fds-error-tint text-fds-error`}>
            {data.orphanedSessions} orphaned
          </span>
        )}
        <span className="ml-auto text-xs text-fds-text-muted font-mono">{range}</span>
      </div>
    </section>
  );
};
