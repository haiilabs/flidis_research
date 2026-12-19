# FLIDIS

**Flight Deck Interaction Simulator (FLIDIS — v1.0 Research Edition)** — an open-source, browser-based
multimodal human-factors experimental testbed for studying how secondary
interface modalities (touch, voice, and physical controls) interact with
continuous manual control under varying task load.

Built in React, Vite, and TypeScript with a local Node/SQLite persistence API,
FLIDIS was developed as the empirical instrument for an MSc thesis at Cranfield
University (N = 18 cohort, 108 dual-task + 36 baseline sessions; published as an
ICMI 2026 Demo) and is structured for open-source replication, inspection, and
extension by the human-factors and multimodal-interaction research communities.

## Capabilities at a Glance

- **Primary flight display (PFD) & host scaffold (`PFDHost`)**: Shared flight
  display, session controls, modality panel host, callouts, gaze capture,
  post-task assessment handoff, and structured logging under a single route tree
  with an in-window dev-vs-participant toggle (`useParticipantMode`).
- **Continuous manual-control primary tasks (`src/app/sim/`)**:
  - **Regulator** (canonical compensatory tracking, `Y_c(s) = K/s` with
    asymmetric axis gains `K_PITCH = 15 °/s`, `K_ROLL = 20 °/s`, ADR 0026) driven
    by a deterministic, seeded (`mulberry32`) sum-of-sines rate disturbance with
    two presets — **`low`** (7 non-harmonic frequencies, **2.0 °/s RMS**) and
    **`high`** (10 frequencies, **4.0 °/s RMS**) — and a 4 s raised-cosine onset
    envelope. See [regulator-task.md](docs/platform/reference/regulator-task.md)
    and [regulator-control-system.md](docs/platform/reference/regulator-control-system.md).
  - Additional catalog tasks: `attitude-tracking` (pursuit) and
    `precision-acquisition`.
- **Multimodal secondary interaction catalog (`MODALITY_REGISTRY`)**: Seven
  transactional interaction modalities across touch, voice, and physical
  controls. The default study configuration exposes three modalities
  (**Touch Keypad**, **Hands-Free Voice**, **Joystick Keypad**) in
  participant-facing pickers via a `hidden` flag (ADR 0020), while keeping
  **Multi-Slider**, **Single-Slider**, **Direct Touch Tape**, and **Push-to-Talk
  Voice** fully registered for routing, metrics, and tests.
- **Model-free, McRuer-aligned control metrics**: Online time-weighted RMSE,
  NRMSE, and McRuer stick energy/RMS (`∫u² dt`), paired with derive-on-read
  spectral metrics computed via targeted Goertzel DFT over the steady-state
  window — **Coherent Control Fraction (`CCF`)**, **Corrective Coherent Fraction
  (`CCF_corrective`)**, and **Disturbance Rejection Ratio (`DRR`)** — with
  tracking-loss void accounting (ADR 0023, ADR 0029). See
  [control-metrics.md](docs/platform/reference/control-metrics.md).
- **Two-path eye tracking (`src/app/utils/gaze/`)**:
  - **Tobii Eye Tracker 5** (lab-grade primary path via local WebSocket bridge,
    ADR 0025): validated across 108/108 experiment sessions in the N = 18 study
    cohort, with runtime AOI measurement (PFD, attitude, tapes, callout banner,
    control panel).
  - **WebGazer** (webcam fallback, ADR 0024): retained behind the same
    `GazeAdapter` contract for no-hardware trials; not validated in a live study.
- **Guided experiment runner (`/experiment`)**: Runs a counterbalanced 8-trial
  within-subject block (2 baselines + 6 load × modality trials) with trial-level
  resumption (`experiment_runs` table), per-trial NASA-TLX + MRQ overlays, and
  end-of-block FLIDIS-Usability + cross-modality ranking (ADR 0033, ADR 0034).
