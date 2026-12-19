import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';

import { openFlidisDatabase, getPersistenceStatus } from './database.mjs';
import { SCHEMA_VERSION } from './schema.mjs';

let tempDirs = [];

async function tempDbPath() {
  const dir = await mkdtemp(join(tmpdir(), 'flidis-sqlite-'));
  tempDirs.push(dir);
  return join(dir, 'test.sqlite');
}

afterEach(async () => {
  for (const dir of tempDirs) {
    await rm(dir, { recursive: true, force: true });
  }
  tempDirs = [];
});

describe('local SQLite database skeleton', () => {
  it('creates the initial schema and records the migration', async () => {
    const handle = openFlidisDatabase({ path: await tempDbPath() });
    try {
      const tables = handle.db.prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
      ).all().map(row => row.name);

      expect(tables).toEqual(expect.arrayContaining([
        'assessments',
        'data_entries',
        'gaze_samples',
        'pattern_log_entries',
        'recognizer_events',
        'scenarios',
        'schema_migrations',
        'sessions',
        'task_intervals',
        'tracking_samples',
      ]));
      expect(handle.db.prepare('SELECT MAX(version) AS version FROM schema_migrations').get().version).toBe(SCHEMA_VERSION);
    } finally {
      handle.db.close();
    }
  });

  it('reports local persistence status and database counts', async () => {
    const handle = openFlidisDatabase({ path: await tempDbPath() });
    try {
      handle.db.prepare(
        'INSERT INTO sessions (id, created_at, params_json) VALUES (?, ?, ?)',
      ).run('session-1', '2026-05-22T12:00:00.000Z', JSON.stringify({ sessionType: 'experiment' }));
      handle.db.prepare(
        'INSERT INTO scenarios (id, created_at, last_modified_at, params_json) VALUES (?, ?, ?, ?)',
      ).run('scenario-1', '2026-05-22T12:00:00.000Z', '2026-05-22T12:00:00.000Z', JSON.stringify({ scenarioType: 'experiment' }));

      expect(getPersistenceStatus(handle)).toMatchObject({
        available: true,
        disabled: false,
        driver: 'node:sqlite',
        schemaVersion: SCHEMA_VERSION,
        expectedSchemaVersion: SCHEMA_VERSION,
        counts: {
          sessions: 1,
          scenarios: 1,
        },
      });
    } finally {
      handle.db.close();
    }
  });
});
