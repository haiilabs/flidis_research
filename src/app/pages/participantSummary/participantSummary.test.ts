import { describe, expect, it } from 'vitest';
import {
  bucketByModalityLoad,
  countSessionExecutions,
  comparisonSeriesFor,
  buildAssessmentRows,
  deriveParticipantSummary,
} from './participantSummary';
import type { PerSessionInputs, SessionExecutionCounts } from './types';
import type { PatternLogEntryRow, SessionRow } from '../../utils/db';

function emptyCounts(): SessionExecutionCounts {
  return { commits: 0, cancelled: 0, incomplete: 0, total: 0, commitDurationsMs: [] };
}

function session(
  id: string,
  interactionStyle: SessionRow['params']['interactionStyle'],
  disturbancePreset: 'low' | 'high',
  createdAtIso: string,
): SessionRow {
  return {
    id,
    createdAt: new Date(createdAtIso),
    params: {
      sessionType: 'experiment',
      interactionStyle,
      scenarioName: `scn-${id}`,
      participantId: 'P01',
      disturbancePreset,
    },
    summary: { endedAt: new Date(createdAtIso), durationS: 240, outcome: 'completed' },
  };
}

function input(s: SessionRow): PerSessionInputs {
  return { session: s, counts: emptyCounts(), assessments: [] };
}

describe('bucketByModalityLoad', () => {
  it('returns one row per distinct modality in registry order with low/high cells populated', () => {
    const inputs: PerSessionInputs[] = [
      input(session('s1', 'keypad',          'low',  '2026-05-20T10:00:00Z')),
      input(session('s2', 'keypad',          'high', '2026-05-20T10:30:00Z')),
      input(session('s3', 'physical-keypad', 'low',  '2026-05-20T11:00:00Z')),
      input(session('s4', 'physical-keypad', 'high', '2026-05-20T11:30:00Z')),
      input(session('s5', 'hands-free',      'low',  '2026-05-20T12:00:00Z')),
      input(session('s6', 'hands-free',      'high', '2026-05-20T12:30:00Z')),
    ];

    const matrix = bucketByModalityLoad(inputs);

    expect(matrix.map(row => row.interactionStyle)).toEqual([
      'keypad', 'hands-free', 'physical-keypad',
    ]);
    expect(matrix.find(r => r.interactionStyle === 'keypad')?.cells[0].session?.id).toBe('s1');
    expect(matrix.find(r => r.interactionStyle === 'keypad')?.cells[1].session?.id).toBe('s2');
    expect(matrix.find(r => r.interactionStyle === 'physical-keypad')?.cells[0].session?.id).toBe('s3');
    expect(matrix.find(r => r.interactionStyle === 'physical-keypad')?.cells[1].session?.id).toBe('s4');
    expect(matrix.find(r => r.interactionStyle === 'hands-free')?.cells[0].session?.id).toBe('s5');
    expect(matrix.find(r => r.interactionStyle === 'hands-free')?.cells[1].session?.id).toBe('s6');
  });

  it('excludes baseline sessions from per-modality grouping (no modality pollution)', () => {
    // Baselines are primary-task-only; the runner renders touch.keypad as an
    // inert default, so a baseline carries interactionStyle 'keypad'. It must NOT
    // be folded into the keypad modality cell.
    const baseline: SessionRow = {
      id: 'b1',
      createdAt: new Date('2026-05-20T09:00:00Z'),
      params: {
        sessionType: 'baseline',
        interactionStyle: 'keypad',
        scenarioName: 'baseline-low',
        participantId: 'P01',
        disturbancePreset: 'low',
      },
      summary: { endedAt: new Date('2026-05-20T09:00:00Z'), durationS: 240, outcome: 'completed' },
    };
    // A lone baseline produces NO modality row at all.
    expect(bucketByModalityLoad([input(baseline)])).toEqual([]);

    // Mixed with a real keypad-low session, the keypad-low cell holds only the
    // experiment session — the baseline does not pollute it.
    const keypadLow = session('s1', 'keypad', 'low', '2026-05-20T10:00:00Z');
    const matrix = bucketByModalityLoad([input(baseline), input(keypadLow)]);
    const keypad = matrix.find(r => r.interactionStyle === 'keypad');
    expect(keypad?.cells[0].session?.id).toBe('s1');
    expect(matrix.some(r => (r.interactionStyle as string) === 'baseline')).toBe(false);
  });

  it('reports null session and zero counts in cells that have no matching session', () => {
    const inputs = [input(session('s1', 'keypad', 'low', '2026-05-20T10:00:00Z'))];
    const matrix = bucketByModalityLoad(inputs);
    const keypad = matrix.find(row => row.interactionStyle === 'keypad');
    expect(keypad?.cells[0].session?.id).toBe('s1');
    expect(keypad?.cells[1].session).toBeNull();
    expect(keypad?.cells[1].counts.total).toBe(0);
  });

  it('keeps additional sessions for a cell as extras, most-recent first', () => {
    const s1 = session('s1', 'keypad', 'low', '2026-05-20T10:00:00Z');
    const s2 = session('s2', 'keypad', 'low', '2026-05-20T11:00:00Z');
    const matrix = bucketByModalityLoad([input(s1), input(s2)]);
    const cell = matrix.find(r => r.interactionStyle === 'keypad')!.cells[0];
    expect(cell.session?.id).toBe('s2');                  // most recent first
    expect(cell.extras.map(e => e.id)).toEqual(['s1']);
  });
});