- **Scenario builder (`/scenarios`) & results inspector (`/results`)**:
  Structured scenario authoring, participant- and session-first drilldown,
  callout attribution timeline, gaze heatmaps/AOI tables, and R/Python-ready
  cohort CSV/JSON exports.
- **Local SQLite persistence & security (`src/server/`)**: Zero-external-DB
  local persistence using Node's built-in `node:sqlite` (schema v6, 10 domain
  tables with `ON DELETE CASCADE` foreign keys), startup orphan recovery,
  fail-closed offline banner (ADR 0015, ADR 0022), strict `Origin` allowlisting,
  and per-run bearer-token auth (`FLIDIS_API_TOKEN` / `VITE_FLIDIS_API_TOKEN`)
  with a hard refusal to bind non-loopback interfaces without a token.
- **Structural specification language & predictor (experimental research module)**:
  Ten-pattern catalog (`src/app/spec/patterns/`), pure TypeScript transactional
  interpreter (`src/app/spec/interpreter/`), deterministic derived Wickens 4D
  channel load (`deriveAtomChannelLoad`, ADR 0027), and the FLIDIS Layered
  Interference Account predictor (`flidisPredictor.ts` / `predictionSets.ts`,
  Sets 1–4). *Note: CompSpec and the LIA predictor are implemented and
  test-guarded in v2.2, but are currently paused as an experimental research
  track separate from the core empirical study and v1.0 open-source baseline.*

## Tech Stack & Prerequisites

| Layer | Implementation |
| --- | --- |
| Runtime prerequisite | **Node.js ≥ 22.13** (required for built-in `node:sqlite`; CI runs Node 24) |
| App shell | React 18 + Vite 6 + TypeScript 5 |
| Routing & styling | React Router 7 + Tailwind CSS v4 |
| Persistence | Local Node HTTP API + `node:sqlite` (`127.0.0.1:8787`, `data/flidis.sqlite`); IndexedDB (`fake-indexeddb`) in test mode |
| Interaction engine | Structural pattern specs + pure TypeScript transactional interpreter |
| Gaze | `GazeAdapter` facade: Tobii Eye Tracker 5 (local WS bridge) + WebGazer (webcam fallback) |
| Testing | Vitest + Testing Library + jsdom (95 test suites) |
| Demo seeding | `scripts/seed-demo.mjs` — deterministic synthetic 8-trial bot-pilot cohort (`DEMO001`) |

## Running Locally

Install dependencies:

```bash
npm ci
```

Optionally seed a deterministic synthetic demo dataset (`DEMO001`, 8 trials across low/high × 3 modalities) so `/results` and cohort exports are immediately populated:

```bash
npm run seed:demo
```

Start the full local stack (SQLite API on `127.0.0.1:8787` + Vite app on `127.0.0.1:5173`, with an auto-generated per-run bearer token):

```bash
npm run dev
```

Or run the server and frontend in separate terminals:

```bash
npm run dev:server
npm run dev:app
```

*(If starting separately with token auth enabled, set matching `FLIDIS_API_TOKEN` and `VITE_FLIDIS_API_TOKEN` values; see [local-sqlite-operations.md](docs/platform/reference/local-sqlite-operations.md).)*

Run checks and build:

```bash
npm run typecheck
npm test
npm run check:docs
npm run check:hygiene
npm run build
npm run preview
```

## Project Layout

