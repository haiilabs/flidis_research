/**
 * /scenarios — utilitarian editor + list for persisted scenarios.
 *
 * ADR 0011 Decision 3: researcher-facing scenario editor (structured fields go
 * in form inputs; the events array is a JSON textarea because editing 5–10
 * timed dispatches in a form is worse than editing JSON for this audience).
 *
 * Layout: list on the left, editor on the right.
 * Toolbar: New, Save, Cancel, Delete, Duplicate, Import, Export.
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Clock3,
  Copy,
  Download,
  FileEdit,
  ListChecks,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  Upload,
  Wand2,
} from 'lucide-react';
import * as S from '../styles';
import { DB, type ScenarioRow } from '../utils/db';
import { notifyScenariosChanged } from '../hooks/useScenarios';
import type { GeneratedScenario, ScenarioEvent, CallOut } from '../scenarios/types';
import {
  compileScenario,
  DEFAULT_CALLOUT_SLOTS,
  DEFAULT_MEASUREMENT_DURATION_S,
  prepareScenarioForPersistence,
} from '../scenarios';
import type { AssessmentConfig, AssessmentType } from '../assessments/types';
import { ASSESSMENT_REGISTRY } from '../assessments/registry';
import { triggerDownload } from '../utils/fileDownload';

type EditorTab = 'setup' | 'primary' | 'callouts' | 'assessments' | 'timeline';

export const ScenariosPage: React.FC = () => {
  const [rows, setRows]               = useState<ScenarioRow[]>([]);
  const [selectedId, setSelectedId]   = useState<string | null>(null);
  const [draft, setDraft]             = useState<GeneratedScenario | null>(null);
  const [saveError, setSaveError]     = useState<string | null>(null);
  const [loading, setLoading]         = useState(true);
  const [refreshKey, setRefreshKey]   = useState(0);

  // ── Load ────────────────────────────────────────────────────────
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void (async () => {
      const list = await DB.listScenarios();
      if (cancelled) return;
      setRows(list);
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [refreshKey]);

  // ── Pick / draft sync ──────────────────────────────────────────
  useEffect(() => {
    if (!selectedId) {
      setDraft(null);
      setSaveError(null);
      return;
    }
    const row = rows.find(r => r.id === selectedId);
    if (!row) return;
    setDraft(structuredClone(row.params));
    setSaveError(null);
  }, [selectedId, rows]);

  // ── Actions ────────────────────────────────────────────────────
  const handleNew = (): void => {
    const id = `scenario-${Date.now().toString(36)}`;
    const blank: GeneratedScenario = {
      id,
      name:         'New scenario',
      scenarioType: 'experiment',
      description:  '',
      task_duration: DEFAULT_MEASUREMENT_DURATION_S,
      requireParticipantId: true,
      primaryTask: {
        kind: 'regulator',
        targetPitch: 0,
        targetRoll: 0,
        disturbancePreset: 'low',
        disturbanceSeed: 2026,
        disturbanceOnsetS: 4,
      },
      disturbance: { preset: 'low', startTime: 4, trialDurationS: DEFAULT_MEASUREMENT_DURATION_S },
      sensitivity: 3,
      autoSolverEnabled: false,
      autoSolverWindows: [],
      callOuts: buildDefaultMeasurementCallouts(),
      assessments: [],
      // No explicit `tracking stop` event — the scenario engine
      // auto-stops tracking + sets outcome='completed' at task_duration
      // (see useScenarioEngine.ts ~line 273). Carrying a separate
      // `time: T, action: 'stop'` would let the two diverge silently
      // (the 2026-05-21 "tracking stops at 60s in an 80s scenario" bug).
      // task_duration is the canonical run length.
      events: [
        { time: 0, target: 'tracking', action: 'show' },
        { time: 0, target: 'tracking', action: 'start' },
      ],
    };
    setDraft(blank);
    setSelectedId(id);
    setSaveError(null);
  };

  const handleDuplicate = (): void => {
    if (!draft) return;
    const id = `${draft.id}-copy-${Date.now().toString(36)}`;
    const copy: GeneratedScenario = { ...structuredClone(draft), id, name: `${draft.name} (copy)` };
    setDraft(copy);
    setSelectedId(id);
    setSaveError(null);
  };

  const handleSave = async (): Promise<void> => {
    if (!draft) return;

    try {
      const compiled = prepareScenarioForPersistence(syncScenarioTiming(draft));
      await DB.saveScenario(compiled);
      notifyScenariosChanged();
      setDraft(compiled);
      setRefreshKey(k => k + 1);
      setSaveError(null);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'save failed');
    }
  };

  const handleDelete = async (): Promise<void> => {
    if (!selectedId) return;
    if (!confirm(`Delete scenario "${selectedId}"? This can't be undone.`)) return;
    await DB.deleteScenario(selectedId);
    notifyScenariosChanged();
    setSelectedId(null);
    setRefreshKey(k => k + 1);
  };

  const handleExport = (): void => {
    if (!draft) return;
    const synced = syncScenarioTiming(draft);
    const body = JSON.stringify({ ...synced, events: compileScenario(synced) }, null, 2);
    triggerDownload(body, `${draft.id}.json`, 'application/json');
  };

  const handleImport = async (file: File): Promise<void> => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as GeneratedScenario;
      if (!parsed.id || !parsed.name) {
        setSaveError('Imported file is missing id or name');
        return;
      }
      const compiled = prepareScenarioForPersistence(syncScenarioTiming(parsed));
      await DB.saveScenario(compiled);
      notifyScenariosChanged();
      setRefreshKey(k => k + 1);
      setSelectedId(compiled.id);
    } catch (err) {
      setSaveError(err instanceof Error ? `Import failed: ${err.message}` : 'Import failed');
    }
  };

  // ── Render ─────────────────────────────────────────────────────
  return (
    <div className={S.pageShell}>
      <header className="px-6 py-4 border-b border-fds-border bg-fds-surface-card flex items-center justify-between">
        <div className="flex items-center gap-3">
          <FileEdit className="w-5 h-5 text-fds-accent" />
          <h1 className="text-lg font-bold tracking-tight">Scenarios</h1>
          <span className="text-xs text-fds-text-muted font-mono">{rows.length} saved</span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleNew}
            className={ACTION_BTN}
          >
            <Plus className="w-3 h-3" /> New
          </button>
          <label className={`${ACTION_BTN} cursor-pointer`}>
            <Upload className="w-3 h-3" /> Import
            <input
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={e => {
                const f = e.target.files?.[0];
                if (f) void handleImport(f);
                e.target.value = '';
              }}
            />
          </label>
          <button
            type="button"
            onClick={() => setRefreshKey(k => k + 1)}
            className={ACTION_BTN}
          >
            <RefreshCw className="w-3 h-3" /> Refresh
          </button>
        </div>
      </header>

      <div className="flex-1 flex overflow-hidden">
        {/* List */}
        <div className="w-64 border-r border-fds-border bg-fds-surface-card overflow-y-auto">
          {loading && (
            <div className="px-4 py-3 text-xs text-fds-text-muted">Loading…</div>
          )}
          {!loading && rows.length === 0 && (
            <div className="px-4 py-3 text-xs text-fds-text-muted italic">
              No scenarios yet — click New.
            </div>
          )}
          {rows.map(r => {
            const sel = r.id === selectedId;
            return (
              <button
                key={r.id}
                type="button"
                onClick={() => setSelectedId(r.id)}
                className={`block w-full text-left px-4 py-3 border-b border-fds-border-subtle transition-colors ${
                  sel ? 'bg-fds-accent-tint' : 'hover:bg-fds-surface-raised'
                }`}
              >
                <div className="font-mono text-xs text-fds-text">{r.params.name}</div>
                <div className="font-mono text-[10px] text-fds-text-muted">
                  {r.id} · {r.params.scenarioType} · {r.params.task_duration}s · {r.params.primaryTask?.kind ?? '—'}
                </div>
              </button>
            );
          })}
        </div>

        {/* Editor */}
        <div className="flex-1 overflow-y-auto p-6">
          {!draft && (
            <div className="text-sm text-fds-text-muted italic">
              Pick a scenario on the left, or click <strong>New</strong> to create one.
            </div>
          )}
          {draft && (
            <ScenarioEditor
              draft={draft}
              saveError={saveError}
              onDraftChange={setDraft}
              onSave={handleSave}
              onDuplicate={handleDuplicate}
              onDelete={handleDelete}
              onExport={handleExport}
            />
          )}
        </div>
      </div>
    </div>
  );
};

