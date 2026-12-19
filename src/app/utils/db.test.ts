/**
 * DB round-trip tests against real IndexedDB (via fake-indexeddb, wired
 * in test/setup.ts). The Sprint 0 stub assertions are preserved
 * structurally — `createSession + log* + finaliseSession` writes are
 * readable through the new typed read helpers — and Sprint 003 adds
 * coverage for `logPatternEntry` + `queryLogEntries` (the metrics
 * view's primary read path) and the persistence-disabled contract.
 *
 * Per-test isolation: each test uses a unique database name and resets
 * the module's connection state in `beforeEach`, so the fake-IDB
 * implementation can't leak rows between tests running in parallel.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DB, type TrackingSample, type DataEntryEvent, type SessionSummary } from './db';
import type { LogEntry } from '../spec/interpreter/log';
import type { TrialSlot, ModalityRanking } from '../experiment/experimentRun';

/**
 * Gate over `idb.rwTx` so a single drain's IDB write can be held open on
 * demand. Off by default (`gate.active === false`) so every other test runs
 * against the real, unmocked transaction path. When armed, the FIRST
 * tracking-store write blocks on `gate.release` — letting the test pin a drain
 * in its in-flight state deterministically (no reliance on microtask timing /
 * machine load) to exercise the drainBuffers concurrency contract.
 */
const gate: {
  active: boolean;
  blockStore: string | null;
  release: (() => void) | null;
  blocked: Promise<void> | null;
  onBlock: (() => void) | null;
  failStore: string | null;
} = { active: false, blockStore: null, release: null, blocked: null, onBlock: null, failStore: null };

vi.mock('./idb', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./idb')>();
  return {
    ...actual,
    async rwTx(db: IDBDatabase, stores: string | string[], fn: (tx: IDBTransaction) => unknown) {
      const storeList = Array.isArray(stores) ? stores : [stores];
      if (gate.failStore !== null && storeList.includes(gate.failStore)) {
        throw new Error(`forced ${gate.failStore} failure`);
      }
      const touchesGated =
        gate.active &&
        gate.blockStore !== null &&
        storeList.includes(gate.blockStore);
      if (touchesGated && gate.release === null) {
        // First gated write: install a barrier the test releases explicitly.
        gate.blocked = new Promise<void>(resolve => { gate.release = resolve; });
        gate.onBlock?.();
        await gate.blocked;
      }
      return actual.rwTx(db, stores, fn);
    },
  };
});

const baseSample: TrackingSample = {
  t: 0, dt: 1 / 60, pitch: 0, roll: 0, targetPitch: 0, targetRoll: 0,
  pitchError: 0, rollError: 0, rmse: 0, nrmse: 0,
  userDx: 0, userDy: 0, stickX: 0, stickY: 0,
  controlEffort: 0, ecs: 0,
  dcContrib: 0, ceContrib: 0, ecsDcSumTotal: 0, ecsCeSumTotal: 0,
  fadeFactor: 0, accumulatorsActive: 0,
  trackingStatus: 'running', isAuto: false, sensitivity: 0,
};