function row(
  executionId: string, kind: string, t: number, extra: Record<string, unknown> = {},
): PatternLogEntryRow {
  return {
    sessionId: 's1', executionId, patternId: 'touch.keypad', kind, t,
    entry: { t, kind, executionId, ...extra },
  } as PatternLogEntryRow;
}

describe('countSessionExecutions', () => {
  it('tallies commits / cancelled / incomplete / total and collects commit durations', () => {
    const rows: PatternLogEntryRow[] = [
      // commit, 2000 ms
      row('a', 'execution_start',  0),
      row('a', 'execution_commit', 2, { payload: {}, durationMs: 2000 }),
      // cancelled (dismiss)
      row('b', 'execution_start',  5),
      row('b', 'execution_dismiss', 6, { durationMs: 1000 }),
      // cancelled (abort)
      row('c', 'execution_start',  10),
      row('c', 'execution_abort',  11, { reason: 'validation_error', durationMs: 1000 }),
      // incomplete
      row('d', 'execution_start',  15),
      row('d', 'execution_incomplete', 20, { durationMs: 5000 }),
    ];

    const counts = countSessionExecutions(rows);
    expect(counts.commits).toBe(1);
    expect(counts.cancelled).toBe(2);
    expect(counts.incomplete).toBe(1);
    expect(counts.total).toBe(4);
    expect(counts.commitDurationsMs).toEqual([2000]);
  });
});