const ACTION_BTN =
  'flex items-center gap-2 px-3 py-1.5 rounded-md border border-fds-border-subtle text-xs font-bold uppercase tracking-wider text-fds-text-secondary hover:bg-fds-surface-raised hover:text-fds-text transition-colors disabled:opacity-40 disabled:cursor-not-allowed';
const PILL =
  'inline-flex items-center rounded-full border border-fds-border-subtle bg-fds-surface-raised px-2.5 py-1 text-[10px] font-mono uppercase tracking-wider text-fds-text-secondary';

// ── Editor form ────────────────────────────────────────────────────────────

interface EditorProps {
  draft:          GeneratedScenario;
  saveError:      string | null;
  onDraftChange:  (next: GeneratedScenario) => void;
  onSave:         () => void;
  onDuplicate:    () => void;
  onDelete:       () => void;
  onExport:       () => void;
}

const ScenarioEditor: React.FC<EditorProps> = ({
  draft, saveError,
  onDraftChange, onSave, onDuplicate, onDelete, onExport,
}) => {
  const [tab, setTab] = useState<EditorTab>('setup');

  const patch = <K extends keyof GeneratedScenario>(key: K, value: GeneratedScenario[K]): void => {
    onDraftChange({ ...draft, [key]: value });
  };
  const patchDuration = (duration: number): void => {
    onDraftChange(syncScenarioTiming({ ...draft, task_duration: duration }));
  };
  const patchPrimary = (next: GeneratedScenario['primaryTask']): void => {
    const nextDraft = { ...draft, primaryTask: next };
    onDraftChange(syncScenarioTiming(nextDraft));
  };
  const patchCallouts = (next: CallOut[]): void => {
    onDraftChange({ ...draft, callOuts: next });
  };
  const patchAssessments = (next: AssessmentConfig[]): void => {
    onDraftChange({ ...draft, assessments: next });
  };
  const applyMeasurementTemplate = (): void => {
    onDraftChange(syncScenarioTiming({
      ...draft,
      scenarioType: 'experiment',
      task_duration: DEFAULT_MEASUREMENT_DURATION_S,
      requireParticipantId: true,
      primaryTask: {
        kind: 'regulator',
        targetPitch: 0,
        targetRoll: 0,
        disturbancePreset: 'low',
        disturbanceSeed: 2026,
        disturbanceOnsetS: 4,
      },
      disturbance: { preset: 'low', startTime: 4, trialDurationS: DEFAULT_MEASUREMENT_DURATION_S },
      callOuts: buildDefaultMeasurementCallouts(),
      // Preserve user-curated assessments; no auto-append since modality became a runtime choice.
      assessments: draft.assessments ?? [],
    }));
  };

  // Show counts on tab labels so the editor surfaces unset/empty tabs.
  const calloutCount    = draft.callOuts?.length    ?? 0;
  const assessmentCount = draft.assessments?.length ?? 0;

  return (
    <form
      onSubmit={e => { e.preventDefault(); onSave(); }}
      className="max-w-3xl space-y-6"
    >
      {/* Top action bar */}
      <div className="flex items-center gap-2 sticky top-0 bg-fds-surface-base py-2 z-10">
        <button type="submit" className={`${ACTION_BTN} text-fds-success`}>
          <Save className="w-3 h-3" /> Save
        </button>
        <button type="button" onClick={onDuplicate} className={ACTION_BTN}>
          <Copy className="w-3 h-3" /> Duplicate
        </button>
        <button type="button" onClick={onExport} className={ACTION_BTN}>
          <Download className="w-3 h-3" /> Export
        </button>
        <button type="button" onClick={onDelete} className={`${ACTION_BTN} text-fds-error`}>
          <Trash2 className="w-3 h-3" /> Delete
        </button>
        {saveError && (
          <span className="text-xs text-fds-error font-mono ml-3">{saveError}</span>
        )}
      </div>

      {/* Tab bar */}
      <div aria-label="scenario sections" className="flex items-center gap-1 border-b border-fds-border-subtle">
        <TabButton active={tab === 'setup'}       onClick={() => setTab('setup')}>Setup</TabButton>
        <TabButton active={tab === 'primary'}     onClick={() => setTab('primary')}>Primary</TabButton>
        <TabButton active={tab === 'callouts'}    onClick={() => setTab('callouts')}>
          Callouts{calloutCount > 0 && <CountChip n={calloutCount} />}
        </TabButton>
        <TabButton active={tab === 'assessments'} onClick={() => setTab('assessments')}>
          Assessments{assessmentCount > 0 && <CountChip n={assessmentCount} />}
        </TabButton>
        <TabButton active={tab === 'timeline'}    onClick={() => setTab('timeline')}>Timeline</TabButton>
      </div>

      {tab === 'setup' && (
        <PropertiesTab
          draft={draft}
          patch={patch}
          patchDuration={patchDuration}
          onApplyMeasurementTemplate={applyMeasurementTemplate}
        />
      )}

      {tab === 'primary' && (
        <PrimaryTab
          draft={draft}
          patch={patch}
          patchPrimary={patchPrimary}
        />
      )}

      {tab === 'callouts' && (
        <CalloutsTab
          callouts={draft.callOuts ?? []}
          onChange={patchCallouts}
        />
      )}

      {tab === 'assessments' && (
        <AssessmentsTab
          assessments={draft.assessments ?? []}
          onChange={patchAssessments}
        />
      )}

      {tab === 'timeline' && (
        <TimelineTab draft={draft} />
      )}
    </form>
  );
};

