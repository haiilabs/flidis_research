import React, { useState, useMemo } from 'react';
import { useNavigate } from 'react-router';
import { comparisonSeriesFor } from './participantSummary';
import type { ModalityRow, MetricKey } from './types';

const METRIC_LABELS: Record<MetricKey, { label: string; digits: number; suffix?: string }> = {
  rmseMean:           { label: 'RMSE',                 digits: 2 },
  stickRms:           { label: 'Stick RMS',            digits: 2 },
  stickEnergy:        { label: 'Stick energy',         digits: 1 },
  nrmseFinal:         { label: 'NRMSE',                digits: 2 },
  tlxOverall:         { label: 'NASA-TLX overall',     digits: 1 },
  flidisEase:         { label: 'FLIDIS overall ease',  digits: 1 },
  commitRate:         { label: 'Commit rate',          digits: 2 },
  p50CommitLatencyMs: { label: 'Commit p50 (ms)',      digits: 0, suffix: 'ms' },
  cancelledRate:      { label: 'Cancelled rate',       digits: 2 },
  incompleteRate:     { label: 'Incomplete rate',      digits: 2 },
};

export const ComparisonStrip: React.FC<{ matrix: ModalityRow[] }> = ({ matrix }) => {
  const navigate = useNavigate();
  const [metric, setMetric] = useState<MetricKey>('rmseMean');
  const points = useMemo(() => comparisonSeriesFor(matrix, metric), [matrix, metric]);
  const max = useMemo(() => {
    const finite = points.map(p => p.value).filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    return finite.length > 0 ? Math.max(...finite) : 1;
  }, [points]);
  const meta = METRIC_LABELS[metric];

  return (
    <section>
      <div className="flex items-center justify-between mb-2">
        <h2 className="text-xs font-bold text-fds-text-muted uppercase tracking-wider">
          Comparison
        </h2>
        <label className="text-[10px] uppercase tracking-wider text-fds-text-muted flex items-center gap-2">
          Metric
          <select
            value={metric}
            onChange={e => setMetric(e.target.value as MetricKey)}
            aria-label="comparison metric"
            className="bg-fds-surface-base border border-fds-border-subtle text-fds-text text-xs font-mono px-2 py-1 rounded"
          >
            {(Object.keys(METRIC_LABELS) as MetricKey[]).map(k => (
              <option key={k} value={k}>{METRIC_LABELS[k].label}</option>
            ))}
          </select>
        </label>
      </div>
      <div className="border border-fds-border-subtle rounded-xl bg-fds-surface-card p-4">
        <div className="grid gap-4" style={{ gridTemplateColumns: `repeat(${matrix.length}, 1fr)` }}>
          {matrix.map(row => {
            const lowPoint  = points.find(p => p.interactionStyle === row.interactionStyle && p.load === 'low');
            const highPoint = points.find(p => p.interactionStyle === row.interactionStyle && p.load === 'high');
            return (
              <div key={row.interactionStyle} className="flex flex-col">
                <div className="text-[10px] uppercase tracking-wider text-fds-text-muted mb-1 text-center">{row.label}</div>
                <div className="flex items-end justify-center gap-3 h-32">
                  <Bar point={lowPoint}  max={max} digits={meta.digits} suffix={meta.suffix} colour="bg-fds-accent"   onClick={(sid) => navigate(`/results/${sid}`)} />
                  <Bar point={highPoint} max={max} digits={meta.digits} suffix={meta.suffix} colour="bg-fds-staged"  onClick={(sid) => navigate(`/results/${sid}`)} />
                </div>
                <div className="flex items-center justify-center gap-3 mt-1 text-[10px] font-mono text-fds-text-muted">
                  <span>low</span><span>high</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
};

const Bar: React.FC<{
  point: { value: number | null; sessionId: string | null } | undefined;
  max: number;
  digits: number;
  suffix?: string;
  colour: string;
  onClick: (sid: string) => void;
}> = ({ point, max, digits, suffix, colour, onClick }) => {
  if (!point || point.value === null) {
    return <div className="w-8 flex flex-col items-center justify-end h-full text-[10px] text-fds-text-muted">—</div>;
  }
  const pct = max > 0 ? Math.max(2, (point.value / max) * 100) : 2;
  return (
    <button
      type="button"
      onClick={() => point.sessionId && onClick(point.sessionId)}
      className={`w-8 ${colour} rounded-t-sm hover:opacity-80 transition-opacity flex flex-col items-center justify-end relative`}
      style={{ height: `${pct}%` }}
      aria-label={`bar ${point.value.toFixed(digits)}${suffix ?? ''}`}
    >
      <span className="absolute -top-4 left-1/2 -translate-x-1/2 text-[10px] font-mono text-fds-text whitespace-nowrap">
        {point.value.toFixed(digits)}{suffix ?? ''}
      </span>
    </button>
  );
};
