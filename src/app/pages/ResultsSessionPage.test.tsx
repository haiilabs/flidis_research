/**
 * Session drilldown page tests. The aggregate /results dashboard has its
 * own integration coverage; here we pin the routed per-session surface.
 */

import React from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';

import { ResultsSessionPage, orderAoisForDisplay } from './ResultsSessionPage';
import { DB, type TrackingSample, type GazeAoi } from '../utils/db';
import type { LogEntry } from '../spec/interpreter/log';

const baseSample: TrackingSample = {
  t: 0, dt: 1 / 60, pitch: 0, roll: 0, targetPitch: 0, targetRoll: 0,
  pitchError: 0, rollError: 0, rmse: 0, nrmse: 0,
  userDx: 0, userDy: 0, stickX: 0, stickY: 0,
  controlEffort: 0, ecs: 0,
  dcContrib: 0, ceContrib: 0, ecsDcSumTotal: 0, ecsCeSumTotal: 0,
  fadeFactor: 0, accumulatorsActive: 0,
  trackingStatus: 'running', isAuto: false, sensitivity: 0,
};

function freshDbName(label: string): string {
  return `flidis-session-results-test-${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

async function seedExecution(opts: {
  sessionId:   string;
  executionId: string;
  patternId:   string;
  terminal:    'commit' | 'abort' | 'dismiss' | 'incomplete';
  durationMs:  number;
  startedAt?:  number;
  endedAt?:    number;
  abortReason?: string;
  payload?: Record<string, unknown>;
}): Promise<void> {
  const startedAt = opts.startedAt ?? 0;
  const endedAt = opts.endedAt ?? startedAt + opts.durationMs / 1000;
  const start: LogEntry = {
    t: startedAt,
    kind: 'execution_start',
    executionId: opts.executionId,
    patternId: opts.patternId,
  };
  DB.logPatternEntry(opts.sessionId, {
    executionId: opts.executionId,
    patternId: opts.patternId,
    entry: start,
  });
  let terminal: LogEntry;
  if (opts.terminal === 'commit') {
    terminal = {
      t: endedAt,
      kind: 'execution_commit',
      executionId: opts.executionId,
      payload: opts.payload ?? {},
      durationMs: opts.durationMs,
    };
  } else if (opts.terminal === 'abort') {
    terminal = {
      t: endedAt,
      kind: 'execution_abort',
      executionId: opts.executionId,
      reason: opts.abortReason ?? 'timeout',
      durationMs: opts.durationMs,
    };
  } else if (opts.terminal === 'dismiss') {
    terminal = {
      t: endedAt,
      kind: 'execution_dismiss',
      executionId: opts.executionId,
      durationMs: opts.durationMs,
    };
  } else {
    terminal = {
      t: endedAt,
      kind: 'execution_incomplete',
      executionId: opts.executionId,
      durationMs: opts.durationMs,
    };
  }
  DB.logPatternEntry(opts.sessionId, {
    executionId: opts.executionId,
    patternId: opts.patternId,
    entry: terminal,
  });
  await DB.flushPatternLog();
}

function renderSession(sessionId: string) {
  return render(
    <MemoryRouter initialEntries={[`/results/${sessionId}`]}>
      <Routes>
        <Route path="/results/:sessionId" element={<ResultsSessionPage />} />
        <Route path="/results" element={<div>RESULTS INDEX</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('ResultsSessionPage', () => {
  beforeEach(async () => {
    await DB._resetForTests({ name: freshDbName('page') });
  });

  it('renders session metadata, artifact counts, and execution blocks', async () => {
    const sessionId = await DB.createSession({
      sessionType: 'experiment',
      interactionStyle: 'keypad',
      scenarioName: 'Drilldown scenario',
    });
    await DB.logDataEntry(sessionId, {
      tModeSelect: 1,
      tConfirm: 2,
      mode: 'ALT',
      valueBefore: 10000,
      valueEntered: 12000,
      valueAfter: 12000,
      isValid: true,
      isConfirmed: true,
      inputMethod: 'keypad',
    });
    await DB.logTaskInterval(sessionId, {
      t: 3,
      eventType: 'callout_issued',
      calloutId: 'c1',
      value: 'SET ALT 12000',
    });
    await DB.submitAssessmentResult(sessionId, {
      assessmentType: 'nasa-tlx',
      response: {
        mentalDemand: 10,
        physicalDemand: 20,
        temporalDemand: 30,
        performance: 40,
        effort: 50,
        frustration: 60,
      },
      completedAt: '2026-05-21T12:00:00.000Z',
      durationMs: 1500,
    });
    await seedExecution({
      sessionId,
      executionId: 'e1',
      patternId: 'touch.keypad',
      terminal: 'commit',
      durationMs: 2000,
      startedAt: 10,
      endedAt: 12,
    });
    await seedExecution({
      sessionId,
      executionId: 'e2',
      patternId: 'voice.ptt',
      terminal: 'abort',
      durationMs: 3000,
      startedAt: 20,
      endedAt: 23,
      abortReason: 'timeout: speech',
    });
    await DB.finaliseSession(sessionId, {
      endedAt: new Date('2026-05-21T12:05:00.000Z'),
      durationS: 75,
      outcome: 'completed',
    });

    const { container } = renderSession(sessionId);
    await waitFor(() => expect(container.textContent).toContain('Metrics timeline'));
    expect(container.textContent).toContain('completed');
    expect(container.textContent).toContain('Executions');
    expect(container.textContent).toContain('Data entries');
    expect(container.textContent).toContain('Task intervals');
    expect(container.textContent).toContain('Assessments');
    expect(container.textContent).toContain('Primary control task');
    // Matched callout's lane label is the issue value text ("SET ALT 12000"),
    // not the pattern ID. The pattern ID lives in the side stats panel when
    // the callout is selected (not asserted here — default view is primary).
    expect(container.textContent).toContain('SET ALT 12000');
    // Unmatched voice.ptt secondary execution falls through to header.patternId.
    expect(container.textContent).toContain('voice.ptt');
    expect(container.textContent).not.toContain('timeout: speech');
    expect(container.textContent).toContain('1 min');
  });

  it('selects a callout and shows metric-window preview without raw payload rows', async () => {
    const sessionId = await DB.createSession({
      sessionType: 'experiment',
      interactionStyle: 'keypad',
      scenarioName: 'Drilldown scenario',
    });
    for (let i = 0; i < 360; i += 1) {
      DB.logTracking(sessionId, {
        ...baseSample,
        t: i / 30,
        rmse: i >= 120 && i <= 162 ? 3.2 : 1.1,
        ecs: 0.25 + i / 1000,
      });
    }
    await seedExecution({
      sessionId,
      executionId: 'payload-exec',
      patternId: 'touch.keypad',
      terminal: 'commit',
      durationMs: 1400,
      startedAt: 4,
      endedAt: 5.4,
      payload: { mode: 'ALT', valueEntered: 12000 },
    });
    await seedExecution({
      sessionId,
      executionId: 'voice-1',
      patternId: 'voice.ptt',
      terminal: 'commit',
      durationMs: 900,
      startedAt: 7.5,
      endedAt: 8.4,
    });
    await seedExecution({
      sessionId,
      executionId: 'voice-2',
      patternId: 'voice.ptt',
      terminal: 'commit',
      durationMs: 1100,
      startedAt: 10,
      endedAt: 11.1,
    });
    await DB.logTaskInterval(sessionId, {
      t: 3.8,
      eventType: 'callout_issued',
      calloutId: 'c1',
      value: 'SET ALT 12000',
    });
    await DB.logTaskInterval(sessionId, {
      t: 5.4,
      eventType: 'callout_response',
      calloutId: 'c1',
    });
    await DB.logTaskInterval(sessionId, {
      t: 7.2,
      eventType: 'callout_issued',
      calloutId: 'c2',
      value: 'SET HDG 090',
    });
    await DB.logTaskInterval(sessionId, {
      t: 8.4,
      eventType: 'callout_response',
      calloutId: 'c2',
    });
    await DB.logTaskInterval(sessionId, {
      t: 9.8,
      eventType: 'callout_issued',
      calloutId: 'c3',
      value: 'SET IAS 210',
    });
    await DB.logTaskInterval(sessionId, {
      t: 11.1,
      eventType: 'callout_response',
      calloutId: 'c3',
    });
    await DB.flushTracking();

    const { container, getByRole } = renderSession(sessionId);
    await waitFor(() => expect(container.textContent).toContain('Primary control task'));

    // The secondary lane now renders two buttons per callout: a tick
    // (aria-label "Select callout N issued at ...") and a response rectangle
    // (aria-label "Preview response for callout N: <label>"). The rectangle is
    // the primary clickable target for the preview.
    expect(getByRole('button', { name: /Preview response for callout 1/ })).toBeTruthy();
    expect(getByRole('button', { name: /Preview response for callout 2/ })).toBeTruthy();
    expect(getByRole('button', { name: /Preview response for callout 3/ })).toBeTruthy();

    fireEvent.click(getByRole('button', { name: /Preview response for callout 2/ }));

    const region = getByRole('region', { name: 'Callout metrics preview' });
    expect(region.textContent).toContain('voice.ptt');
    expect(region.textContent).toContain('Fired');
    expect(region.textContent).toContain('Window RMSE');
    expect(region.textContent).toContain('Delta');
    expect(region.textContent).toContain('900 ms');
    expect(container.textContent).not.toContain('valueEntered');
    expect(container.textContent).not.toContain('execution_commit');
  });

  it('bounds a responded callout window to its callout_response time, not an over-running matched execution', async () => {
    const sessionId = await DB.createSession({
      sessionType: 'experiment',
      interactionStyle: 'keypad',
      scenarioName: 'Over-running execution',
    });
    // A transactional modality that reuses one executionId across the session
    // (real bug: exec-id reuse + duplicate-flushed rows) produces a merged
    // execution header that runs to ~trial end. The callout window must still
    // end at its own callout_response time.
    await seedExecution({
      sessionId,
      executionId: 'reused-keypad',
      patternId: 'touch.keypad',
      terminal: 'commit',
      durationMs: 200_000,
      startedAt: 6,
      endedAt: 206,           // over-runs far past the callout response
    });
    await DB.logTaskInterval(sessionId, {
      t: 4, eventType: 'callout_issued', calloutId: 'c1', value: 'SET IAS 315',
    });
    await DB.logTaskInterval(sessionId, {
      t: 7.5, eventType: 'callout_response', calloutId: 'c1',
    });
    await DB.finaliseSession(sessionId, {
      endedAt: new Date('2026-05-23T12:00:00.000Z'),
      durationS: 240,
      outcome: 'completed',
    });
    await DB.flushTracking();

    const { container, getByRole } = renderSession(sessionId);
    await waitFor(() => expect(container.textContent).toContain('Primary control task'));
    fireEvent.click(getByRole('button', { name: /Preview response for callout 1/ }));

    const region = getByRole('region', { name: 'Callout metrics preview' });
    // Window = [start 6 s, response 7.5 s] → 1.50 s, NOT the 200 s execution.
    expect(region.textContent).toContain('1.50 s');
    expect(region.textContent).not.toContain('200.00 s');
  });

  it('ends a cancelled (dismissed) callout window at the dismiss time, marked as cancelled', async () => {
    // Regression: previously a dismiss/abort that fired before the callout
    // window expired would render extended to the callout_expired (or session
    // end) instead of the actual dismiss time, and the rectangle was lumped
    // into 'expired' rather than getting a distinct 'cancelled' status.
    const sessionId = await DB.createSession({
      sessionType: 'experiment',
      interactionStyle: 'keypad',
      scenarioName: 'Cancelled entry',
    });
    await seedExecution({
      sessionId,
      executionId: 'cancel-1',
      patternId: 'touch.keypad',
      terminal: 'dismiss',
      durationMs: 1500,
      startedAt: 4,
      endedAt: 5.5,
    });
    // Callout issued, no callout_response, no callout_expired (the participant
    // started typing then dismissed before the callout window itself elapsed).
    await DB.logTaskInterval(sessionId, {
      t: 3, eventType: 'callout_issued', calloutId: 'c1', value: 'SET ALT 12000',
    });
    await DB.finaliseSession(sessionId, {
      endedAt: new Date('2026-05-28T12:00:00.000Z'),
      durationS: 240,
      outcome: 'completed',
    });
    await DB.flushTracking();

    const { container, getByRole } = renderSession(sessionId);
    await waitFor(() => expect(container.textContent).toContain('Primary control task'));
    fireEvent.click(getByRole('button', { name: /Preview response for callout 1/ }));

    const region = getByRole('region', { name: 'Callout metrics preview' });
    // Duration = dismiss time (5.5) − entry start (4) = 1.50 s. NOT extended
    // to session end (240 s) or any later callout_expired event.
    expect(region.textContent).toContain('1.50 s');
    expect(region.textContent).not.toContain('240.00 s');
    expect(region.textContent).toContain('cancelled');
  });

  it('renders downsampled RMSE and per-frame stick/disturbance charts from tracking samples', async () => {
    const sessionId = await DB.createSession({
      sessionType: 'experiment',
      interactionStyle: 'physical-keypad',
      scenarioName: 'Tracking scenario',
    });
    for (let i = 0; i < 620; i += 1) {
      DB.logTracking(sessionId, {
        ...baseSample,
        t: i / 60,
        rmse: 1 + i / 100,
        stickX: Math.sin(i / 10),
        stickY: Math.cos(i / 10),
        disturbanceRollRate:  0.5 * Math.sin(i / 8),
        disturbancePitchRate: 0.5 * Math.cos(i / 8),
      });
    }
    await DB.flushTracking();

    const { container, getByRole } = renderSession(sessionId);
    await waitFor(() => expect(container.textContent).toContain('Metrics timeline'));

    expect(container.textContent).toContain('Tracking samples');
    expect(container.textContent).toContain('620');
    expect(container.textContent).toContain('Primary control task');
    const rmseChart = getByRole('img', { name: 'RMSE over time' });
    expect(rmseChart).toBeTruthy();
    // Chart is now sized to its container via ResizeObserver — width/height
    // attributes come from the observed size, no h-full class.
    expect(rmseChart.tagName.toLowerCase()).toBe('svg');
    expect(container.textContent).toContain('500 of 620 samples shown');
    // ECS is superseded by CCF/DRR (ADR 0023); one per-frame tab shows the
    // McRuer loop ends — stick X/Y and roll/pitch disturbance, each with an
    // independent on/off toggle so any combination can be overlaid.
    fireEvent.click(getByRole('button', { name: 'Stick vs disturbance' }));
    expect(getByRole('img', { name: 'Stick vs disturbance over time' })).toBeTruthy();
    // All four signal toggles are present and start enabled.
    const stickX = getByRole('button', { name: 'Stick X (roll)' });
    const pitchDist = getByRole('button', { name: 'Pitch disturbance' });
    expect(stickX.getAttribute('aria-pressed')).toBe('true');
    expect(pitchDist.getAttribute('aria-pressed')).toBe('true');
    // Toggling a signal off flips its state; the chart stays the same view.
    fireEvent.click(stickX);
    expect(stickX.getAttribute('aria-pressed')).toBe('false');
    expect(getByRole('img', { name: 'Stick vs disturbance over time' })).toBeTruthy();
  });

  it('shows sixty percent of larger sample sets and caps the timeline at task duration', async () => {
    const sessionId = await DB.createSession({
      sessionType: 'experiment',
      interactionStyle: 'physical-keypad',
      scenarioName: 'Tracking scenario',
    });
    for (let i = 0; i < 1200; i += 1) {
      DB.logTracking(sessionId, {
        ...baseSample,
        t: (i * 60) / 1199,
        rmse: 1 + i / 1000,
        ecs: 0.2 + i / 2000,
      });
    }
    await DB.flushTracking();
    await DB.finaliseSession(sessionId, {
      endedAt: new Date('2026-05-21T12:05:00.000Z'),
      durationS: 60,
      outcome: 'completed',
    });

    const { container } = renderSession(sessionId);
    await waitFor(() => expect(container.textContent).toContain('Metrics timeline'));

    expect(container.textContent).toContain('0.00 s - 60.00 s');
    expect(container.textContent).toContain('720 of 1200 samples shown');
  });

  it('renders a missing-session state when neither session nor log rows exist', async () => {
    const { container } = renderSession('missing-session');
    await waitFor(() => expect(container.textContent).toContain('No session rows found'));
    expect(container.textContent).toContain('missing-session');
  });

  // Fine sub-region AOIs are gated on gazeSource === 'tobii' (2026-06-19): the
  // webcam path (~4–5°) cannot resolve them, so the fine column is dropped and a
  // note is shown; the Tobii path (~0.74°) renders the fine column.
  const PFD_COARSE: GazeAoi = { label: 'PFD', x: 0.1, y: 0.1, w: 0.4, h: 0.4, level: 'coarse' };
  const ALT_FINE: GazeAoi = { label: 'ALT', x: 0.15, y: 0.15, w: 0.1, h: 0.1, level: 'fine', parent: 'PFD' };

  async function seedGazeSession(gazeSource: 'tobii' | 'webcam'): Promise<string> {
    const sessionId = await DB.createSession({
      sessionType: 'experiment',
      interactionStyle: 'keypad',
      scenarioName: 'Gaze AOI scenario',
    });
    for (let i = 0; i < 60; i += 1) {
      DB.logGaze(sessionId, { t: i / 10, x: 100 + i, y: 100 + i });
    }
    await DB.finaliseSession(sessionId, {
      endedAt: new Date('2026-06-19T12:00:00.000Z'),
      durationS: 6,
      outcome: 'completed',
      gazeSource,
      gazeAois: [PFD_COARSE, ALT_FINE],
    });
    return sessionId;
  }

  it('hides the fine AOI column and shows a Tobii-required note for a webcam session', async () => {
    const sessionId = await seedGazeSession('webcam');
    const { container } = renderSession(sessionId);
    await waitFor(() => expect(container.textContent).toContain('Gaze'));
    // Coarse parent renders; fine child (ALT) does not.
    expect(container.textContent).toContain('PFD');
    expect(container.textContent).not.toContain('ALT');
    expect(container.textContent).not.toContain('(fine)');
    // The webcam note is shown because the session captured a fine AOI.
    expect(container.textContent).toContain('Fine sub-region AOIs require the Tobii tracker');
  });

  it('renders the fine AOI column for a Tobii session', async () => {
    const sessionId = await seedGazeSession('tobii');
    const { container } = renderSession(sessionId);
    await waitFor(() => expect(container.textContent).toContain('Gaze'));
    // Both coarse parent and its fine child render, fine flagged as such.
    expect(container.textContent).toContain('PFD');
    expect(container.textContent).toContain('ALT');
    expect(container.textContent).toContain('(fine)');
    // No webcam note on the Tobii path.
    expect(container.textContent).not.toContain('Fine sub-region AOIs require the Tobii tracker');
  });
});

describe('orderAoisForDisplay', () => {
  const PFD: GazeAoi = { label: 'PFD', x: 0, y: 0, w: 0.5, h: 0.5, level: 'coarse' };
  const PANEL: GazeAoi = { label: 'Control panel', x: 0.5, y: 0, w: 0.5, h: 0.5, level: 'coarse' };
  const ALT: GazeAoi = { label: 'ALT', x: 0, y: 0, w: 0.1, h: 0.1, level: 'fine', parent: 'PFD' };
  const KEYPAD: GazeAoi = { label: 'Keypad', x: 0.6, y: 0, w: 0.1, h: 0.1, level: 'fine', parent: 'Control panel' };

  it('drops fine AOIs for non-Tobii sources, keeping coarse', () => {
    const out = orderAoisForDisplay([PFD, ALT, PANEL, KEYPAD], false);
    expect(out.map(a => a.label)).toEqual(['PFD', 'Control panel']);
  });

  it('groups each fine child immediately after its coarse parent for Tobii', () => {
    const out = orderAoisForDisplay([PFD, PANEL, ALT, KEYPAD], true);
    expect(out.map(a => a.label)).toEqual(['PFD', 'ALT', 'Control panel', 'Keypad']);
  });

  it('treats AOIs without a level as coarse (back-compat)', () => {
    const legacy: GazeAoi = { label: 'Callout banner', x: 0, y: 0, w: 1, h: 0.1 };
    const out = orderAoisForDisplay([legacy], true);
    expect(out.map(a => a.label)).toEqual(['Callout banner']);
  });

  it('appends orphan fine AOIs (parent absent from coarse set) at the end', () => {
    const orphan: GazeAoi = { label: 'Value preview', x: 0, y: 0, w: 0.1, h: 0.1, level: 'fine', parent: 'Missing' };
    const out = orderAoisForDisplay([PFD, ALT, orphan], true);
    expect(out.map(a => a.label)).toEqual(['PFD', 'ALT', 'Value preview']);
  });

  it('returns an empty list for undefined input', () => {
    expect(orderAoisForDisplay(undefined, true)).toEqual([]);
  });
});
