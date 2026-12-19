# Platform Documentation

Engineering and reference documentation for the FLIDIS v2.2 experimental
testbed: system architecture, data contracts, primary control task, metrics,
gaze pipelines, and open-source release planning.

## Reference Docs (`reference/`)

| Document | Scope |
| --- | --- |
| [databook.md](reference/databook.md) | SQLite schema v5 (10 domain tables), joins, derived datasets, quality flags, and SQL queries |
| [regulator-task.md](reference/regulator-task.md) | Compensatory tracking primary task, sum-of-sines presets (`low` 2 °/s, `high` 4 °/s), and experimental use cases |
| [regulator-control-system.md](reference/regulator-control-system.md) | Signal path from stick input through the rate-integrator plant to raw samples and spectral metrics |
| [control-metrics.md](reference/control-metrics.md) | McRuer-aligned metric definitions (`stickRms`, `CCF`, `CCF_corrective`, `DRR`, time-weighted `RMSE`) |
| [local-sqlite-operations.md](reference/local-sqlite-operations.md) | Running the local SQLite stack, API security (`Origin` + bearer token), backups, and migrations v1–v5 |
| [persistence.md](reference/persistence.md) | Historical IndexedDB contract (retained as the Vitest test adapter) |
| [spec-language.md](reference/spec-language.md) | Structural specification language (channels, atoms, 9 roles, derived Wickens 4D load, patterns) |
| [interpreter.md](reference/interpreter.md) | Pure TypeScript transactional pattern interpreter contract and execution log semantics |
| [tobii-how-to.md](reference/tobii-how-to.md) | Tobii Eye Tracker 5 lab setup and local WebSocket bridge (validated study gaze source) |
| [webgazer-how-to.md](reference/webgazer-how-to.md) | WebGazer webcam gaze fallback and AOI analysis primitives (portable, unvalidated fallback) |
| [flidis-predictor.md](reference/flidis-predictor.md) | Experimental FLIDIS Layered Interference Account (Sets 1–4; paused for v1.0 baseline release) |
| [tutorial-keypad-to-wickens.md](reference/tutorial-keypad-to-wickens.md) | End-to-end walkthrough from a touch-keypad interaction to logs and attribution |

> **Two-path gaze (ADR 0025):** The **Tobii Eye Tracker 5** is the validated
> lab-grade gaze source (108/108 sessions in the N = 18 study cohort) and
> **WebGazer** (webcam) is the retained portable fallback behind one
> source-agnostic `GazeAdapter` seam.

## Planning & Decisions

- [open-source-plan.md](open-source-plan.md) — Open-source release cleanup checklist, v1.0 Research Edition scope, and v2.0 roadmap.
- [`../adr/README.md`](../adr/README.md) — Architecture Decision Records (ADRs 0001–0039).
