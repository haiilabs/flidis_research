import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { MIGRATIONS, SCHEMA_VERSION } from './schema.mjs';

export const DEFAULT_DATA_DIR = 'data';
export const DEFAULT_DB_PATH = resolve(DEFAULT_DATA_DIR, 'flidis.sqlite');

export function resolveDatabasePath(input = process.env.FLIDIS_DB_PATH) {
  return resolve(input?.trim() || DEFAULT_DB_PATH);
}

export function openFlidisDatabase(options = {}) {
  const dbPath = resolveDatabasePath(options.path);
  mkdirSync(dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA journal_mode = WAL;');
  runMigrations(db);
  return {
    db,
    path: dbPath,
    version: SCHEMA_VERSION,
  };
}

export function runMigrations(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      applied_at TEXT NOT NULL
    );
  `);
  const applied = new Set(
    db.prepare('SELECT version FROM schema_migrations').all().map(row => row.version),
  );

  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) continue;
    db.exec('BEGIN;');
    try {
      db.exec(migration.sql);
      db.prepare(
        'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)',
      ).run(migration.version, migration.name, new Date().toISOString());
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }
}

export function getPersistenceStatus(dbHandle) {
  const row = dbHandle.db.prepare('SELECT MAX(version) AS version FROM schema_migrations').get();
  const sessionCount = dbHandle.db.prepare('SELECT COUNT(*) AS count FROM sessions').get();
  const scenarioCount = dbHandle.db.prepare('SELECT COUNT(*) AS count FROM scenarios').get();
  return {
    available: true,
    disabled: false,
    driver: 'node:sqlite',
    databasePath: dbHandle.path,
    schemaVersion: Number(row?.version ?? 0),
    expectedSchemaVersion: SCHEMA_VERSION,
    counts: {
      sessions: Number(sessionCount?.count ?? 0),
      scenarios: Number(scenarioCount?.count ?? 0),
    },
  };
}
