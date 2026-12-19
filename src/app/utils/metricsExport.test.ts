/**
 * Tests for the /results CSV / JSON export serialisers and the shared
 * attachObservedRatios helper they ride on. View-layer download
 * plumbing (Blob / <a download>) lives in ResultsPage and is exercised
 * separately.
 */

import { describe, expect, it } from 'vitest';
import {
  attachObservedRatios,
  type ExecutionHeader,
  type AttributionLink,
} from './metrics';
import {
  toCsv,
  toTimelineCsv,
  toJson,
  buildJsonPayload,
  exportFilename,
  timelineExportFilename,
  toCohortCsv,
  cohortExportFilename,
  COHORT_COLUMNS,
  type MetricsExportInput,
} from './metricsExport';
import type { AssessmentResult } from '../assessments/types';
import { annotateLinks } from './flidisPredictor';
import type { SessionRow } from './db';

function header(opts: {
  executionId: string;
  patternId:   string;
  sessionId?:  string;
  startedAt:   number;
  endedAt:     number | null;
  durationMs?: number | null;
}): ExecutionHeader {
  return {
    executionId:  opts.executionId,
    patternId:    opts.patternId,
    sessionId:    opts.sessionId ?? 'sess-1',
    startedAt:    opts.startedAt,
    endedAt:      opts.endedAt,
    durationMs:   opts.durationMs
                  ?? (opts.endedAt === null ? null : (opts.endedAt - opts.startedAt) * 1000),
    terminalKind: opts.endedAt === null ? null : 'execution_commit',
    payload:      null,
    abortReason:  null,
  };
}

function link(opts: {
  primary:   string;
  secondary: string;
  primaryEid?:   string;
  secondaryEid?: string;
  overlapMs?:    number;
}): AttributionLink {
  return {
    primaryExecutionId:   opts.primaryEid   ?? `${opts.primary}-pe`,
    primaryPatternId:     opts.primary,
    secondaryExecutionId: opts.secondaryEid ?? `${opts.secondary}-se`,
    secondaryPatternId:   opts.secondary,
    overlapStartedAt:     0,
    overlapEndedAt:       1,
    overlapMs:            opts.overlapMs ?? 1000,
  };
}

describe('attachObservedRatios', () => {
  it('computes durationRatio against per-secondary-pattern median across all terminated secondaries', () => {
    const headers: ExecutionHeader[] = [
      // Three keypad commits: 1000, 2000, 5000 ms → median = 2000.
      header({ executionId: 'k1', patternId: 'touch.keypad', startedAt: 0,  endedAt: 1 }),
      header({ executionId: 'k2', patternId: 'touch.keypad', startedAt: 5,  endedAt: 7 }),
      header({ executionId: 'k3', patternId: 'touch.keypad', startedAt: 10, endedAt: 15 }),
      // One regulator window — should be ignored when computing keypad's median.
      header({ executionId: 'reg', patternId: 'physical.joystick.regulator', startedAt: 0, endedAt: 60 }),
    ];
    const links: AttributionLink[] = [
      link({ primary: 'physical.joystick.regulator', secondary: 'touch.keypad', secondaryEid: 'k1' }),
      link({ primary: 'physical.joystick.regulator', secondary: 'touch.keypad', secondaryEid: 'k3' }),
    ];
    const observed = attachObservedRatios(links, headers);
    expect(observed[0].durationMs).toBe(1000);
    expect(observed[0].medianForPattern).toBe(2000);
    expect(observed[0].durationRatio).toBeCloseTo(0.5);   // 1000 / 2000
    expect(observed[1].durationMs).toBe(5000);
    expect(observed[1].durationRatio).toBeCloseTo(2.5);   // 5000 / 2000
  });

  it('returns null ratio when no median is available (single pattern, header missing, etc.)', () => {
    const headers: ExecutionHeader[] = [
      header({ executionId: 'reg', patternId: 'physical.joystick.regulator', startedAt: 0, endedAt: 60 }),
      header({ executionId: 'k1', patternId: 'touch.keypad', startedAt: 0, endedAt: 2 }),
    ];
    // Link referencing a secondary execution NOT in headers → null duration/ratio.
    const links: AttributionLink[] = [
      link({ primary: 'physical.joystick.regulator', secondary: 'touch.keypad', secondaryEid: 'ghost-execution' }),
    ];
    const observed = attachObservedRatios(links, headers);
    expect(observed[0].durationMs).toBeNull();
    expect(observed[0].durationRatio).toBeNull();
  });

  it('ignores continuous-kind headers when computing medians (medians are secondary-only)', () => {
    const headers: ExecutionHeader[] = [
      // Continuous windows that would skew the median if not filtered out:
      header({ executionId: 'reg1', patternId: 'physical.joystick.regulator', startedAt: 0,  endedAt: 60 }),
      header({ executionId: 'reg2', patternId: 'physical.joystick.regulator', startedAt: 0,  endedAt: 120 }),
      // Secondary durations.
      header({ executionId: 'k1', patternId: 'touch.keypad', startedAt: 0, endedAt: 1 }),
      header({ executionId: 'k2', patternId: 'touch.keypad', startedAt: 0, endedAt: 3 }),
    ];
    const links: AttributionLink[] = [
      link({ primary: 'physical.joystick.regulator', secondary: 'touch.keypad', secondaryEid: 'k1' }),
    ];
    const observed = attachObservedRatios(links, headers);
    // Keypad-only median over [1000, 3000] = 2000; ratio for k1 = 1000/2000 = 0.5.
    expect(observed[0].medianForPattern).toBe(2000);
    expect(observed[0].durationRatio).toBeCloseTo(0.5);
  });
});