```text
flidis/
  index.html
  package.json
  vite.config.ts
  vitest.config.ts
  scripts/                    seed-demo, check-doc-timing, check-public-hygiene,
                              copy-webgazer-assets, dump-session
  src/
    main.tsx
    app/
      App.tsx                 Persistence-status probe + banner + router
      routes.ts               Single route tree under Root
      assessments/            Registry & types (NASA-TLX, MRQ, SUS, FLIDIS-Usability)
      config/                 Joystick mapping config
      context/                Theme context
      experiment/             Guided 8-trial runner, Latin-square counterbalancing, end-block flow
      components/
        pfd/                  PFDHost, hooks, flight instruments, SessionBar, TrackingTask
        pfd/modalities/       Touch, voice, joystick, direct controls + MODALITY_REGISTRY
        assessments/          NASA-TLX, MRQ, SUS, FLIDIS-Usability overlays
        gaze/                 GazeCalibrator + TobiiIcon
        joystick/             Joystick calibration wizard/dialog
      hooks/                  Flight physics, primary control task, scenario engine, speech, gamepad
      pages/                  Home, PFD, ExperimentRunner, Results, ResultsSession,
                              ParticipantSummary, Scenarios, GazeCheck, Root
      scenarios/              Scenario types, defaults, compilation, validation
      sim/                    Regulator/pursuit/acquisition tasks, sum-of-sines, Goertzel CCF/DRR
      spec/                   Structural spec types, validation, derived channel-load (ADR 0027)
      spec/patterns/          10-pattern catalog (3 continuous primary + 7 transactional secondary)
      spec/interpreter/       Pure TS transactional pattern interpreter + React hook
      utils/                  DB boundary (SQLite client + IDB test adapter), metrics, CSV/JSON
                              export, gaze adapters/analysis, tracking-loss policy, capture reports,
                              experimental FLIDIS predictor (Sets 1–4)
    server/                   Local SQLite API server (node:sqlite)
      index.mjs               Entrypoint — binds 127.0.0.1:8787
      dev-all.mjs             Joint dev orchestrator (generates per-run API token)
      http.mjs                HTTP routing, CORS, payload-size cap (16 MB)
      security.mjs            Origin allowlist, bearer-token verification, non-loopback bind guard
      api.mjs                 Persistence routes (sessions, tracking, gaze, runs, recognizer, etc.)
      database.mjs            SQLite bootstrap + idempotent migration runner
      schema.mjs              SQLite schema v6 (10 domain tables + schema_migrations)
  docs/
    adr/                      Architecture Decision Records 0001–0039 (index: docs/adr/README.md)
    platform/                 Engineering docs and open-source release plan
      reference/              Authoritative system, data, metric, and operations references
    reports/                  Synthetic TS↔Python parity & predictor golden test fixtures
```

## Architecture Overview

### Host & Modality Composition

`PFDHost` (`src/app/components/pfd/PFDHost.tsx`) is a shared scaffold composed
over focused hooks under `src/app/components/pfd/hooks/`:

- `useSessionLifecycle` — session start, abandon, finalise, and single-owner closeout.
- `useGazeSession` — gaze sink routing, AOI capture, and watchdog/outcome tracking.
- `useLogPersistence` — incremental interpreter-log flush and continuous-window emission.
- `usePostSessionFlow` — post-trial assessment overlays and capture-integrity checklist.
- `useParticipantMode`, `useControlPanelSide`, `useBenchTelemetry` — participant/dev view gating, handedness panel-side toggle, and voice-recognizer bench logging.

`MODALITY_REGISTRY` (`src/app/components/pfd/modalities/index.ts`) binds each
modality ID to its structural `Pattern` spec and React `Controls` component.
Participant-facing pickers render `VISIBLE_MODALITIES` (excluding `hidden: true`
entries), while route resolution, metrics, persistence, and tests resolve the
full registry via `getModality()`.

### Spec Layer & Interpreter

Pattern specs describe interaction structure independently of UI code: channel,
role sequence, mechanism, encoding/mapping, temporal profile, feedback,
confirmation strategy, and accumulator/abort rules. Atom-level Wickens 4D
channel-load is **derived deterministically from atom structure** via
`deriveAtomChannelLoad()` (`src/app/spec/deriveAtomLoad.ts`, ADR 0027) and
aggregated into `channel_load_summary` — atom specs carry no hand-authored load
literals. The validator (`src/app/spec/validate.ts`) checks every catalog spec
at module load.

