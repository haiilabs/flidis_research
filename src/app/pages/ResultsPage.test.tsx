/**
 * ResultsPage smoke + integration tests. The pure analysis layer is
 * covered in utils/metrics.test.ts; here we verify the page renders
 * against IndexedDB (via fake-indexeddb in the test setup) and shows
 * the right state for: empty DB, populated DB, no-commit pattern.
 */

import React from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { render, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router';

import { ResultsPage } from './ResultsPage';
import { DB } from '../utils/db';
import type { LogEntry } from '../spec/interpreter/log';

beforeEach(() => {
  sessionStorage.clear();
});

function freshDbName(label: string): string {
  return `flidis-results-test-${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Mark a seeded session as completed so the default outcome filter
 * (ADR 0011) doesn't hide it from /results. Call once per session after
 * the executions are seeded.
 */
async function markCompleted(sessionId: string, durationS = 60): Promise<void> {
  await DB.finaliseSession(sessionId, {
    endedAt:   new Date(),
    durationS,
    outcome:   'completed',
  });
}

async function seedExecution(opts: {
  sessionId:   string;
  executionId: string;
  patternId:   string;
  terminal:    'commit' | 'dismiss' | 'abort';
  durationMs:  number;
  /** When omitted, defaults to 0 → durationMs/1000. Set explicitly to drive attribution overlap tests. */
  startedAt?:  number;
  endedAt?:    number;
  abortReason?: string;
  /** Commit payload — used to seed continuous-window metric summaries per ADR 0008. */
  payload?:     Record<string, unknown>;
  markSessionCompleted?: boolean;
}): Promise<void> {
  const startedAt = opts.startedAt ?? 0;
  const endedAt   = opts.endedAt   ?? startedAt + opts.durationMs / 1000;
  const startEntry: LogEntry = {
    t: startedAt, kind: 'execution_start',
    executionId: opts.executionId, patternId: opts.patternId,
  };
  DB.logPatternEntry(opts.sessionId, {
    executionId: opts.executionId, patternId: opts.patternId, entry: startEntry,
  });
  let terminalEntry: LogEntry;
  if (opts.terminal === 'commit') {
    terminalEntry = {
      t: endedAt, kind: 'execution_commit',
      executionId: opts.executionId, payload: opts.payload ?? {}, durationMs: opts.durationMs,
    };
  } else if (opts.terminal === 'dismiss') {
    terminalEntry = {
      t: endedAt, kind: 'execution_dismiss',
      executionId: opts.executionId, durationMs: opts.durationMs,
    };
  } else {
    terminalEntry = {
      t: endedAt, kind: 'execution_abort',
      executionId: opts.executionId,
      reason: opts.abortReason ?? 'timeout: composition/children[0]',
      durationMs: opts.durationMs,
    };
  }
  DB.logPatternEntry(opts.sessionId, {
    executionId: opts.executionId, patternId: opts.patternId, entry: terminalEntry,
  });
  await DB.flushPatternLog();
  // Sessions seeded with executions are assumed completed for /results
  // filter purposes (ADR 0011) — outcome is session-level, not
  // execution-level. Idempotent: each call re-finalises with the same
  // summary, which finaliseSession overwrites cleanly.
  if (opts.markSessionCompleted !== false) {
    await markCompleted(opts.sessionId);
  }
}

function renderPage() {
  return render(
    <MemoryRouter>
      <ResultsPage />
    </MemoryRouter>,
  );
}

describe('ResultsPage', () => {
  beforeEach(async () => {
    await DB._resetForTests({ name: freshDbName('page') });
  });

  it('renders the empty state when there are no executions', async () => {
    const { container } = renderPage();
    await waitFor(() => {
      expect(container.textContent).toContain('No executions yet');
    });
  });

  it('renders summary cards and participant sessions after exercising a modality', async () => {
    const sessionId = await DB.createSession({
      sessionType: 'experiment', interactionStyle: 'keypad',
    });
    await seedExecution({ sessionId, executionId: 'e1', patternId: 'touch.keypad', terminal: 'commit', durationMs: 2000 });
    await seedExecution({ sessionId, executionId: 'e2', patternId: 'touch.keypad', terminal: 'commit', durationMs: 4500 });
    await seedExecution({ sessionId, executionId: 'e3', patternId: 'touch.keypad', terminal: 'abort',  durationMs: 3000 });
    await seedExecution({ sessionId, executionId: 'e4', patternId: 'voice.ptt',    terminal: 'commit', durationMs: 1200 });

    const { container } = renderPage();
    await waitFor(() => {
      expect(container.textContent).toContain('Participant results');
    });
    const html = container.textContent ?? '';
    expect(html).toContain('Sessions');
    expect(html).toContain('Completed');
    expect(html).toContain('Executions');
    expect(html).toContain('Participants');
    expect(html).toContain('Mean duration');
  });

  it('persists the selected session filter in sessionStorage', async () => {
    const firstId = await DB.createSession({
      sessionType: 'experiment', interactionStyle: 'keypad',
    });
    const secondId = await DB.createSession({
      sessionType: 'experiment', interactionStyle: 'speech',
    });
    await seedExecution({ sessionId: firstId, executionId: 'e1', patternId: 'touch.keypad', terminal: 'commit', durationMs: 1000 });
    await seedExecution({ sessionId: secondId, executionId: 'e2', patternId: 'voice.ptt', terminal: 'commit', durationMs: 1000 });

    const { container, getByRole } = renderPage();
    await waitFor(() => expect(container.textContent).toContain('speech'));

    const select = container.querySelector('select[aria-label="Session"]') as HTMLSelectElement;
    fireEvent.change(select, { target: { value: secondId } });

    await waitFor(() => {
      expect(sessionStorage.getItem('flidis.results.sessionFilter')).toBe(secondId);
      const participantResults = getByRole('table', { name: /participant results/i });
      expect(participantResults.textContent).toContain('speech');
      expect(participantResults.textContent).not.toContain('keypad');
    });
  });

  it('filters session rows by participant across that participant\'s sessions', async () => {
    const p01First = await DB.createSession({
      sessionType: 'experiment', interactionStyle: 'keypad',
      participantId: 'P01', scenarioName: 'P01 scenario A',
    });
    const p01Second = await DB.createSession({
      sessionType: 'experiment', interactionStyle: 'speech',
      participantId: 'P01', scenarioName: 'P01 scenario B',
    });
    const p02Session = await DB.createSession({
      sessionType: 'experiment', interactionStyle: 'physical-keypad',
      participantId: 'P02', scenarioName: 'P02 scenario',
    });
    await seedExecution({ sessionId: p01First, executionId: 'p01-k', patternId: 'touch.keypad', terminal: 'commit', durationMs: 1000 });
    await seedExecution({ sessionId: p01Second, executionId: 'p01-v', patternId: 'voice.ptt', terminal: 'commit', durationMs: 1000 });
    await seedExecution({ sessionId: p02Session, executionId: 'p02-k', patternId: 'touch.slider.multi', terminal: 'commit', durationMs: 1000 });

    const { container, getByRole } = renderPage();
    await waitFor(() => expect(container.textContent).toContain('P02'));

    const participantSelect = container.querySelector('select[aria-label="Participant"]') as HTMLSelectElement;
    fireEvent.change(participantSelect, { target: { value: 'P01' } });

    await waitFor(() => {
      expect(container.textContent).toContain('Participant results');
      const participantResults = getByRole('table', { name: /participant results/i });
      expect(participantResults.textContent).toContain('P01');
      expect(participantResults.textContent).not.toContain('P02');
      expect(participantResults.textContent).toContain('keypad');
      expect(participantResults.textContent).toContain('speech');
      expect(participantResults.textContent).not.toContain('physical-keypad');
    });
  });

  it('hides incomplete sessions by default and reveals them when toggled on', async () => {
    const completedId = await DB.createSession({
      sessionType: 'experiment', interactionStyle: 'keypad',
    });
    const incompleteId = await DB.createSession({
      sessionType: 'experiment', interactionStyle: 'speech',
    });
    await seedExecution({ sessionId: completedId, executionId: 'e1', patternId: 'touch.keypad', terminal: 'commit', durationMs: 1000 });
    await seedExecution({
      sessionId: incompleteId,
      executionId: 'e2',
      patternId: 'voice.ptt',
      terminal: 'commit',
      durationMs: 1000,
      markSessionCompleted: false,
    });

    const { container, getByRole } = renderPage();
    await waitFor(() => expect(container.textContent).toContain('keypad'));
    expect(getByRole('table', { name: /participant results/i }).textContent).not.toContain('speech');

    const includeIncomplete = container.querySelector('input[type="checkbox"]') as HTMLInputElement;
    fireEvent.click(includeIncomplete);

    await waitFor(() => expect(getByRole('table', { name: /participant results/i }).textContent).toContain('speech'));
  });

  it('does not render the old aggregate pattern table on the session index', async () => {
    const sessionId = await DB.createSession({
      sessionType: 'experiment', interactionStyle: 'physical-keypad',
    });
    await seedExecution({
      sessionId, executionId: 'reg', patternId: 'physical.joystick.regulator',
      terminal: 'commit', durationMs: 60_000, startedAt: 0, endedAt: 60,
      payload: { taskKind: 'regulator', durationS: 60 },
    });
    await seedExecution({
      sessionId, executionId: 'k1', patternId: 'touch.keypad',
      terminal: 'commit', durationMs: 2000, startedAt: 10, endedAt: 12,
    });

    const { container } = renderPage();
    await waitFor(() => expect(container.textContent).toContain('Participant results'));

    expect(container.textContent).toContain('Executions');
    expect(container.textContent).toContain('Participants');
    expect(container.textContent).not.toContain('Completion rate');
  });
});
describe('ResultsPage — Export buttons (Sprint 006 Ticket 02)', () => {
  beforeEach(async () => {
    await DB._resetForTests({ name: freshDbName('export') });
  });

  it('renders CSV + JSON buttons in the header, disabled while empty', async () => {
    const { container } = renderPage();
    await waitFor(() => expect(container.textContent).toContain('No executions yet'));
    const buttons = Array.from(container.querySelectorAll('button')) as HTMLButtonElement[];
    const csvBtn  = buttons.find(b => b.textContent?.trim().toUpperCase().includes('CSV'));
    const jsonBtn = buttons.find(b => b.textContent?.trim().toUpperCase().includes('JSON'));
    expect(csvBtn).toBeDefined();
    expect(jsonBtn).toBeDefined();
    expect(csvBtn!.disabled).toBe(true);
    expect(jsonBtn!.disabled).toBe(true);
  });

  it('enables the export buttons once executions exist + click triggers a download', async () => {
    const sessionId = await DB.createSession({
      sessionType: 'experiment', interactionStyle: 'keypad',
    });
    await seedExecution({ sessionId, executionId: 'e1', patternId: 'touch.keypad', terminal: 'commit', durationMs: 2000 });

    const { container } = renderPage();
    const csvBtn = Array.from(container.querySelectorAll('button'))
      .find(b => b.textContent?.trim().toUpperCase().includes('CSV')) as HTMLButtonElement;
    await waitFor(() => expect(csvBtn.disabled).toBe(false));
    // URL.createObjectURL stubbed globally in test/setup.ts — click should run end-to-end.
    expect(() => fireEvent.click(csvBtn)).not.toThrow();
  });
});