describe('toCsv', () => {
  function makeInput(): MetricsExportInput {
    const headers: ExecutionHeader[] = [
      header({ executionId: 'reg', patternId: 'physical.joystick.regulator', startedAt: 0, endedAt: 60 }),
      header({ executionId: 'k1', patternId: 'touch.keypad', startedAt: 5, endedAt: 7 }),
      header({ executionId: 'k2', patternId: 'touch.keypad', startedAt: 20, endedAt: 24 }),
    ];
    const baseLinks: AttributionLink[] = [
      link({ primary: 'physical.joystick.regulator', secondary: 'touch.keypad',
             primaryEid: 'reg', secondaryEid: 'k1', overlapMs: 2000 }),
      link({ primary: 'physical.joystick.regulator', secondary: 'touch.keypad',
             primaryEid: 'reg', secondaryEid: 'k2', overlapMs: 4000 }),
    ];
    return {
      filter:         'sess-1',
      headers,
      annotatedLinks: annotateLinks(baseLinks),
      summaries:      [],
      exportedAt:     '2026-05-19T00:00:00.000Z',
    };
  }

  it('starts with the canonical header row in the documented order', () => {
    const csv = toCsv(makeInput());
    const lines = csv.split('\n');
    expect(lines[0]).toBe([
      'sessionId',
      'primaryExecutionId',
      'primaryPatternId',
      'secondaryExecutionId',
      'secondaryPatternId',
      'overlapStartedAt',
      'overlapEndedAt',
      'overlapMs',
      'predictedInterference',
      'secondaryDurationMs',
      'secondaryDurationRatio',
    ].join(','));
  });

  it('writes one CSV row per attribution link', () => {
    const csv = toCsv(makeInput());
    const lines = csv.split('\n').filter(l => l.length > 0);
    // 1 header + 2 data rows.
    expect(lines).toHaveLength(3);
  });

  it('embeds the sessionId looked up via the primary execution header', () => {
    const csv = toCsv(makeInput());
    const dataRow = csv.split('\n')[1];
    expect(dataRow.startsWith('sess-1,reg,physical.joystick.regulator')).toBe(true);
  });

  it('formats numeric cells as bare numbers and leaves missing ratios empty', () => {
    const inputWithMissing: MetricsExportInput = {
      filter:         'sess-1',
      headers: [
        header({ executionId: 'reg', patternId: 'physical.joystick.regulator', startedAt: 0, endedAt: 60 }),
        // No secondary headers at all → median undefined for any secondary patternId.
      ],
      annotatedLinks: annotateLinks([
        link({ primary: 'physical.joystick.regulator', secondary: 'touch.keypad',
               primaryEid: 'reg', secondaryEid: 'ghost-k', overlapMs: 1000 }),
      ]),
      summaries: [],
    };
    const csv = toCsv(inputWithMissing);
    const row = csv.split('\n')[1];
    // Last two cells (secondaryDurationMs, secondaryDurationRatio) are empty.
    expect(row.endsWith(',,')).toBe(true);
  });
});