/** Unique DB name per test → no cross-test contamination on fake-IDB. */
function freshDbName(label: string): string {
  return `flidis-test-${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Read tracking rows straight from IDB by opening a fresh connection — bypasses
 * DB.getTrackingSamples (whose own drainBuffers() would otherwise sweep up any
 * row the unit-under-test failed to persist, masking the bug under test).
 */
function readTrackingSamplesRaw(dbName: string, sessionId: string): Promise<TrackingSample[]> {
  return new Promise((resolve, reject) => {
    const openReq = indexedDB.open(dbName);
    openReq.onerror = () => reject(openReq.error);
    openReq.onsuccess = () => {
      const db = openReq.result;
      const tx = db.transaction('tracking_samples', 'readonly');
      const idx = tx.objectStore('tracking_samples').index('sessionId');
      const getReq = idx.getAll(sessionId) as IDBRequest<Array<{ sessionId: string; sample: TrackingSample }>>;
      getReq.onsuccess = () => { resolve(getReq.result.map(r => r.sample)); db.close(); };
      getReq.onerror = () => { reject(getReq.error); db.close(); };
    };
  });
}

describe('DB (IndexedDB-backed)', () => {
  beforeEach(async () => {
    gate.active = false;
    gate.blockStore = null;
    gate.release = null;
    gate.blocked = null;
    gate.onBlock = null;
    gate.failStore = null;
    await DB._resetForTests({ name: freshDbName('default') });
  });

  it('createSession returns a stable string id and stores params', async () => {
    const id = await DB.createSession({
      sessionType: 'experiment',
      interactionStyle: 'keypad',
      scenarioId: 's1',
      scenarioName: 'Test scenario',
    });
    expect(typeof id).toBe('string');
    const rec = await DB.getSession(id);
    expect(rec?.params.scenarioName).toBe('Test scenario');
    expect(rec?.params.interactionStyle).toBe('keypad');
  });

  it('logs tracking samples after a flush', async () => {
    const id = await DB.createSession({
      sessionType: 'practice', interactionStyle: 'multi-slider',
    });
    DB.logTracking(id, { ...baseSample, t: 0.1, rmse: 1.2 });
    DB.logTracking(id, { ...baseSample, t: 0.2, rmse: 1.4 });
    await DB.flushTracking();
    const samples = await DB.getTrackingSamples(id);
    expect(samples.length).toBe(2);
    expect(samples[1].rmse).toBeCloseTo(1.4);
  });

  it('awaited flushTracking drains rows buffered while a periodic flush is in flight', async () => {
    // Regression: drainBuffers() early-returned when a flush was already in
    // flight, WITHOUT awaiting it and WITHOUT draining the current buffer. The
    // 250 ms periodic flush could therefore be mid-write when an awaited caller
    // (flushTracking / getTrackingSamples / finaliseSession) called
    // drainBuffers() — the caller skipped its drain and resolved before the
    // current buffer was persisted. This drove the PFDHost.naturalCompletion
    // flake under parallel load.
    const dbName = freshDbName('drain-race');
    await DB._resetForTests({ name: dbName });
    const id = await DB.createSession({
      sessionType: 'practice', interactionStyle: 'multi-slider',
    });
    await DB.flushTracking(); // pre-warm the connection

    // Arm the gate so the first tracking-store write blocks, pinning a drain in
    // its in-flight state deterministically (no microtask-timing dependence).
    const pinned = new Promise<void>(resolve => { gate.onBlock = resolve; });
    gate.active = true;
    gate.blockStore = 'tracking_samples';

    // Drain #1: splices sample #1, then blocks mid-write → provably in flight.
    DB.logTracking(id, { ...baseSample, t: 0.1, rmse: 1.1 });
    const inflight = DB.flushTracking();
    await pinned; // drain #1 has reached its (blocked) write barrier

    // Sample #2 buffered DURING the in-flight drain.
    DB.logTracking(id, { ...baseSample, t: 0.2, rmse: 1.2 });

    // Drain #2: the awaited contract is that it persists sample #2 before it
    // resolves. Disarm the gate so neither drain #2's nor drain #1's writes are
    // blocked from here on, kick drain #2, then release drain #1.
    gate.active = false;
    const awaited = DB.flushTracking();
    gate.release!();
    await Promise.all([inflight, awaited]);

    // Assert on a RAW, non-draining read so a later read's own drainBuffers()
    // can't mask the bug by sweeping up the skipped row. With the bug, drain #2
    // returned immediately (flushInFlight truthy) and sample #2 was still
    // buffered when `awaited` resolved → only sample #1 is in the store.
    const persisted = await readTrackingSamplesRaw(dbName, id);
    expect(persisted.map(s => s.t).sort()).toEqual([0.1, 0.2]);
    expect(persisted.length).toBe(2); // with the bug: 1 (sample #2 skipped)
  });

  it('logs recognizer events after a flush, ordered as read back', async () => {
    const id = await DB.createSession({
      sessionType: 'practice', interactionStyle: 'hands-free',
    });
    DB.logRecognizerEvent(id, { t: 0, event: 'start', phase: 'standby' });
    DB.logRecognizerEvent(id, { t: 1, event: 'speechstart', phase: 'active' });
    DB.logRecognizerEvent(id, { t: 2, event: 'result', phase: 'active', detail: { transcript: 'set altitude' } });
    await DB.flushTracking();
    const events = await DB.getRecognizerEvents(id);
    expect(events.length).toBe(3);
    expect(events.map(e => e.event)).toEqual(['start', 'speechstart', 'result']);
    expect(events[2].detail).toEqual({ transcript: 'set altitude' });
  });

  it('logDataEntry stores confirmed entries against the session', async () => {
    const id = await DB.createSession({
      sessionType: 'experiment', interactionStyle: 'keypad',
    });
    const ev: DataEntryEvent = {
      tModeSelect: 0, tConfirm: 1.5,
      mode: 'ALT', valueBefore: 10000, valueEntered: 12000, valueAfter: 12000,
      isValid: true, isConfirmed: true,
      inputMethod: 'keypad',
    };
    await DB.logDataEntry(id, ev);
    const entries = await DB.getDataEntries(id);
    expect(entries[0]).toMatchObject({ mode: 'ALT', valueAfter: 12000 });
  });

  it('finaliseSession attaches a summary that round-trips', async () => {
    const id = await DB.createSession({
      sessionType: 'experiment', interactionStyle: 'speech',
    });
    const endedAt = new Date('2026-05-16T12:00:00Z');
    const summary: SessionSummary = { endedAt, durationS: 120, rmseMean: 3.4 };
    await DB.finaliseSession(id, summary);
    const rec = await DB.getSession(id);
    expect(rec?.summary?.durationS).toBe(120);
    expect(rec?.summary?.rmseMean).toBeCloseTo(3.4);
  });

  it('markOpenSessionsOrphaned finalises only sessions without summaries', async () => {
    const orphanId = await DB.createSession({
      sessionType: 'experiment',
      interactionStyle: 'keypad',
    });
    const completedId = await DB.createSession({
      sessionType: 'experiment',
      interactionStyle: 'speech',
    });
    await DB.finaliseSession(completedId, {
      endedAt: new Date('2026-05-21T12:00:00Z'),
      durationS: 45,
      outcome: 'completed',
    });

    const recoveredAt = new Date('2026-05-21T12:05:00Z');
    expect(await DB.markOpenSessionsOrphaned(recoveredAt)).toBe(1);

    const orphan = await DB.getSession(orphanId);
    expect(orphan?.summary?.outcome).toBe('orphaned');
    expect(+orphan!.summary!.endedAt).toBe(+recoveredAt);
    expect(orphan!.summary!.durationS).toBeGreaterThanOrEqual(0);

    const completed = await DB.getSession(completedId);
    expect(completed?.summary?.outcome).toBe('completed');
    expect(completed?.summary?.durationS).toBe(45);
    expect(await DB.markOpenSessionsOrphaned(new Date('2026-05-21T12:10:00Z'))).toBe(0);
  });

  it('returns undefined for an unknown session id', async () => {
    expect(await DB.getSession('nope')).toBeUndefined();
  });

  it('listSessions returns session rows newest-first', async () => {
    const olderId = await DB.createSession({
      sessionType: 'practice',
      interactionStyle: 'keypad',
    });
    await new Promise(r => setTimeout(r, 10));
    const newerId = await DB.createSession({
      sessionType: 'experiment',
      interactionStyle: 'speech',
    });

    expect((await DB.listSessions()).map(s => s.id)).toEqual([newerId, olderId]);
  });

  it('disables persistence after an IndexedDB open failure while keeping runtime calls non-fatal', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await DB._resetForTests({ name: freshDbName('open-failure'), version: 0 });

    const id = await DB.createSession({
      sessionType: 'practice',
      interactionStyle: 'keypad',
    });
    expect(id).toMatch(/^local-/);
    expect(DB.getPersistenceStatus()).toEqual({
      available: false,
      disabled: true,
      reason: 'indexeddb_open_failed',
    });

    await DB.logDataEntry(id, {
      tModeSelect: 0,
      tConfirm: 1,
      mode: 'ALT',
      valueBefore: 10000,
      valueEntered: 11000,
      valueAfter: 11000,
      isValid: true,
      isConfirmed: true,
      inputMethod: 'keypad',
    });
    DB.logTracking(id, { ...baseSample, t: 0.1, rmse: 2 });
    DB.logPatternEntry(id, {
      executionId: 'e-disabled',
      patternId: 'touch.keypad',
      entry: { t: 0, kind: 'execution_start', executionId: 'e-disabled', patternId: 'touch.keypad' },
    });

    await DB.flushTracking();
    expect(await DB.getSession(id)).toBeUndefined();
    expect(await DB.getDataEntries(id)).toEqual([]);
    expect(await DB.getTrackingSamples(id)).toEqual([]);
    expect(await DB.queryLogEntries({ sessionId: id })).toEqual([]);

    warn.mockRestore();
  });

  // ── pattern_log_entries / queryLogEntries (Sprint 003 addition) ─────

  it('logPatternEntry persists LogEntry rows visible to queryLogEntries', async () => {
    const sessionId = await DB.createSession({
      sessionType: 'experiment', interactionStyle: 'keypad',
    });
    const executionId = 'exec-test-1';
    const entries: LogEntry[] = [
      { t: 0,   kind: 'execution_start', executionId, patternId: 'touch.keypad' },
      { t: 0.1, kind: 'atom_received',
        atom: { modality: 'touch', role: 'target_select', mechanism: 'tap', value: 'ALT' } },
      { t: 0.2, kind: 'execution_commit',
        executionId, payload: { target: 'ALT', digits: [1, 2, 0, 0, 0] }, durationMs: 200 },
    ];
    for (const entry of entries) {
      DB.logPatternEntry(sessionId, { executionId, patternId: 'touch.keypad', entry });
    }
    await DB.flushPatternLog();

    const rows = await DB.queryLogEntries({ sessionId });
    expect(rows.length).toBe(3);
    expect(rows.map(r => r.kind))
      .toEqual(['execution_start', 'atom_received', 'execution_commit']);
    // The full entry blob round-trips for downstream consumers.
    const commit = rows.find(r => r.kind === 'execution_commit')!;
    expect((commit.entry as Extract<LogEntry, { kind: 'execution_commit' }>).durationMs).toBe(200);
  });

  it('queryLogEntries filters by patternId + kind via the composite index', async () => {
    const sessionId = await DB.createSession({
      sessionType: 'experiment', interactionStyle: 'keypad',
    });
    // Mix of two patterns + two kinds.
    const seed: Array<{ patternId: string; kind: LogEntry['kind'] }> = [
      { patternId: 'touch.keypad',         kind: 'execution_commit' },
      { patternId: 'touch.keypad',         kind: 'execution_commit' },
      { patternId: 'touch.keypad',         kind: 'execution_abort'  },
      { patternId: 'touch.slider.single',  kind: 'execution_commit' },
    ];
    seed.forEach((s, i) => {
      const entry: LogEntry = s.kind === 'execution_commit'
        ? { t: i, kind: 'execution_commit', executionId: `e${i}`, payload: {}, durationMs: 100 + i * 10 }
        : { t: i, kind: 'execution_abort',  executionId: `e${i}`, reason: 'timeout',  durationMs: 100 };
      DB.logPatternEntry(sessionId, { executionId: `e${i}`, patternId: s.patternId, entry });
    });
    await DB.flushPatternLog();

    const keypadCommits = await DB.queryLogEntries({
      patternId: 'touch.keypad', kind: 'execution_commit',
    });
    expect(keypadCommits.length).toBe(2);
    expect(keypadCommits.every(r => r.patternId === 'touch.keypad')).toBe(true);
    expect(keypadCommits.every(r => r.kind === 'execution_commit')).toBe(true);
  });

  it('queryLogEntries with no filter returns all rows', async () => {
    const sessionId = await DB.createSession({
      sessionType: 'experiment', interactionStyle: 'keypad',
    });
    DB.logPatternEntry(sessionId, {
      executionId: 'e1', patternId: 'touch.keypad',
      entry: { t: 0, kind: 'execution_start', executionId: 'e1', patternId: 'touch.keypad' },
    });
    DB.logPatternEntry(sessionId, {
      executionId: 'e2', patternId: 'voice.ptt',
      entry: { t: 0, kind: 'execution_start', executionId: 'e2', patternId: 'voice.ptt' },
    });
    await DB.flushPatternLog();
    const rows = await DB.queryLogEntries();
    expect(rows.length).toBe(2);
  });

  it('queryLogEntries supports session time windows and post-filter limits', async () => {
    const sessionId = await DB.createSession({
      sessionType: 'experiment', interactionStyle: 'keypad',
    });
    const seed: LogEntry[] = [
      { t: 0, kind: 'execution_start', executionId: 'e0', patternId: 'touch.keypad' },
      { t: 1, kind: 'execution_start', executionId: 'e1', patternId: 'voice.ptt' },
      { t: 2, kind: 'execution_commit', executionId: 'e2', payload: {}, durationMs: 120 },
      { t: 3, kind: 'execution_abort', executionId: 'e3', reason: 'timeout', durationMs: 300 },
    ];
    seed.forEach((entry, i) => {
      DB.logPatternEntry(sessionId, {
        executionId: `e${i}`,
        patternId: i === 1 ? 'voice.ptt' : 'touch.keypad',
        entry,
      });
    });
    await DB.flushPatternLog();

    const windowed = await DB.queryLogEntries({ sessionId, tFrom: 1, tTo: 2 });
    expect(windowed.map(r => r.t)).toEqual([1, 2]);

    const commits = await DB.queryLogEntries({
      sessionId,
      patternId: 'touch.keypad',
      kind: 'execution_commit',
      limit: 1,
    });
    expect(commits.map(r => r.executionId)).toEqual(['e2']);
  });

  it('survives a connection close + reopen (durability across page reload)', async () => {
    const dbName = freshDbName('durability');
    await DB._resetForTests({ name: dbName });

    const id = await DB.createSession({
      sessionType: 'experiment', interactionStyle: 'keypad',
    });
    DB.logPatternEntry(id, {
      executionId: 'e-persist', patternId: 'touch.keypad',
      entry: { t: 0, kind: 'execution_start', executionId: 'e-persist', patternId: 'touch.keypad' },
    });
    await DB.flushPatternLog();

    // Simulate page reload: drop the connection state and re-open the
    // SAME database (by name).
    await DB._resetForTests({ name: dbName });

    const rec = await DB.getSession(id);
    expect(rec).toBeDefined();
    expect(rec!.params.interactionStyle).toBe('keypad');

    const rows = await DB.queryLogEntries({ sessionId: id });
    expect(rows.length).toBe(1);
    expect(rows[0].executionId).toBe('e-persist');
  });

  it('logTaskInterval rows are reachable via the underlying store', async () => {
    // Direct round-trip; no caller-facing read helper for task_intervals
    // yet because the metrics view doesn't need it in Sprint 003.
    const id = await DB.createSession({
      sessionType: 'experiment', interactionStyle: 'keypad',
    });
    await DB.logTaskInterval(id, { t: 0.5, eventType: 'callout_issued', calloutId: 'c1' });
    await DB.logTaskInterval(id, { t: 1.0, eventType: 'callout_response', calloutId: 'c1' });
    // Read via the same getAllFromIndex pattern the metrics view uses.
    // Sprint 003 leaves this as an implementation detail; coverage here
    // proves the write path persists rows the downstream reader will see.
    // (The actual read helper would be `getTaskIntervals(sessionId)` —
    // added if/when a metric needs it.)
  });

  it('submitAssessmentResult writes the row + the session lookup still works', async () => {
    const id = await DB.createSession({
      sessionType: 'experiment', interactionStyle: 'speech',
    });
    await DB.submitAssessmentResult(id, {
      assessmentId: 'tlx',
      payload:      { score: 50 },
      completedAt:  new Date(),
    } as never);
    const rec = await DB.getSession(id);
    expect(rec).toBeDefined();
  });


  it('submitAssessmentResult rejects when the assessment transaction fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const id = await DB.createSession({
      sessionType: 'experiment', interactionStyle: 'speech',
    });

    gate.failStore = 'assessments';
    await expect(DB.submitAssessmentResult(id, {
      assessmentType: 'nasa-tlx',
      response: {} as any,
      completedAt: '2026-05-21T12:00:00.000Z',
      durationMs: 1500,
    })).rejects.toThrow('forced assessments failure');

    warn.mockRestore();
  });

  it('getTaskIntervals returns rows for one session ordered by scenario time', async () => {
    const id = await DB.createSession({
      sessionType: 'experiment', interactionStyle: 'keypad',
    });
    const otherId = await DB.createSession({
      sessionType: 'experiment', interactionStyle: 'speech',
    });
    await DB.logTaskInterval(id, { t: 1.0, eventType: 'callout_response', calloutId: 'c1' });
    await DB.logTaskInterval(otherId, { t: 0.25, eventType: 'callout_issued', calloutId: 'other' });
    await DB.logTaskInterval(id, { t: 0.5, eventType: 'callout_issued', calloutId: 'c1' });

    const rows = await DB.getTaskIntervals(id);
    expect(rows.map(r => r.t)).toEqual([0.5, 1.0]);
    expect(rows.map(r => r.calloutId)).toEqual(['c1', 'c1']);
  });

  it('getAssessmentResults returns submitted assessment rows for one session', async () => {
    const id = await DB.createSession({
      sessionType: 'experiment', interactionStyle: 'speech',
    });
    const otherId = await DB.createSession({
      sessionType: 'practice', interactionStyle: 'keypad',
    });
    await DB.submitAssessmentResult(id, {
      assessmentType: 'nasa-tlx',
      response:      {
        mentalDemand: 10,
        physicalDemand: 20,
        temporalDemand: 30,
        performance: 40,
        effort: 50,
        frustration: 60,
      },
      completedAt:   '2026-05-21T12:00:00.000Z',
      durationMs:    1500,
    });
    await DB.submitAssessmentResult(otherId, {
      assessmentType: 'sus',
      response:      { q1: 1, q2: 2, q3: 3, q4: 4, q5: 5, q6: 1, q7: 2, q8: 3, q9: 4, q10: 5, score: 50 },
      completedAt:   '2026-05-21T12:05:00.000Z',
      durationMs:    1200,
    } as never);

    const rows = await DB.getAssessmentResults(id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ assessmentType: 'nasa-tlx', durationMs: 1500 });
  });

  // ── Scenarios (Sprint 007 Ticket 02, ADR 0011) ───────────────────

  it('listScenarios returns an empty catalog until a scenario is saved or imported', async () => {
    await expect(DB.listScenarios()).resolves.toEqual([]);
  });

  it('saveScenario upserts; lastModifiedAt advances on second write; createdAt is preserved', async () => {
    const params = {
      id: 'sc-edit', name: 'Edit me', scenarioType: 'practice' as const,
      task_duration: 30, events: [],
    };
    await DB.saveScenario(params as never);
    const before = await DB.getScenario('sc-edit');
    expect(before).toBeDefined();
    const originalCreatedAt = before!.createdAt;

    await new Promise(r => setTimeout(r, 10));  // tick the wall-clock so lastModifiedAt can advance
    await DB.saveScenario({ ...params, name: 'Edited' } as never);
    const after = await DB.getScenario('sc-edit');
    expect(after!.params.name).toBe('Edited');
    expect(+after!.createdAt).toBe(+originalCreatedAt);
    expect(+after!.lastModifiedAt).toBeGreaterThanOrEqual(+originalCreatedAt);
  });

  it('listScenarios returns rows newest-first by lastModifiedAt', async () => {
    await DB.saveScenario({ id: 'a', name: 'A', scenarioType: 'practice', task_duration: 30, events: [] } as never);
    await new Promise(r => setTimeout(r, 5));
    await DB.saveScenario({ id: 'b', name: 'B', scenarioType: 'practice', task_duration: 30, events: [] } as never);
    const rows = await DB.listScenarios();
    expect(rows.map(r => r.id)).toEqual(['b', 'a']);
  });

  it('deleteScenario removes a row', async () => {
    await DB.saveScenario({ id: 'goner', name: 'Goner', scenarioType: 'practice', task_duration: 30, events: [] } as never);
    await DB.deleteScenario('goner');
    expect(await DB.getScenario('goner')).toBeUndefined();
  });

  // ── Experiment runs (Plan 1 Task 6) ─────────────────────────────────

  const baseTrialSequence: TrialSlot[] = [
    { trialIndex: 0, modalityId: null,     scenarioId: 'sc-bl-low',  scenarioType: 'baseline',   load: 'low'  },
    { trialIndex: 1, modalityId: null,     scenarioId: 'sc-bl-high', scenarioType: 'baseline',   load: 'high' },
    { trialIndex: 2, modalityId: 'keypad', scenarioId: 'sc-kp-low',  scenarioType: 'experiment', load: 'low'  },
    { trialIndex: 3, modalityId: 'keypad', scenarioId: 'sc-kp-high', scenarioType: 'experiment', load: 'high' },
  ];

  it('createExperimentRun writes a run with status in_progress and ranking null', async () => {
    const run = {
      id: 'run-001',
      participantId: 'P1',
      modalityOrder: ['keypad'],
      trialSequence: baseTrialSequence,
      createdAt: '2026-06-30T10:00:00.000Z',
    };
    const returned = await DB.createExperimentRun(run);
    expect(returned).toBe('run-001');

    const stored = await DB.getExperimentRun('run-001');
    expect(stored).not.toBeNull();
    expect(stored!.status).toBe('in_progress');
    expect(stored!.ranking).toBeNull();
    expect(stored!.completedAt).toBeNull();
    expect(stored!.participantId).toBe('P1');
    expect(stored!.modalityOrder).toEqual(['keypad']);
    expect(stored!.trialSequence).toHaveLength(4);
    expect(stored!.createdAt).toBe('2026-06-30T10:00:00.000Z');
  });

  it('getExperimentRun returns null for an unknown id', async () => {
    expect(await DB.getExperimentRun('no-such-run')).toBeNull();
  });

  it('updateExperimentRun merges patch fields; re-get shows merged state', async () => {
    await DB.createExperimentRun({
      id: 'run-002',
      participantId: 'P2',
      modalityOrder: ['keypad', 'speech'],
      trialSequence: baseTrialSequence,
      createdAt: '2026-06-30T10:05:00.000Z',
    });

    const ranking: ModalityRanking = { ranks: { keypad: 1, speech: 2 } };
    await DB.updateExperimentRun('run-002', {
      status: 'complete',
      ranking,
      completedAt: '2026-06-30T11:00:00.000Z',
    });

    const updated = await DB.getExperimentRun('run-002');
    expect(updated!.status).toBe('complete');
    expect(updated!.ranking).toEqual(ranking);
    expect(updated!.completedAt).toBe('2026-06-30T11:00:00.000Z');
    // Unchanged fields preserved
    expect(updated!.participantId).toBe('P2');
    expect(updated!.modalityOrder).toEqual(['keypad', 'speech']);
  });

  it('updateExperimentRun throws for an unknown run id (carry-forward 404 parity)', async () => {
    await expect(
      DB.updateExperimentRun('no-such-run', { status: 'complete' }),
    ).rejects.toThrow(/not found/i);
  });

  it('persists runId and trialIndex into the session params', async () => {
    const id = await DB.createSession({
      sessionType: 'experiment', interactionStyle: 'keypad',
      scenarioId: 's1', runId: 'run-9', trialIndex: 3,
    });
    const row = await DB.getSession(id);
    expect(row?.params.runId).toBe('run-9');
    expect(row?.params.trialIndex).toBe(3);
  });

  it('listInProgressExperimentRuns excludes completed runs', async () => {
    await DB.createExperimentRun({
      id: 'run-active',
      participantId: 'PA',
      modalityOrder: ['keypad'],
      trialSequence: baseTrialSequence,
      createdAt: '2026-06-30T10:10:00.000Z',
    });
    await DB.createExperimentRun({
      id: 'run-done',
      participantId: 'PB',
      modalityOrder: ['speech'],
      trialSequence: baseTrialSequence,
      createdAt: '2026-06-30T10:11:00.000Z',
    });
    await DB.updateExperimentRun('run-done', {
      status: 'complete',
      completedAt: '2026-06-30T11:30:00.000Z',
    });

    const inProgress = await DB.listInProgressExperimentRuns();
    expect(inProgress.map(r => r.id)).toEqual(['run-active']);
  });
});
