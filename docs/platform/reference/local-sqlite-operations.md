# Local SQLite Operations

Status: Operational guide (schema v6; requires Node.js ≥ 22.13 for built-in `node:sqlite`)

FLIDIS now uses a project-local SQLite database for study-mode persistence. The browser no longer writes new sessions to the active browser profile's IndexedDB store in normal runtime. IndexedDB remains in the repository as a test adapter and possible migration source only.

## Daily Development

Start the full local stack:

```bash
npm run dev
```

This runs both services:

- Vite app: `http://127.0.0.1:5173`
- SQLite API: `http://127.0.0.1:8787`

The split commands are still available when you want separate terminals:

```bash
npm run dev:server
npm run dev:app
```

The browser talks directly to the SQLite API on port 8787 (not via the Vite dev proxy). Override `VITE_FLIDIS_API_BASE_URL` if the API is hosted elsewhere.

Before collecting participant data, check `http://127.0.0.1:8787/api/health` or use the in-app persistence banner. If the app shows "Persistence offline", do not start a study run; the participant window may continue to operate, but the run is not safely durable.

## Database Location

By default, the database is:

```text
data/flidis.sqlite
```

`data/` is ignored by git. To use a different database file:

```bash
FLIDIS_DB_PATH=/absolute/path/to/flidis.sqlite npm run dev
```

Useful environment variables:

- `FLIDIS_DB_PATH`: SQLite file path.
- `FLIDIS_HOST`: local API bind host, default `127.0.0.1`.
- `FLIDIS_PORT`: local API port, default `8787`.
- `VITE_FLIDIS_API_BASE_URL`: browser API base URL, default `http://127.0.0.1:8787`.

- `FLIDIS_ALLOWED_ORIGINS`: comma-separated browser origins the API accepts, default `http://127.0.0.1:5173,http://localhost:5173,http://127.0.0.1:4173,http://localhost:4173`. Requests from any other page get `403`, so other websites open in the same browser cannot read or change study data.
- `FLIDIS_API_TOKEN`: bearer token required on every route except `/api/health`. `npm run dev` generates a random one per run and passes it to the app as `VITE_FLIDIS_API_TOKEN`. If you start the server and app separately, set both to the same value (or leave both unset for origin-only protection).
- `VITE_FLIDIS_API_TOKEN`: token the browser app sends; must match `FLIDIS_API_TOKEN`.

If you change `FLIDIS_PORT`, set `VITE_FLIDIS_API_BASE_URL` to the same host and port before starting the app. If you serve the app from another origin, add it to `FLIDIS_ALLOWED_ORIGINS`.

The server refuses to start on a non-loopback `FLIDIS_HOST` (for example `0.0.0.0` for a lab network) unless `FLIDIS_API_TOKEN` is set.

## Backups

For a clean backup, stop the local server and copy `data/flidis.sqlite`.

If the server must stay open, copy the whole SQLite file set together:

```text
data/flidis.sqlite
data/flidis.sqlite-wal
data/flidis.sqlite-shm
```

Never commit those files. Treat them as participant-study data.

## Schema Migrations

FLIDIS runs schema migrations automatically on server start. Each migration is idempotent: it is skipped if the `schema_migrations` table already records the version as applied. You do not need to run any manual migration command.

Current schema versions:

| Version | What it adds |
|---|---|
| v1 | Initial schema: `sessions`, `tracking_samples`, `data_entries`, `task_intervals`, `assessments`, `pattern_log_entries`, `scenarios`, `schema_migrations`. |
| v2 | `gaze_samples` table. |
| v3 | `sessions.participant_id` VIRTUAL generated column + `idx_sessions_participant_id` index (ADR 0029, 2026-06-10). |
| v4 | `experiment_runs` table (`idx_experiment_runs_status`) + `sessions.run_id` VIRTUAL generated column and `idx_sessions_run_id` index (ADR 0034). |
| v5 | `recognizer_events` table (`idx_recognizer_session_id`, `idx_recognizer_session_t`) for `voice.handsfree` speech-recognizer telemetry. |
| v6 | Rebuilds `recognizer_events` with `FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE` (matching all other per-session tables). |

**Before upgrading a study machine** (pulling a build that bumps the schema version), back up the entire SQLite file set together:

```text
data/flidis.sqlite
data/flidis.sqlite-wal
data/flidis.sqlite-shm
```

The three files must be copied as a unit while the server is stopped. A partial backup (SQLite file only, missing WAL) can be silently incomplete. Treat the file set as a single artefact.

## IndexedDB Cutover

Sprint 011 starts a fresh SQLite database by default. Existing browser-local IndexedDB data is not migrated automatically and is not used as a silent fallback.

If you need data from an older browser profile:

1. Open the old browser/profile and export any needed scenarios or results from the app before switching workflows.
2. Re-import scenarios through the scenario builder.
3. Keep old session/result exports as archival evidence; do not mix them into the new SQLite database unless an explicit import tool is added.

The import path is intentionally deferred rather than automatic. Automatic fallback would recreate the "two browsers, two realities" problem Sprint 011 is removing.