describe('toTimelineCsv', () => {
  it('writes one row per execution header with terminal outcome fields', () => {
    const csv = toTimelineCsv([
      header({ executionId: 'k1', patternId: 'touch.keypad', startedAt: 1, endedAt: 3 }),
      {
        ...header({ executionId: 'k2', patternId: 'touch.keypad', startedAt: 4, endedAt: 5 }),
        terminalKind: 'execution_abort',
        abortReason: 'timeout',
      },
      header({ executionId: 'open', patternId: 'voice.ptt', startedAt: 8, endedAt: null }),
    ]);
    const lines = csv.split('\n').filter(Boolean);
    expect(lines[0]).toBe([
      'sessionId',
      'patternId',
      'executionId',
      'startedAt',
      'endedAt',
      'durationMs',
      'terminalKind',
      'outcome',
    ].join(','));
    expect(lines[1]).toBe('sess-1,touch.keypad,k1,1,3,2000,execution_commit,commit');
    expect(lines[2]).toBe('sess-1,touch.keypad,k2,4,5,1000,execution_abort,abort:timeout');
    expect(lines[3]).toBe('sess-1,voice.ptt,open,8,,,,open');
  });
});

describe('toJson + buildJsonPayload', () => {
  it('wraps annotated links + summaries in the documented envelope', () => {
    const input: MetricsExportInput = {
      filter:        'all',
      headers:       [],
      annotatedLinks: [],
      summaries:      [],
      exportedAt:    '2026-05-19T12:00:00.000Z',
      matrixVersion: 'wickens-2008',
    };
    const payload = buildJsonPayload(input);
    expect(payload.filter).toBe('all');
    expect(payload.exportedAt).toBe('2026-05-19T12:00:00.000Z');
    expect(payload.matrixVersion).toBe('wickens-2008');
    expect(payload.annotatedLinks).toEqual([]);
    expect(payload.patternSummaries).toEqual([]);
  });

  it('defaults matrixVersion to flidis-owned when not supplied', () => {
    const payload = buildJsonPayload({
      filter:        'all',
      headers:       [],
      annotatedLinks: [],
      summaries:      [],
      exportedAt:    '2026-05-19T12:00:00.000Z',
    });
    expect(payload.matrixVersion).toBe('flidis-owned');
  });

  it('attaches observed durations + ratios to each annotated link', () => {
    const headers: ExecutionHeader[] = [
      header({ executionId: 'k1', patternId: 'touch.keypad', startedAt: 0, endedAt: 1 }),
      header({ executionId: 'k2', patternId: 'touch.keypad', startedAt: 0, endedAt: 3 }),
    ];
    const input: MetricsExportInput = {
      filter:         'sess-1',
      headers,
      annotatedLinks: annotateLinks([
        link({ primary: 'physical.joystick.regulator', secondary: 'touch.keypad', secondaryEid: 'k1' }),
      ]),
      summaries:      [],
      exportedAt:     '2026-05-19T00:00:00.000Z',
    };
    const payload = buildJsonPayload(input);
    expect(payload.annotatedLinks[0].secondaryDurationMs).toBe(1000);
    expect(payload.annotatedLinks[0].secondaryDurationRatio).toBeCloseTo(0.5);
    expect(payload.annotatedLinks[0].predictedInterference).toBeGreaterThan(0);
  });

  it('toJson() returns valid JSON that round-trips back to buildJsonPayload\'s shape', () => {
    const input: MetricsExportInput = {
      filter:         'all',
      headers:        [],
      annotatedLinks: [],
      summaries:      [],
      exportedAt:     '2026-05-19T00:00:00.000Z',
    };
    const parsed = JSON.parse(toJson(input));
    expect(parsed).toEqual(buildJsonPayload(input));
  });
});

