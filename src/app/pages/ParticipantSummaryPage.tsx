/**
 * /results/participants/:pid — one screen showing a participant's full
 * 6-trial block as a modality × load matrix plus an across-modality
 * comparison strip and NASA-TLX / FLIDIS-Usability table.
 */

import React from 'react';
import { Link, useParams } from 'react-router';
import { ArrowLeft, ClipboardList } from 'lucide-react';
import * as S from '../styles';
import { useParticipantSummary } from './participantSummary/useParticipantSummary';
import { ParticipantSummaryHeader } from './participantSummary/ParticipantSummaryHeader';
import { ModalityLoadMatrix } from './participantSummary/ModalityLoadMatrix';
import { ComparisonStrip } from './participantSummary/ComparisonStrip';
import { AssessmentTable } from './participantSummary/AssessmentTable';

export const ParticipantSummaryPage: React.FC = () => {
  const { pid } = useParams();
  const { data, loading, error } = useParticipantSummary(pid);

  return (
    <div className={S.pageShell}>
      <header className="px-6 py-4 border-b border-fds-border bg-fds-surface-card flex flex-wrap items-center gap-3">
        <Link
          to="/results"
          className="inline-flex items-center gap-2 px-3 py-1.5 rounded-md border border-fds-border-subtle text-xs font-bold uppercase tracking-wider text-fds-text-secondary hover:bg-fds-surface-raised hover:text-fds-text transition-colors"
        >
          <ArrowLeft className="w-3 h-3" />
          Results
        </Link>
        <div className="flex items-center gap-3">
          <ClipboardList className="w-5 h-5 text-fds-accent" />
          <div>
            <h1 className="text-lg font-bold tracking-tight">Participant Summary</h1>
            <div className="text-xs text-fds-text-muted font-mono">{data?.label ?? pid ?? '—'}</div>
          </div>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto px-6 py-6 space-y-6">
        {loading && <div className="text-center py-12 text-fds-text-muted text-sm">Loading…</div>}
        {error && (
          <div className="border border-fds-error-tint-border bg-fds-error-tint rounded-xl p-4 text-fds-error text-sm font-mono">
            {error}
          </div>
        )}
        {!loading && !error && data && (
          <>
            <ParticipantSummaryHeader data={data} />
            <ModalityLoadMatrix matrix={data.matrix} />
            {data.matrix.length > 0 && <ComparisonStrip matrix={data.matrix} />}
            <AssessmentTable rows={data.assessmentRows} />
          </>
        )}
      </div>
    </div>
  );
};