The interpreter (`src/app/spec/interpreter/`) executes transactional patterns
synchronously via `fireAtom()`, maintaining cursor state, accumulator writes,
and structured log entries persisted to `pattern_log_entries`. Continuous
primary tasks are simulator-driven rather than interpreter-driven
(`createExecution` rejects continuous patterns per ADR 0008); per-frame state
flows through `src/app/sim/primaryControl.ts` into `tracking_samples`.

## Documentation Map

- [docs/platform/README.md](docs/platform/README.md) — platform engineering index.
- [docs/platform/open-source-plan.md](docs/platform/open-source-plan.md) — open-source release cleanup, bug-fix gates, and v1.0 vs. v2.0 scope.
- [docs/platform/reference/databook.md](docs/platform/reference/databook.md) — complete data contract: SQLite schema v5, joins, derived datasets, quality flags, and SQL queries.
- [docs/platform/reference/regulator-task.md](docs/platform/reference/regulator-task.md) — compensatory tracking primary task and sum-of-sines disturbance design.
- [docs/platform/reference/regulator-control-system.md](docs/platform/reference/regulator-control-system.md) — end-to-end rate-plant signal path, `TrackingSample` contract, and control-theoretic limitations.
- [docs/platform/reference/control-metrics.md](docs/platform/reference/control-metrics.md) — McRuer-aligned metric definitions (stick energy/RMS, `CCF`, `CCF_corrective`, `DRR`, time-weighted RMSE).
- [docs/platform/reference/local-sqlite-operations.md](docs/platform/reference/local-sqlite-operations.md) — local SQLite stack, security env vars, backups, and schema migrations v1–v5.
- [docs/platform/reference/persistence.md](docs/platform/reference/persistence.md) — historical IndexedDB persistence contract (retained as the Vitest test adapter).
- [docs/platform/reference/spec-language.md](docs/platform/reference/spec-language.md) — structural specification language vocabulary and v2.2 conventions.
- [docs/platform/reference/interpreter.md](docs/platform/reference/interpreter.md) — transactional pattern interpreter contract and execution log shape.
- [docs/platform/reference/tobii-how-to.md](docs/platform/reference/tobii-how-to.md) — Tobii Eye Tracker 5 lab setup and WebSocket bridge.
- [docs/platform/reference/webgazer-how-to.md](docs/platform/reference/webgazer-how-to.md) — WebGazer webcam fallback setup and AOI analysis primitives.
- [docs/platform/reference/flidis-predictor.md](docs/platform/reference/flidis-predictor.md) — experimental FLIDIS Layered Interference Account predictor (Sets 1–4).
- [docs/platform/reference/tutorial-keypad-to-wickens.md](docs/platform/reference/tutorial-keypad-to-wickens.md) — worked walkthrough from a keypad tap to persisted logs and attribution.
- [docs/adr/README.md](docs/adr/README.md) — Architecture Decision Records (ADRs 0001–0039).

## Development & Data-Integrity Notes

- **Persistence boundary (`src/app/utils/db.ts`)**: Selects `db.indexeddb.ts` (`fake-indexeddb`) when `MODE === 'test'` and `serverDbClient.ts` (local SQLite API) in dev/prod. Before running participants, confirm the persistence banner is clear (ADR 0015 fail-closed workflow).
- **Study data hygiene**: `data/` is gitignored and holds local SQLite study databases and participant files. Never commit participant-level databases, demographics, or per-participant exports when publishing an open-source tree (see [open-source-plan.md](docs/platform/open-source-plan.md)).
- **Deferred / known boundaries**:
  - `parallel` and `fusion` spec operators are typed and validated, but throw `not implemented` at interpreter runtime until a pattern requires them.
  - WebGazer webcam gaze is available as a portable fallback but unvalidated against a live human cohort (Tobii Eye Tracker 5 was the validated study instrument).
  - Real flight dynamics (`SimpleFlightPlant`) and autopilot coupling are deferred beyond the v1.0 research-mode open-source release so the thesis rate-integrator plant (`TrackingPlant`, `K_PITCH = 15`, `K_ROLL = 20`) remains bit-reproducible.