// ── Tab bar bits ───────────────────────────────────────────────────────────

const TabButton: React.FC<{
  active:   boolean;
  onClick:  () => void;
  children: React.ReactNode;
}> = ({ active, onClick, children }) => (
  <button
    type="button"
    onClick={onClick}
    className={`px-3 py-2 -mb-px border-b-2 text-xs font-bold uppercase tracking-wider transition-colors ${
      active
        ? 'border-fds-accent text-fds-accent'
        : 'border-transparent text-fds-text-muted hover:text-fds-text hover:border-fds-border-subtle'
    }`}
  >
    {children}
  </button>
);

const CountChip: React.FC<{ n: number }> = ({ n }) => (
  <span className="ml-1.5 inline-block bg-fds-surface-raised text-fds-text-secondary text-[10px] font-mono px-1.5 py-0.5 rounded-full">
    {n}
  </span>
);

// ── Properties tab ─────────────────────────────────────────────────────────

interface PropertiesTabProps {
  draft:                      GeneratedScenario;
  patch:                      <K extends keyof GeneratedScenario>(key: K, value: GeneratedScenario[K]) => void;
  patchDuration:              (duration: number) => void;
  onApplyMeasurementTemplate: () => void;
}

const PropertiesTab: React.FC<PropertiesTabProps> = ({
  draft,
  patch,
  patchDuration,
  onApplyMeasurementTemplate,
}) => {
  return (
    <div className="space-y-6">
      <Section title="Study template">
        <div className="grid md:grid-cols-[1fr_auto] gap-3 items-center">
          <div className="flex flex-wrap gap-2">
            <span className={PILL}>180 s</span>
            <span className={PILL}>30 / 80 / 130 s</span>
            <span className={PILL}>IAS / ALT / HDG</span>
          </div>
          <button type="button" onClick={onApplyMeasurementTemplate} className={ACTION_BTN}>
            <Wand2 className="w-3 h-3" /> Apply measurement
          </button>
        </div>
      </Section>

      {/* Identification */}
      <Section title="Identification">
        <Field label="id (slug)">
          <input
            type="text"
            aria-label="id"
            value={draft.id}
            onChange={e => patch('id', e.target.value)}
            className={INPUT}
          />
        </Field>
        <Field label="name">
          <input
            type="text"
            aria-label="name"
            value={draft.name}
            onChange={e => patch('name', e.target.value)}
            className={INPUT}
          />
        </Field>
        <Field label="description">
          <textarea
            aria-label="description"
            value={draft.description ?? ''}
            onChange={e => patch('description', e.target.value)}
            rows={2}
            className={INPUT}
          />
        </Field>
        <Field label="scenarioType">
          <select
            aria-label="scenarioType"
            value={draft.scenarioType}
            onChange={e => patch('scenarioType', e.target.value as GeneratedScenario['scenarioType'])}
            className={INPUT}
          >
            <option value="practice">practice</option>
            <option value="experiment">experiment</option>
            <option value="baseline">baseline</option>
          </select>
        </Field>
        <Field label="task_duration (seconds)">
          <input
            type="number"
            aria-label="task_duration"
            min={1}
            value={draft.task_duration}
            onChange={e => patchDuration(Number(e.target.value))}
            className={INPUT}
          />
        </Field>
      </Section>
    </div>
  );
};

