# ADR 0022 - Local SQLite persistence

Status: Accepted  
Date: 2026-05-22  
Supersedes: [ADR 0006](0006-indexeddb-persistence.md) for new persistence work

## Context

ADR 0006 chose IndexedDB because Sprint 003 needed durable persistence without a backend process. That was the right move for early iteration: the app stayed static-browser runnable, tests could use fake IndexedDB, and the central `DB` adapter kept callers isolated from the storage choice.

Sprint 010 changed the operational reality. FLIDIS is now a study instrument with a researcher window, launched participant windows, generated participant blocks, post-session assessments, and participant/session-first results review. The user observed that different browsers or browser profiles feel like separate products. That is not a UI illusion; IndexedDB is scoped to browser/profile/origin, so Chrome, Edge, Firefox, private windows, and alternate localhost origins each get their own scenarios and results.

That split creates research risk:

- a researcher can author scenarios in one browser and launch/run in another with an empty database;
- participant and researcher windows can diverge silently if they are not in the same browser profile;
- pilot data can be stranded in the wrong profile;
- debugging results becomes harder because the persistence boundary is invisible to the operator.

The current codebase is ready for a storage swap because all persistence flows already go through `src/app/utils/db.ts`.

## Decision

Make a local SQLite database, served by a local Node HTTP process, the canonical FLIDIS persistence layer for Sprint 011 onward.

- The browser app talks to a local API server through `fetch`.
- The SQLite file is stored under a project-local data directory by default, e.g. `data/flidis.sqlite`.
- The server owns schema creation and migrations.
- The client-facing `DB` API remains the compatibility boundary for app code.
- High-volume tracking and pattern-log writes remain buffered on the browser side, but flush to the local server.
- IndexedDB is not a long-term fallback for study mode. It may be read by a migration/import tool during Sprint 011, but new study data should not be split between IDB and SQLite.
- If the local server is unavailable, study-mode UI must surface that clearly before data collection starts.

## Consequences

- Researcher and participant browser windows share one persistence store across browsers and profiles.
- Scenario authoring, participant execution, assessment capture, results review, and export use the same database file.
- Cohort export and analysis queries become simpler because SQL can aggregate across sessions without pulling every row into browser memory.
- Backups become concrete: copy the SQLite file.
- The app is no longer truly zero-infra for study use; a local server must run alongside Vite or the built frontend.
- Dev/test setup needs a server/database lifecycle and test database isolation.
- Existing IDB data needs either an explicit import path or an explicit fresh-cutover decision.

## Implementation Shape

The server should expose routes matching the existing `DB` adapter methods rather than leaking arbitrary SQL into the app:

- sessions: create, get, list, finalise, orphan recovery;
- tracking samples: buffered batch insert, list by session;
- data entries: insert, list by session;
- task intervals: insert, list by session;
- assessments: insert, list by session;
- pattern log entries: buffered batch insert, filtered query;
- scenarios: list, get, save, delete.

The first schema should preserve the current logical stores:

- `sessions`
- `tracking_samples`
- `data_entries`
- `task_intervals`
- `assessments`
- `pattern_log_entries`
- `scenarios`
- `schema_migrations`

JSON-heavy columns such as scenario params, tracking sample payloads, assessment responses, and interpreter entries can initially be stored as JSON text with indexed scalar columns for the existing query paths. Normalisation can happen later if analysis demands it.

## Alternatives Considered

### Keep IndexedDB and add browser-profile warnings

Rejected. Warnings would explain the problem but not remove it. The study workflow needs one shared local truth.

### Keep IndexedDB as automatic fallback

Rejected for study mode. A transparent fallback would preserve the exact split-brain failure mode that triggered this ADR. A deliberate migration source is acceptable; a silent fallback is not.

### Use SQLite-WASM in the browser

Rejected for this sprint. It would keep a static app but still lives inside browser storage unless paired with OPFS/export discipline. That does not cleanly solve cross-browser researcher/participant workflows.

### Use a remote hosted backend

Deferred. A remote backend may eventually help multi-site studies, but Sprint 011 needs a reliable single-workstation research setup with minimal auth and deployment overhead.

## Follow-ups

- Implement the local server skeleton and migration runner.
- Replace the browser-side IDB adapter with a fetch-backed adapter.
- Decide whether to ship an IDB-to-SQLite import tool or start fresh at the Sprint 011 cutover.
- Run a full participant block pilot against SQLite before broadening exports or analysis tooling.