describe('exportFilename', () => {
  it('embeds filter + date + format', () => {
    const fn = exportFilename('sess-42', 'csv', new Date('2026-05-19T12:34:56Z'));
    expect(fn).toBe('flidis-metrics-sess-42-2026-05-19.csv');
  });

  it('uses "all" verbatim for unfiltered exports', () => {
    expect(exportFilename('all', 'json', new Date('2026-01-01T00:00:00Z'))).toBe('flidis-metrics-all-2026-01-01.json');
  });

  it('sanitises filesystem-unfriendly characters in sessionId-style filters', () => {
    expect(exportFilename('weird/session id', 'csv', new Date('2026-05-19T00:00:00Z')))
      .toBe('flidis-metrics-weird_session_id-2026-05-19.csv');
  });

  it('builds timeline CSV filenames', () => {
    expect(timelineExportFilename('sess-42', new Date('2026-05-19T00:00:00Z')))
      .toBe('flidis-timeline-sess-42-2026-05-19.csv');
  });

  it('builds cohort CSV filenames', () => {
    expect(cohortExportFilename('all', new Date('2026-05-22T00:00:00Z')))
      .toBe('flidis-cohort-all-2026-05-22.csv');
    expect(cohortExportFilename('sess-42', new Date('2026-05-22T00:00:00Z')))
      .toBe('flidis-cohort-sess-42-2026-05-22.csv');
  });
});