interface PrimaryTabProps {
  draft:        GeneratedScenario;
  patch:        <K extends keyof GeneratedScenario>(key: K, value: GeneratedScenario[K]) => void;
  patchPrimary: (next: GeneratedScenario['primaryTask']) => void;
}

const PrimaryTab: React.FC<PrimaryTabProps> = ({ draft, patch, patchPrimary }) => (
  <div className="space-y-6">
    <Section title="Primary task">
      <Field label="kind">
        <select
          aria-label="primaryTaskKind"
          value={draft.primaryTask?.kind ?? 'regulator'}
          onChange={e => {
            const kind = e.target.value as NonNullable<GeneratedScenario['primaryTask']>['kind'];
            if (kind === 'regulator') {
              patchPrimary({
                kind: 'regulator',
                targetPitch: 0, targetRoll: 0,
                disturbancePreset: 'low', disturbanceSeed: 2026, disturbanceOnsetS: 4,
              });
            } else if (kind === 'attitude-tracking') {
              patchPrimary({
                kind: 'attitude-tracking', backgroundCondition: 'coupled', plantGain: 1,
                targetAmplitudePitch: 6, targetAmplitudeRoll: 14, targetPeriodS: 20,
              });
            } else {
              patchPrimary({
                kind: 'precision-acquisition',
                targetPitch: 7, targetRoll: -10, holdToleranceDeg: 3, holdDurationS: 4,
              });
            }
          }}
          className={INPUT}
        >
          <option value="regulator">regulator</option>
          <option value="attitude-tracking">attitude-tracking</option>
          <option value="precision-acquisition">precision-acquisition</option>
        </select>
      </Field>

      <Field label="sensitivity">
        <input
          type="number"
          aria-label="sensitivity"
          value={draft.sensitivity ?? 3}
          onChange={e => patch('sensitivity', Number(e.target.value))}
          className={INPUT}
        />
      </Field>

      <PrimaryTaskFields task={draft.primaryTask} onChange={patchPrimary} />
    </Section>
  </div>
);

// ── Events tab ─────────────────────────────────────────────────────────────

interface EventsTabProps {
  eventsJson:     string;
  eventsError:    string | null;
  onEventsChange: (json: string) => void;
}

const EventsTab: React.FC<EventsTabProps> = ({ eventsJson, eventsError, onEventsChange }) => (
  <Section title="Events (JSON)">
    <p className="text-xs text-fds-text-muted mb-2">
      Array of <code className="font-mono">ScenarioEvent</code> objects: <code>{`{ time, target, action, value? }`}</code>.
      Edited as raw JSON for compactness — fields are validated on save.
    </p>
    <textarea
      aria-label="events"
      value={eventsJson}
      onChange={e => onEventsChange(e.target.value)}
      rows={20}
      className={`${INPUT} font-mono text-xs leading-snug`}
      spellCheck={false}
    />
    {eventsError && (
      <div className="text-xs text-fds-error font-mono mt-1">{eventsError}</div>
    )}
  </Section>
);

// ── Callouts tab ───────────────────────────────────────────────────────────
//
// Per-row editor for `callOuts: CallOut[]`. Add / remove / reorder via
// the bottom action bar. Each callout fires at `time` for `duration`
// seconds, surfacing `text` on the PFD with `audio` cue, and tagging the
// response against `param` with the expected `value`.

interface CalloutsTabProps {
  callouts: CallOut[];
  onChange: (next: CallOut[]) => void;
}

