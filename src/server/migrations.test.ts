// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// @ts-ignore — plain .mjs modules have no declaration files
import { openFlidisDatabase } from './database.mjs';
// @ts-ignore — plain .mjs modules have no declaration files
import { SCHEMA_VERSION, MIGRATIONS } from './schema.mjs';

let tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
  tempDirs = [];
});

describe('migration v3 — sessions.participant_id', () => {
  it('adds an indexed generated column readable by plain SQL', () => {
    const dir = mkdtempSync(join(tmpdir(), 'flidis-mig-'));
    tempDirs.push(dir);
    const handle = openFlidisDatabase({ path: join(dir, 'test.sqlite') });

    handle.db.prepare(
      'INSERT INTO sessions (id, created_at, params_json) VALUES (?, ?, ?)',
    ).run('s1', new Date().toISOString(), JSON.stringify({ participantId: 'P07', scenarioId: 'sc1' }));

    const row = handle.db.prepare(
      'SELECT participant_id FROM sessions WHERE id = ?',
    ).get('s1') as any;
    expect(row.participant_id).toBe('P07');

    const indexes = handle.db.prepare("PRAGMA index_list('sessions')").all();
    expect(indexes.map((i: any) => i.name)).toContain('idx_sessions_participant_id');
    handle.db.close();
  });

  it('is idempotent on an already-migrated database', () => {
    const dir = mkdtempSync(join(tmpdir(), 'flidis-mig2-'));
    tempDirs.push(dir);
    const path = join(dir, 'test.sqlite');
    openFlidisDatabase({ path }).db.close();
    const reopened = openFlidisDatabase({ path });
    const appliedVersion = reopened.db
      .prepare('SELECT MAX(version) AS version FROM schema_migrations')
      .get();
    expect(appliedVersion.version).toBe(SCHEMA_VERSION);
    reopened.db.close();
  });
});

describe('migration v4 — experiment_runs table + sessions.run_id', () => {
  it('creates experiment_runs and a run_id column on sessions', () => {
    const dir = mkdtempSync(join(tmpdir(), 'flidis-mig4-'));
    tempDirs.push(dir);
    const handle = openFlidisDatabase({ path: join(dir, 'test.sqlite') });
    expect(MIGRATIONS.find((m: { version: number; name: string }) => m.version === 4)?.name).toBe('experiment-runs');

    // table_info returns all columns including real columns for experiment_runs
    const cols = handle.db.prepare('PRAGMA table_info(experiment_runs)').all().map((r: any) => r.name);
    expect(cols).toEqual(expect.arrayContaining([
      'id', 'participant_id', 'status', 'modality_order_json',
      'trial_sequence_json', 'ranking_json', 'created_at', 'completed_at',
    ]));

    // table_xinfo includes virtual generated columns (table_info omits them in node:sqlite)
    const sessionCols = handle.db.prepare('PRAGMA table_xinfo(sessions)').all().map((r: any) => r.name);
    expect(sessionCols).toContain('run_id');

    handle.db.close();
  });

  it('run_id virtual column extracts runId from params_json', () => {
    const dir = mkdtempSync(join(tmpdir(), 'flidis-mig4b-'));
    tempDirs.push(dir);
    const handle = openFlidisDatabase({ path: join(dir, 'test.sqlite') });

    handle.db.prepare(
      'INSERT INTO sessions (id, created_at, params_json) VALUES (?, ?, ?)',
    ).run('s2', new Date().toISOString(), JSON.stringify({ runId: 'run-abc', scenarioId: 'sc1' }));

    const row = handle.db.prepare(
      'SELECT run_id FROM sessions WHERE id = ?',
    ).get('s2') as any;
    expect(row.run_id).toBe('run-abc');

    const indexes = handle.db.prepare("PRAGMA index_list('sessions')").all();
    expect(indexes.map((i: any) => i.name)).toContain('idx_sessions_run_id');

    handle.db.close();
  });
});

describe('migration v6 — recognizer_events foreign key cascade', () => {
  it('enforces ON DELETE CASCADE from sessions to recognizer_events', () => {
    const dir = mkdtempSync(join(tmpdir(), 'flidis-mig6-'));
    tempDirs.push(dir);
    const handle = openFlidisDatabase({ path: join(dir, 'test.sqlite') });

    const fks = handle.db.prepare('PRAGMA foreign_key_list(recognizer_events)').all() as any[];
    expect(fks).toEqual(expect.arrayContaining([
      expect.objectContaining({
        table: 'sessions',
        from: 'session_id',
        to: 'id',
        on_delete: 'CASCADE',
      }),
    ]));

    handle.db.prepare(
      'INSERT INTO sessions (id, created_at, params_json) VALUES (?, ?, ?)',
    ).run('s-rec', new Date().toISOString(), JSON.stringify({ sessionType: 'experiment' }));
    handle.db.prepare(
      'INSERT INTO recognizer_events (session_id, t, event_json) VALUES (?, ?, ?)',
    ).run('s-rec', 1.5, JSON.stringify({ type: 'start', t: 1.5 }));

    expect(
      (handle.db.prepare('SELECT COUNT(*) AS n FROM recognizer_events WHERE session_id = ?').get('s-rec') as any).n,
    ).toBe(1);

    handle.db.prepare('DELETE FROM sessions WHERE id = ?').run('s-rec');

    expect(
      (handle.db.prepare('SELECT COUNT(*) AS n FROM recognizer_events WHERE session_id = ?').get('s-rec') as any).n,
    ).toBe(0);

    handle.db.close();
  });
});