describe('toCohortCsv', () => {
  function session(id: string, overrides: Partial<SessionRow> = {}): SessionRow {
    return {
      id,
      createdAt: new Date('2026-05-22T10:00:00Z'),
      params: {
        participantId:    'P09',
        sessionType:      'experiment',
        interactionStyle: 'keypad',
        scenarioId:       'sc-1',
        scenarioName:     'Measurement A',
        primaryTaskId:    'regulator',
        disturbancePreset: 'low',
      },
      summary: {
        endedAt:            new Date('2026-05-22T10:04:00Z'),
        durationS:          240,
        rmseMean:           2.4,
        nrmseFinal:         0.027,
        controlEffortTotal: 12.6,
        ecsFinal:           0.4,
        ecsDcSum:           5.1,
        ecsCeSum:           12.6,
        disturbanceOnsetT:  4,
        outcome:            'completed',
      },
      ...overrides,
    };
  }

  it('emits one row per session in ascending createdAt order with the fixed column list', () => {
    const older = session('sess-A', { createdAt: new Date('2026-05-22T09:00:00Z') });
    const newer = session('sess-B', { createdAt: new Date('2026-05-22T11:00:00Z') });
    const csv = toCohortCsv({
      sessions: [newer, older],
      assessmentsBySession: new Map(),
    });
    const lines = csv.trim().split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain('sessionId,participantId');
    expect(lines[0]).toContain('nasaTlxOverall');
    expect(lines[0]).toContain('usabilityOverallEase');
    // McRuer columns (ADR 0023) + legacy.
    expect(lines[0]).toContain('stickRms');
    expect(lines[0]).toContain('ccf,ccfCorrective,drr');
    expect(lines[0]).toContain('controlEffortTotal_legacy');
    expect(lines[1]).toMatch(/^sess-A/);
    expect(lines[2]).toMatch(/^sess-B/);
  });

  it('blanks the interactionStyle column for baseline sessions (modality-agnostic)', () => {
    const baseline = session('base-1', {
      params: {
        participantId:    'P09',
        sessionType:      'baseline',
        interactionStyle: 'keypad', // render artifact — must not be exported as the modality
        scenarioId:       'b-low',
        scenarioName:     'Baseline low',
        primaryTaskId:    'regulator',
        disturbancePreset: 'low',
      },
    });
    const csv = toCohortCsv({ sessions: [baseline], assessmentsBySession: new Map() });
    const [header, row] = csv.trim().split('\n');
    const cols = header.split(',');
    const cells = row.split(',');
    expect(cells[cols.indexOf('sessionType')]).toBe('baseline');
    expect(cells[cols.indexOf('interactionStyle')]).toBe('');
  });

  it('exports the controlPanelSide covariate (and blanks it for legacy sessions that lack it)', () => {
    const left = session('left-1', {
      params: {
        participantId:    'P09',
        sessionType:      'experiment',
        interactionStyle: 'keypad',
        controlPanelSide: 'left',
        scenarioId:       'sc-1',
        scenarioName:     'Measurement A',
        primaryTaskId:    'regulator',
        disturbancePreset: 'low',
      },
    });
    // `session('legacy')` omits controlPanelSide → absent ⇒ empty cell.
    const csv = toCohortCsv({ sessions: [left, session('legacy')], assessmentsBySession: new Map() });
    const lines = csv.trim().split('\n');
    const cols = lines[0].split(',');
    const sideIdx = cols.indexOf('controlPanelSide');
    expect(sideIdx).toBeGreaterThan(-1);
    expect(lines[1].split(',')[sideIdx]).toBe('left');
    expect(lines[2].split(',')[sideIdx]).toBe('');
  });

  it('emits per-session CCF / DRR from the spectral map', () => {
    const s = session('s1');
    const csv = toCohortCsv({
      sessions: [s],
      assessmentsBySession: new Map(),
      spectralBySession: new Map([['s1', { ccf: 0.82, ccfCorrective: 0.77, drr: 0.64 }]]),
    });
    const dataRow = csv.trim().split('\n')[1];
    expect(dataRow).toContain('0.82');
    expect(dataRow).toContain('0.77');
    expect(dataRow).toContain('0.64');
  });

  it('joins NASA-TLX subscales and computes the raw-TLX overall', () => {
    const s = session('s1');
    const csv = toCohortCsv({
      sessions: [s],
      assessmentsBySession: new Map([['s1', [
        {
          assessmentType: 'nasa-tlx',
          completedAt:    '2026-05-22T10:05:00Z',
          durationMs:     45_000,
          response: {
            mentalDemand: 60, physicalDemand: 30, temporalDemand: 50,
            performance:  40, effort:         55, frustration:    25,
          },
        },
      ]]]),
    });
    const dataRow = csv.trim().split('\n')[1];
    expect(dataRow).toContain(',60,30,50,40,55,25,');
    // overall = mean(60,30,50,40,55,25) = 43.333...
    expect(dataRow).toContain(',43.333333333333336,');
    expect(dataRow).toContain('2026-05-22T10:05:00Z');
    expect(dataRow).toContain(',45000,');
  });

  it('joins FLIDIS usability scores and quotes free-text fields containing commas', () => {
    const s = session('s1');
    const csv = toCohortCsv({
      sessions: [s],
      assessmentsBySession: new Map([['s1', [
        {
          assessmentType: 'flidis-usability',
          completedAt:    '2026-05-22T10:06:00Z',
          durationMs:     30_000,
          response: {
            overallEase:    1,
            confidence:     2,
            useWhileFlying: 4,
            errorRecovery:  3,
            perceivedSpeed: 2,
            likedFeatures:   'easy to confirm, low effort',
            dislikedFeatures: 'hard to use while flying',
          },
        },
      ]]]),
    });
    const dataRow = csv.trim().split('\n')[1];
    // overallEase, confidence, useWhileFlying, errorRecovery, perceivedSpeed
    expect(dataRow).toContain(',1,2,4,3,2,');
    expect(dataRow).toContain('"easy to confirm, low effort"');
  });

  it('emits empty fields (never the strings "null" or "undefined") for missing assessments and summary keys', () => {
    const s = session('s1', { summary: undefined });
    const csv = toCohortCsv({
      sessions: [s],
      assessmentsBySession: new Map(),
    });
    const dataRow = csv.trim().split('\n')[1];
    expect(dataRow).not.toContain('null');
    expect(dataRow).not.toContain('undefined');
    expect(dataRow).not.toContain('NaN');
  });

  it('includes execution counts when an executionsBySession map is provided', () => {
    const s = session('s1');
    const csv = toCohortCsv({
      sessions: [s],
      assessmentsBySession: new Map(),
      executionsBySession: new Map([['s1', [
        { executionId: 'e1', patternId: 'touch.keypad', sessionId: 's1',
          startedAt: 0, endedAt: 1, durationMs: 1000,
          terminalKind: 'execution_commit', payload: {}, abortReason: null },
        { executionId: 'e2', patternId: 'touch.keypad', sessionId: 's1',
          startedAt: 2, endedAt: 3, durationMs: 1000,
          terminalKind: 'execution_abort', payload: null, abortReason: 'timeout' },
      ]]]),
    });
    const dataRow = csv.trim().split('\n')[1];
    // execCount, commitCount, abortCount, incompleteCount
    expect(dataRow).toContain(',2,1,1,0,');
  });

  it('exposes droppedFrames and droppedFraction columns after abandonReason', () => {
    // Session WITH tracking loss
    const withLoss = session('sess-loss', {
      summary: {
        endedAt:            new Date('2026-05-22T10:04:00Z'),
        durationS:          240,
        rmseMean:           2.4,
        nrmseFinal:         0.027,
        controlEffortTotal: 12.6,
        ecsFinal:           0.4,
        ecsDcSum:           5.1,
        ecsCeSum:           12.6,
        disturbanceOnsetT:  4,
        outcome:            'completed',
        trackingLoss: { attemptedFrames: 14400, droppedFrames: 30, fraction: 30 / 14400 },
      },
    });
    // Session WITHOUT tracking loss
    const withoutLoss = session('sess-clean');

    const csv = toCohortCsv({
      sessions: [withLoss, withoutLoss],
      assessmentsBySession: new Map(),
    });
    const lines = csv.trim().split('\n');
    const header = lines[0];
    const lossRow = lines[1];   // sess-loss is older (same createdAt but id-order is deterministic via sort stability — override createdAt to be safe)
    const cleanRow = lines[2];

    // (a) header contains droppedFrames,droppedFraction immediately after abandonReason
    expect(header).toContain('abandonReason,droppedFrames,droppedFraction,');

    // (b) loss row carries the correct values
    expect(lossRow).toContain(',30,');
    const expectedFraction = String(30 / 14400);
    expect(lossRow).toContain(`,${expectedFraction},`);

    // (c) clean row emits empty cells for those two positions
    // Split both rows by comma-joining position after abandonReason.
    const headerCols = header.split(',');
    const droppedFramesIdx = headerCols.indexOf('droppedFrames');
    const droppedFractionIdx = headerCols.indexOf('droppedFraction');
    expect(droppedFramesIdx).toBeGreaterThan(-1);
    expect(droppedFractionIdx).toBe(droppedFramesIdx + 1);
    const cleanCols = cleanRow.split(',');
    expect(cleanCols[droppedFramesIdx]).toBe('');
    expect(cleanCols[droppedFractionIdx]).toBe('');
  });

  it('blanks CCF/DRR for tracking-loss sessions even when spectral values are supplied', () => {
    // Databook §8 / ADR 0029: tracking_loss_minor excludes spectral metrics.
    // The export must enforce this even if the caller computed values.
    const withLoss = session('sess-loss', {
      summary: {
        endedAt:   new Date('2026-05-22T10:04:00Z'),
        durationS: 180,
        outcome:   'completed',
        trackingLoss: { attemptedFrames: 10800, droppedFrames: 12, fraction: 12 / 10800 },
      },
    });
    const clean = session('sess-clean');

    const csv = toCohortCsv({
      sessions: [withLoss, clean],
      assessmentsBySession: new Map(),
      spectralBySession: new Map([
        ['sess-loss',  { ccf: 0.81, ccfCorrective: 0.77, drr: 0.6 }],
        ['sess-clean', { ccf: 0.92, ccfCorrective: 0.9,  drr: 0.75 }],
      ]),
    });
    const lines = csv.trim().split('\n');
    const headerCols = lines[0].split(',');
    const ccfIdx  = headerCols.indexOf('ccf');
    const ccfcIdx = headerCols.indexOf('ccfCorrective');
    const drrIdx  = headerCols.indexOf('drr');
    expect(ccfIdx).toBeGreaterThan(-1);

    const lossCols  = lines[1].split(',');
    const cleanCols = lines[2].split(',');
    expect(lossCols[ccfIdx]).toBe('');
    expect(lossCols[ccfcIdx]).toBe('');
    expect(lossCols[drrIdx]).toBe('');
    expect(cleanCols[ccfIdx]).toBe('0.92');
    expect(cleanCols[ccfcIdx]).toBe('0.9');
    expect(cleanCols[drrIdx]).toBe('0.75');
  });

  it('includes incompleteCount in the cohort CSV header and counts execution_incomplete rows', () => {
    const s = session('s1');
    const csv = toCohortCsv({
      sessions: [s],
      assessmentsBySession: new Map(),
      executionsBySession: new Map([['s1', [
        { executionId: 'e1', patternId: 'touch.keypad', sessionId: 's1',
          startedAt: 0, endedAt: 1, durationMs: 1000,
          terminalKind: 'execution_commit', payload: {}, abortReason: null },
        { executionId: 'e2', patternId: 'touch.keypad', sessionId: 's1',
          startedAt: 2, endedAt: 3, durationMs: 1000,
          terminalKind: 'execution_incomplete', payload: null, abortReason: null },
        { executionId: 'e3', patternId: 'touch.keypad', sessionId: 's1',
          startedAt: 4, endedAt: 5, durationMs: 1000,
          terminalKind: 'execution_incomplete', payload: null, abortReason: null },
      ]]]),
    });
    const lines = csv.trim().split('\n');
    expect(lines[0]).toContain('incompleteCount');
    const dataRow = lines[1];
    // execCount, commitCount, abortCount, incompleteCount
    expect(dataRow).toContain(',3,1,0,2,');
  });
});