const CalloutsTab: React.FC<CalloutsTabProps> = ({ callouts, onChange }) => {
  const updateAt = (idx: number, next: CallOut): void => {
    const copy = callouts.slice();
    copy[idx] = next;
    onChange(copy);
  };
  const removeAt = (idx: number): void => {
    onChange(callouts.filter((_, i) => i !== idx));
  };
  const moveUp = (idx: number): void => {
    if (idx === 0) return;
    const copy = callouts.slice();
    [copy[idx - 1], copy[idx]] = [copy[idx], copy[idx - 1]];
    onChange(copy);
  };
  const moveDown = (idx: number): void => {
    if (idx === callouts.length - 1) return;
    const copy = callouts.slice();
    [copy[idx], copy[idx + 1]] = [copy[idx + 1], copy[idx]];
    onChange(copy);
  };
  const add = (): void => {
    const index = callouts.length;
    const slot = DEFAULT_CALLOUT_SLOTS[index % DEFAULT_CALLOUT_SLOTS.length];
    const param = (['IAS', 'ALT', 'HDG'] as const)[index % 3];
    const value = defaultValueForParam(param);
    const id = `co-${Date.now().toString(36)}`;
    onChange([
      ...callouts,
      {
        id,
        time: slot.onsetS,
        duration: slot.responseWindowS,
        text: formatCalloutText(param, value),
        audio: 'voice',
        param,
        value,
      },
    ]);
  };
  const resetMeasurementCallouts = (): void => {
    onChange(buildDefaultMeasurementCallouts());
  };

  return (
    <Section title="Callouts">
      <div className="grid md:grid-cols-3 gap-2 mb-3">
        {DEFAULT_CALLOUT_SLOTS.map((slot, index) => (
          <div key={slot.onsetS} className="border border-fds-border-subtle rounded-md p-3 bg-fds-surface">
            <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-fds-text-muted">
              <Clock3 className="w-3 h-3" /> Slot {index + 1}
            </div>
            <div className="font-mono text-sm text-fds-text mt-1">
              {slot.onsetS}s - {slot.latestCommitS}s
            </div>
            <div className="font-mono text-[10px] text-fds-text-muted">
              {slot.responseWindowS}s window
            </div>
          </div>
        ))}
      </div>
      {callouts.length === 0 && (
        <div className="text-xs text-fds-text-muted italic py-2">No callouts yet — click Add.</div>
      )}
      <div className="space-y-2">
        {callouts.map((c, i) => (
          <CalloutRow
            key={c.id || i}
            callout={c}
            onChange={next => updateAt(i, next)}
            onRemove={() => removeAt(i)}
            onMoveUp={() => moveUp(i)}
            onMoveDown={() => moveDown(i)}
            disableUp={i === 0}
            disableDown={i === callouts.length - 1}
          />
        ))}
      </div>
      <div className="pt-2">
        <button type="button" onClick={resetMeasurementCallouts} className={`${ACTION_BTN} mr-2`}>
          <Wand2 className="w-3 h-3" /> Reset fixed slots
        </button>
        <button type="button" onClick={add} className={ACTION_BTN}>
          <Plus className="w-3 h-3" /> Add callout
        </button>
      </div>
    </Section>
  );
};

interface CalloutRowProps {
  callout:     CallOut;
  onChange:    (next: CallOut) => void;
  onRemove:    () => void;
  onMoveUp:    () => void;
  onMoveDown:  () => void;
  disableUp:   boolean;
  disableDown: boolean;
}

const CalloutRow: React.FC<CalloutRowProps> = ({
  callout, onChange, onRemove, onMoveUp, onMoveDown, disableUp, disableDown,
}) => {
  const patch = <K extends keyof CallOut>(key: K, value: CallOut[K]): void => {
    const next = { ...callout, [key]: value };
    if (key === 'param' || key === 'value') {
      next.text = formatCalloutText(
        key === 'param' ? value as CallOut['param'] : next.param,
        key === 'value' ? value as number : next.value,
      );
    }
    onChange(next);
  };
  return (
    <div className="border border-fds-border-subtle rounded-lg p-3 grid grid-cols-12 gap-2">
      <Field label="id" className="col-span-3">
        <input type="text" aria-label="callout-id" value={callout.id}
          onChange={e => patch('id', e.target.value)} className={INPUT} />
      </Field>
      <Field label="time (s)" className="col-span-2">
        <input type="number" aria-label="callout-time" min={0} value={callout.time}
          onChange={e => patch('time', Number(e.target.value))} className={INPUT} />
      </Field>
      <Field label="duration (s)" className="col-span-2">
        <input type="number" aria-label="callout-duration" min={0} value={callout.duration}
          onChange={e => patch('duration', Number(e.target.value))} className={INPUT} />
      </Field>
      <Field label="param" className="col-span-2">
        <select aria-label="callout-param" value={callout.param}
          onChange={e => patch('param', e.target.value as CallOut['param'])} className={INPUT}>
          <option value="IAS">IAS</option>
          <option value="ALT">ALT</option>
          <option value="HDG">HDG</option>
        </select>
      </Field>
      <Field label="value" className="col-span-3">
        <input type="number" aria-label="callout-value" value={callout.value}
          onChange={e => patch('value', Number(e.target.value))} className={INPUT} />
      </Field>
      <Field label="audio" className="col-span-3">
        <select aria-label="callout-audio" value={callout.audio}
          onChange={e => patch('audio', e.target.value as CallOut['audio'])} className={INPUT}>
          <option value="chime">chime</option>
          <option value="voice">voice</option>
          <option value="none">none</option>
        </select>
      </Field>
      <Field label="text (display)" className="col-span-9">
        <input type="text" aria-label="callout-text" value={callout.text}
          onChange={e => patch('text', e.target.value)} className={INPUT} />
      </Field>
      <div className="col-span-12 flex items-center gap-2 pt-1">
        <button type="button" onClick={onMoveUp}   disabled={disableUp}   aria-label="move-callout-up"   title="Move up"   className={ACTION_BTN}>
          <ArrowUp className="w-3 h-3" />
        </button>
        <button type="button" onClick={onMoveDown} disabled={disableDown} aria-label="move-callout-down" title="Move down" className={ACTION_BTN}>
          <ArrowDown className="w-3 h-3" />
        </button>
        <button type="button" onClick={onRemove}   className={`${ACTION_BTN} text-fds-error`}>
          <Trash2 className="w-3 h-3" /> Remove
        </button>
      </div>
    </div>
  );
};

