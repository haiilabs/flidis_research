import React from 'react';
import { CellCard } from './CellCard';
import type { ModalityRow } from './types';

export const ModalityLoadMatrix: React.FC<{ matrix: ModalityRow[] }> = ({ matrix }) => {
  if (matrix.length === 0) {
    return (
      <section className="border border-fds-border-subtle rounded-xl bg-fds-surface-card px-4 py-6 text-center text-fds-text-muted text-sm italic">
        No sessions recorded for this participant.
      </section>
    );
  }
  return (
    <section>
      <h2 className="text-xs font-bold text-fds-text-muted uppercase tracking-wider mb-2">
        Modality × Load
      </h2>
      <div className="grid grid-cols-[120px_1fr_1fr] gap-2 items-stretch">
        <div />
        <div className="text-[10px] uppercase tracking-wider text-fds-text-muted text-center pb-1">low</div>
        <div className="text-[10px] uppercase tracking-wider text-fds-text-muted text-center pb-1">high</div>
        {matrix.map(row => (
          <React.Fragment key={row.interactionStyle}>
            <div className="flex items-center text-xs font-bold text-fds-text">{row.label}</div>
            <CellCard modalityLabel={row.label} load="low"  cell={row.cells[0]} />
            <CellCard modalityLabel={row.label} load="high" cell={row.cells[1]} />
          </React.Fragment>
        ))}
      </div>
    </section>
  );
};