describe('toTimelineCsv — incomplete outcome', () => {
  it('maps execution_incomplete terminalKind to outcome "incomplete"', () => {
    const csv = toTimelineCsv([
      {
        ...header({ executionId: 'k1', patternId: 'touch.keypad', startedAt: 1, endedAt: 3 }),
        terminalKind: 'execution_incomplete',
      },
    ]);
    const dataRow = csv.split('\n').filter(Boolean)[1];
    expect(dataRow).toBe('sess-1,touch.keypad,k1,1,3,2000,execution_incomplete,incomplete');
  });
});

describe('buildJsonPayload — incompletes in pattern summary', () => {
  it('serialises the incompletes count from PatternSummary', () => {
    const input: MetricsExportInput = {
      filter:         'all',
      headers:        [],
      annotatedLinks: [],
      summaries:      [{
        patternId:         'touch.keypad',
        kind:              'transactional',
        starts:            3,
        commits:           1,
        dismisses:         0,
        aborts:            1,
        incompletes:       1,
        completionRate:    1 / 3,
        commitDurationsMs: [1200],
        abortReasons:      new Map([['timeout', 1]]),
        continuous:        null,
      }],
      exportedAt:     '2026-05-19T00:00:00.000Z',
    };
    const payload = buildJsonPayload(input);
    expect(payload.patternSummaries[0].incompletes).toBe(1);
    // Also assert it round-trips through toJson string form.
    const json = toJson(input);
    expect(json).toContain('"incompletes": 1');
  });
});