describe('comparisonSeriesFor', () => {
  it('emits one ComparisonPoint per (modality, load) cell, value pulled from the metric', () => {
    const inputs: PerSessionInputs[] = [
      {
        session: { ...session('s1', 'keypad', 'low', '2026-05-20T10:00:00Z'),
          summary: { endedAt: new Date('2026-05-20T10:04:00Z'), durationS: 240, outcome: 'completed', rmseMean: 0.82 } },
        counts: emptyCounts(),
        assessments: [],
      },
      {
        session: { ...session('s2', 'keypad', 'high', '2026-05-20T10:05:00Z'),
          summary: { endedAt: new Date('2026-05-20T10:09:00Z'), durationS: 240, outcome: 'completed', rmseMean: 1.21 } },
        counts: emptyCounts(),
        assessments: [],
      },
    ];
    const matrix = bucketByModalityLoad(inputs);
    const points = comparisonSeriesFor(matrix, 'rmseMean');
    expect(points).toHaveLength(2);
    expect(points[0]).toMatchObject({ interactionStyle: 'keypad', load: 'low',  value: 0.82, sessionId: 's1' });
    expect(points[1]).toMatchObject({ interactionStyle: 'keypad', load: 'high', value: 1.21, sessionId: 's2' });
  });

  it('reports null value when the cell has no session', () => {
    const inputs = [input(session('s1', 'keypad', 'low', '2026-05-20T10:00:00Z'))];
    const matrix = bucketByModalityLoad(inputs);
    const points = comparisonSeriesFor(matrix, 'rmseMean');
    expect(points.find(p => p.load === 'high')).toMatchObject({ value: null, sessionId: null });
  });

  it('computes commit rate from execution counts', () => {
    const s1 = session('s1', 'keypad', 'low', '2026-05-20T10:00:00Z');
    const inputs: PerSessionInputs[] = [{
      session: s1,
      counts: { commits: 3, cancelled: 1, incomplete: 0, total: 4, commitDurationsMs: [1000, 2000, 3000] },
      assessments: [],
    }];
    const matrix = bucketByModalityLoad(inputs);
    const points = comparisonSeriesFor(matrix, 'commitRate');
    expect(points.find(p => p.load === 'low')?.value).toBeCloseTo(0.75);
  });
});

describe('buildAssessmentRows', () => {
  it('shapes one row per session with NASA-TLX subscales + overall and FLIDIS Likerts', () => {
    const s1 = session('s1', 'keypad', 'low', '2026-05-20T10:00:00Z');
    const inputs: PerSessionInputs[] = [{
      session: s1,
      counts: emptyCounts(),
      assessments: [
        {
          assessmentType: 'nasa-tlx',
          completedAt: '2026-05-20T10:05:00Z',
          durationMs: 30_000,
          response: {
            mentalDemand: 6, physicalDemand: 3, temporalDemand: 5,
            performance: 4, effort: 6, frustration: 5,
          },
        },
        {
          assessmentType: 'flidis-usability',
          completedAt: '2026-05-20T10:06:00Z',
          durationMs: 20_000,
          response: {
            overallEase: 4, confidence: 4, useWhileFlying: 3,
            errorRecovery: 4, perceivedSpeed: 4,
            likedFeatures: '', dislikedFeatures: '',
          },
        },
      ],
    }];
    const rows = buildAssessmentRows(inputs);
    expect(rows).toHaveLength(1);
    expect(rows[0].tlxOverall).toBeCloseTo((6+3+5+4+6+5)/6);
    expect(rows[0].flidisEase).toBe(4);
    expect(rows[0].load).toBe('low');
    expect(rows[0].interactionStyle).toBe('keypad');
  });
});

describe('deriveParticipantSummary', () => {
  it('computes counts, date range, and composes matrix + rows in one pass', () => {
    const s1 = session('s1', 'keypad', 'low',  '2026-05-20T10:00:00Z');
    const s2 = session('s2', 'keypad', 'high', '2026-05-21T10:00:00Z');
    s2.summary = { endedAt: new Date('2026-05-21T10:04:00Z'), durationS: 240, outcome: 'abandoned' };
    const data = deriveParticipantSummary({
      participantKey: 'P01',
      label: 'P01',
      inputs: [input(s1), input(s2)],
    });
    expect(data.totalSessions).toBe(2);
    expect(data.completedSessions).toBe(1);
    expect(data.abandonedSessions).toBe(1);
    expect(data.orphanedSessions).toBe(0);
    expect(data.dateRange?.first.toISOString()).toBe('2026-05-20T10:00:00.000Z');
    expect(data.dateRange?.last .toISOString()).toBe('2026-05-21T10:00:00.000Z');
    expect(data.matrix).toHaveLength(1);
    expect(data.matrix[0].cells[0].session?.id).toBe('s1');
    expect(data.matrix[0].cells[1].session?.id).toBe('s2');
  });
});