// ── Assessments tab ────────────────────────────────────────────────────────
//
// Per-row picker over ASSESSMENT_REGISTRY. The registry is iterated
// dynamically; this tab adds/removes/reorders assessment entries on a
// scenario so AssessmentOverlay can render them after the trial ends.

const TimelineTab: React.FC<{ draft: GeneratedScenario }> = ({ draft }) => {
  const events = useMemo(() => compileScenario(syncScenarioTiming(draft)), [draft]);
  const duration = Math.max(1, draft.task_duration);

  return (
    <Section title="Compiled timeline">
      <div className="space-y-4">
        <div className="border border-fds-border-subtle rounded-md p-3 bg-fds-surface">
          <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-fds-text-muted">
            <ListChecks className="w-3 h-3" /> Scenario window
          </div>
          <div className="relative h-12 mt-3 rounded bg-fds-surface-base border border-fds-border-subtle overflow-hidden">
            <div className="absolute inset-y-3 left-0 right-0 bg-fds-accent-tint border border-fds-accent/40" />
            {draft.callOuts.map(callout => {
              const left = clampPct((callout.time / duration) * 100);
              const width = clampPct((callout.duration / duration) * 100);
              return (
                <div
                  key={callout.id}
                  className="absolute top-1 bottom-1 rounded-sm bg-fds-accent border border-fds-accent text-black text-[10px] font-mono px-1 overflow-hidden"
                  style={{ left: `${left}%`, width: `${Math.max(width, 2)}%` }}
                  title={`${callout.id}: ${callout.param} ${callout.value}`}
                >
                  {callout.param}
                </div>
              );
            })}
          </div>
          <div className="flex justify-between mt-1 text-[10px] font-mono text-fds-text-muted">
            <span>0s</span>
            <span>{duration}s</span>
          </div>
        </div>

        <div className="border border-fds-border-subtle rounded-md overflow-hidden">
          <table className="w-full text-xs">
            <thead className="bg-fds-surface-raised text-fds-text-muted uppercase tracking-wider">
              <tr>
                <th className="text-left px-3 py-2">Time</th>
                <th className="text-left px-3 py-2">Target</th>
                <th className="text-left px-3 py-2">Action</th>
                <th className="text-left px-3 py-2">Value</th>
              </tr>
            </thead>
            <tbody>
              {events.map((event, index) => (
                <tr key={`${event.time}-${event.target}-${event.action}-${index}`} className="border-t border-fds-border-subtle">
                  <td className="px-3 py-2 font-mono">{event.time}s</td>
                  <td className="px-3 py-2 font-mono">{event.target}</td>
                  <td className="px-3 py-2 font-mono">{event.action}</td>
                  <td className="px-3 py-2 font-mono text-fds-text-muted">
                    {formatEventValue(event.value)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </Section>
  );
};

interface AssessmentsTabProps {
  assessments: AssessmentConfig[];
  onChange:    (next: AssessmentConfig[]) => void;
}

const AssessmentsTab: React.FC<AssessmentsTabProps> = ({ assessments, onChange }) => {
  const REGISTERED = Object.values(ASSESSMENT_REGISTRY);
  const selectedTypes = new Set(assessments.map(a => a.type));

  const updateAt = (idx: number, type: AssessmentType): void => {
    const copy = assessments.slice();
    copy[idx] = { type };
    onChange(copy);
  };
  const removeAt = (idx: number): void => {
    onChange(assessments.filter((_, i) => i !== idx));
  };
  const moveUp = (idx: number): void => {
    if (idx === 0) return;
    const copy = assessments.slice();
    [copy[idx - 1], copy[idx]] = [copy[idx], copy[idx - 1]];
    onChange(copy);
  };
  const moveDown = (idx: number): void => {
    if (idx === assessments.length - 1) return;
    const copy = assessments.slice();
    [copy[idx], copy[idx + 1]] = [copy[idx + 1], copy[idx]];
    onChange(copy);
  };
  const add = (): void => {
    // Default to NASA-TLX (the most common subjective workload measure);
    // researcher can switch the type via the dropdown.
    const next = REGISTERED.find(entry => !selectedTypes.has(entry.type))?.type ?? 'nasa-tlx';
    onChange([...assessments, { type: next }]);
  };
  const toggleType = (type: AssessmentType): void => {
    if (selectedTypes.has(type)) {
      onChange(assessments.filter(a => a.type !== type));
      return;
    }
    onChange([...assessments, { type }]);
  };

  return (
    <Section title="Post-task assessments">
      <p className="text-xs text-fds-text-muted mb-3">
        Subjective assessments rendered to the participant after the trial
        completes, in the order listed. Available types are sourced from{' '}
        <code className="font-mono">assessments/registry.ts</code>.
      </p>
      <div className="grid sm:grid-cols-2 gap-3">
        {REGISTERED.map(entry => {
          const selected = selectedTypes.has(entry.type);
          return (
            <label
              key={entry.type}
              className={`border rounded-lg p-3 cursor-pointer transition-colors ${
                selected
                  ? 'border-fds-accent bg-fds-accent-tint'
                  : 'border-fds-border-subtle bg-fds-surface hover:bg-fds-surface-raised'
              }`}
            >
              <div className="flex items-start gap-3">
                <input
                  type="checkbox"
                  aria-label={`assessment-card-${entry.type}`}
                  checked={selected}
                  onChange={() => toggleType(entry.type)}
                  className="mt-0.5 accent-fds-accent"
                />
                <div>
                  <div className="font-mono text-sm text-fds-text">{entry.label}</div>
                  <div className="text-xs text-fds-text-muted mt-1">{entry.description}</div>
                </div>
              </div>
            </label>
          );
        })}
      </div>
      {assessments.length === 0 && (
        <div className="text-xs text-fds-text-muted italic py-2">No assessments — click Add to attach one.</div>
      )}
      <div className="space-y-2">
        {assessments.length > 0 && (
          <div className="text-[10px] font-bold text-fds-text-muted uppercase tracking-wider pt-1">
            Selected order
          </div>
        )}
        {assessments.map((a, i) => {
          const entry = ASSESSMENT_REGISTRY[a.type];
          return (
            <div key={i} className="border border-fds-border-subtle rounded-lg p-3 grid grid-cols-12 gap-2 items-end">
              <Field label="type" className="col-span-4">
                <select aria-label="assessment-type" value={a.type}
                  onChange={e => updateAt(i, e.target.value as AssessmentType)} className={INPUT}>
                  {REGISTERED.map(e => (
                    <option key={e.type} value={e.type}>{e.label}</option>
                  ))}
                </select>
              </Field>
              <div className="col-span-5 text-xs text-fds-text-muted">
                {entry?.description ?? 'Unknown assessment type.'}
              </div>
              <div className="col-span-3 flex items-center gap-2 justify-end">
                <button type="button" onClick={() => moveUp(i)}   disabled={i === 0}                       aria-label="move-assessment-up"   title="Move up"   className={ACTION_BTN}>↑</button>
                <button type="button" onClick={() => moveDown(i)} disabled={i === assessments.length - 1} aria-label="move-assessment-down" title="Move down" className={ACTION_BTN}>↓</button>
                <button type="button" onClick={() => removeAt(i)} aria-label="remove-assessment"          title="Remove"                                       className={`${ACTION_BTN} text-fds-error`}>
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
      <div className="pt-2">
        <button type="button" onClick={add} className={ACTION_BTN}>
          <Plus className="w-3 h-3" /> Add assessment
        </button>
      </div>
    </Section>
  );
};

// ── Discriminated-union editor for primaryTask ───────────────────────────

interface PrimaryTaskFieldsProps {
  task:     GeneratedScenario['primaryTask'];
  onChange: (next: GeneratedScenario['primaryTask']) => void;
}

const PrimaryTaskFields: React.FC<PrimaryTaskFieldsProps> = ({ task, onChange }) => {
  if (!task) return null;
  if (task.kind === 'regulator') {
    return (
      <>
        <Field label="targetPitch (deg)">
          <input type="number" aria-label="targetPitch" value={task.targetPitch}
            onChange={e => onChange({ ...task, targetPitch: Number(e.target.value) })}
            className={INPUT} />
        </Field>
        <Field label="targetRoll (deg)">
          <input type="number" aria-label="targetRoll" value={task.targetRoll}
            onChange={e => onChange({ ...task, targetRoll: Number(e.target.value) })}
            className={INPUT} />
        </Field>
        <Field label="disturbancePreset">
          <select aria-label="disturbancePreset" value={task.disturbancePreset}
            onChange={e => onChange({ ...task, disturbancePreset: e.target.value as 'low' | 'high' })}
            className={INPUT}>
            <option value="low">low</option>
            <option value="high">high</option>
          </select>
        </Field>
        <Field label="disturbanceOnsetS (seconds)">
          <input type="number" aria-label="disturbanceOnsetS" value={task.disturbanceOnsetS}
            onChange={e => onChange({ ...task, disturbanceOnsetS: Number(e.target.value) })}
            className={INPUT} />
        </Field>
        <Field label="disturbanceSeed">
          <input type="number" aria-label="disturbanceSeed" value={task.disturbanceSeed}
            onChange={e => onChange({ ...task, disturbanceSeed: Number(e.target.value) })}
            className={INPUT} />
        </Field>
      </>
    );
  }
  if (task.kind === 'attitude-tracking') {
    return (
      <>
        <Field label="backgroundCondition">
          <select aria-label="backgroundCondition" value={task.backgroundCondition}
            onChange={e => onChange({ ...task, backgroundCondition: e.target.value as 'null' | 'coupled' | 'decoupled' })}
            className={INPUT}>
            <option value="null">null</option>
            <option value="coupled">coupled</option>
            <option value="decoupled">decoupled</option>
          </select>
        </Field>
        <Field label="plantGain">
          <input type="number" aria-label="plantGain" step="0.1" value={task.plantGain}
            onChange={e => onChange({ ...task, plantGain: Number(e.target.value) })}
            className={INPUT} />
        </Field>
        <Field label="targetAmplitudePitch (deg)">
          <input type="number" aria-label="targetAmplitudePitch" value={task.targetAmplitudePitch}
            onChange={e => onChange({ ...task, targetAmplitudePitch: Number(e.target.value) })}
            className={INPUT} />
        </Field>
        <Field label="targetAmplitudeRoll (deg)">
          <input type="number" aria-label="targetAmplitudeRoll" value={task.targetAmplitudeRoll}
            onChange={e => onChange({ ...task, targetAmplitudeRoll: Number(e.target.value) })}
            className={INPUT} />
        </Field>
        <Field label="targetPeriodS (seconds)">
          <input type="number" aria-label="targetPeriodS" value={task.targetPeriodS}
            onChange={e => onChange({ ...task, targetPeriodS: Number(e.target.value) })}
            className={INPUT} />
        </Field>
      </>
    );
  }
  // precision-acquisition
  return (
    <>
      <Field label="targetPitch (deg)">
        <input type="number" aria-label="targetPitch" value={task.targetPitch}
          onChange={e => onChange({ ...task, targetPitch: Number(e.target.value) })}
          className={INPUT} />
      </Field>
      <Field label="targetRoll (deg)">
        <input type="number" aria-label="targetRoll" value={task.targetRoll}
          onChange={e => onChange({ ...task, targetRoll: Number(e.target.value) })}
          className={INPUT} />
      </Field>
      <Field label="holdToleranceDeg">
        <input type="number" aria-label="holdToleranceDeg" value={task.holdToleranceDeg}
          onChange={e => onChange({ ...task, holdToleranceDeg: Number(e.target.value) })}
          className={INPUT} />
      </Field>
      <Field label="holdDurationS (seconds)">
        <input type="number" aria-label="holdDurationS" value={task.holdDurationS}
          onChange={e => onChange({ ...task, holdDurationS: Number(e.target.value) })}
          className={INPUT} />
      </Field>
    </>
  );
};

const INPUT =
  'w-full px-3 py-1.5 rounded-md border border-fds-border-subtle bg-fds-surface-base text-sm font-mono text-fds-text focus:border-fds-accent focus:outline-none';

const Field: React.FC<{ label: string; className?: string; children: React.ReactNode }> = ({ label, className, children }) => (
  <label className={`flex flex-col gap-1 ${className ?? ''}`}>
    <span className="text-[10px] font-bold text-fds-text-muted uppercase tracking-wider">{label}</span>
    {children}
  </label>
);

const Section: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <fieldset className="border border-fds-border-subtle rounded-xl p-4 space-y-3">
    <legend className="px-2 text-xs font-bold text-fds-text-secondary uppercase tracking-wider">{title}</legend>
    {children}
  </fieldset>
);

// ── Helpers ────────────────────────────────────────────────────────────────

function tryParseEvents(json: string): ScenarioEvent[] | null {
  try {
    return parseScenarioEventsJson(json);
  } catch {
    return null;
  }
}

function buildDefaultMeasurementCallouts(): CallOut[] {
  const params = ['IAS', 'ALT', 'HDG'] as const;
  return DEFAULT_CALLOUT_SLOTS.map((slot, index) => {
    const param = params[index];
    const value = defaultValueForParam(param);
    return {
      id: `slot-${index + 1}-${param.toLowerCase()}`,
      time: slot.onsetS,
      duration: slot.responseWindowS,
      text: formatCalloutText(param, value),
      audio: 'voice',
      param,
      value,
    };
  });
}

function defaultValueForParam(param: CallOut['param']): number {
  if (param === 'IAS') return 250;
  if (param === 'ALT') return 11000;
  if (param === 'HDG') return 180;
  return 0;
}

function formatCalloutText(param: CallOut['param'], value: number): string {
  return `SET ${param}: ${value}`;
}

function syncScenarioTiming(scenario: GeneratedScenario): GeneratedScenario {
  const synced: GeneratedScenario = {
    ...scenario,
    disturbance: {
      ...scenario.disturbance,
      trialDurationS: scenario.task_duration,
    },
  };

  if (synced.primaryTask?.kind === 'regulator') {
    synced.disturbance = {
      ...synced.disturbance,
      preset: synced.primaryTask.disturbancePreset,
      startTime: synced.primaryTask.disturbanceOnsetS,
      trialDurationS: synced.task_duration,
    };
  }

  return synced;
}

function clampPct(value: number): number {
  return Math.max(0, Math.min(100, value));
}

function formatEventValue(value: unknown): string {
  if (value === undefined) return '';
  if (value === null) return 'null';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return JSON.stringify(value);
}

function parseScenarioEventsJson(json: string): ScenarioEvent[] {
  const parsed = JSON.parse(json) as unknown;
  if (!Array.isArray(parsed)) throw new Error('events must be a JSON array');
  return parsed as ScenarioEvent[];
}

