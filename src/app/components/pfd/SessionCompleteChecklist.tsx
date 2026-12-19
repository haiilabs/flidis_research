import React from 'react';
import { Check, X, Minus, AlertTriangle, HelpCircle } from 'lucide-react';
import * as S from '../../styles';
import type { CaptureReport, CaptureStatus } from '../../utils/captureReport';

const ROWS: ReadonlyArray<{ key: 'primaryControl' | 'responses' | 'gaze' | 'assessments'; label: string }> = [
  { key: 'primaryControl', label: 'Primary control input' },
  { key: 'responses',      label: 'Callout responses' },
  { key: 'gaze',           label: 'Eye tracking' },
  { key: 'assessments',    label: 'Subjective assessments' },
];

function StatusIcon({ status }: { status: CaptureStatus }): React.ReactElement {
  switch (status) {
    case 'ok':         return <Check role="img" className="w-5 h-5 text-fds-success" aria-label="captured" />;
    case 'missing':    return <X role="img" className="w-5 h-5 text-fds-error" aria-label="no data" />;
    case 'warn':       return <AlertTriangle role="img" className="w-5 h-5 text-fds-staged" aria-label="check" />;
    case 'na':         return <Minus role="img" className="w-5 h-5 text-fds-text-muted" aria-label="not applicable" />;
    // Verification could not read this source — NOT a confirmed "missing".
    // Distinct icon + label so the researcher knows to re-check, not that the
    // data is genuinely absent.
    case 'read_error': return <HelpCircle role="img" className="w-5 h-5 text-fds-staged" aria-label="read failed — could not verify" />;
  }
}

export const SessionCompleteChecklist: React.FC<{ report: CaptureReport; onConfirm: () => void }> = ({ report, onConfirm }) => {
  const flagged = ROWS.some(r => {
    const s = report[r.key].status;
    return s === 'missing' || s === 'warn' || s === 'read_error';
  });
  return (
    <div className={S.assessmentOverlay}>
      <div className={S.assessmentCard}>
        <h2 className="text-lg font-semibold text-fds-text mb-1">Session complete — data check</h2>
        <p className={`text-sm mb-4 ${flagged ? 'text-fds-staged' : 'text-fds-success'}`}>
          {flagged ? 'Check the flagged inputs.' : 'All expected inputs captured.'}
        </p>
        <ul className="space-y-2 mb-5">
          {ROWS.map(r => (
            <li key={r.key} className="flex items-center justify-between gap-4">
              <span className="text-sm text-fds-text">{r.label}</span>
              <StatusIcon status={report[r.key].status} />
            </li>
          ))}
        </ul>
        <button
          type="button"
          onClick={onConfirm}
          className="w-full px-4 py-2 rounded-md bg-fds-accent text-black font-semibold text-sm"
        >
          Confirm
        </button>
      </div>
    </div>
  );
};