describe('cohort CSV — MRQ columns', () => {
  it('declares the 9 MRQ columns', () => {
    expect(COHORT_COLUMNS).toContain('mrqVisualLexical');
    expect(COHORT_COLUMNS).toContain('mrqAuditoryLinguistic');
    expect(COHORT_COLUMNS).toContain('mrqCompletedAt');
    expect(COHORT_COLUMNS).toContain('mrqDurationMs');
  });

  it('orders the 9 MRQ columns as the final columns, in canonical order', () => {
    expect(COHORT_COLUMNS.slice(-9)).toEqual([
      'mrqVisualLexical',
      'mrqSpatialPositional',
      'mrqSpatialAttentive',
      'mrqShortTermMemory',
      'mrqManual',
      'mrqVocal',
      'mrqAuditoryLinguistic',
      'mrqCompletedAt',
      'mrqDurationMs',
    ]);
  });

  it('keeps every data row the same width as the header', () => {
    const mrq: AssessmentResult = {
      assessmentType: 'mrq',
      response: {
        visualLexical: 4, spatialPositional: 3, spatialAttentive: 2,
        shortTermMemory: 4, manual: 1, vocal: 0, auditoryLinguistic: 0,
      },
      completedAt: '2026-06-29T10:00:00.000Z',
      durationMs: 12345,
    };
    const session: SessionRow = {
      id: 's1',
      createdAt: new Date('2026-06-29T09:00:00Z'),
      params: {
        sessionType:      'experiment',
        interactionStyle: 'keypad',
      },
      summary: undefined,
    };

    const csv = toCohortCsv({
      sessions: [session],
      assessmentsBySession: new Map([['s1', [mrq]]]),
    });

    const [header, row] = csv.trimEnd().split('\n');
    expect(row.split(',').length).toBe(header.split(',').length);
    // MRQ cell for visualLexical should carry the rating 4 somewhere in the row.
    expect(row).toContain('4');
  });
});
