# FLIDIS

**Flight Deck Interaction Simulator (FLIDIS)** is an open-source, browser-based
multimodal human-factors testbed for studying how secondary interface
modalities (touch, voice, and physical controls) interact with continuous
manual control under varying task load.

Developed at Cranfield University and maintained by **hai+ Lab**
([www.haiilab.com](https://www.haiilab.com)).

---

## Quick Start

**Prerequisite:** Node.js ≥ 22.13 (`.nvmrc` pins Node 24 for built-in `node:sqlite`).

```bash
npm ci
npm run seed:demo   # optional: populates a synthetic 8-trial demo run (DEMO001)
npm run dev         # starts local SQLite API (:8787) + Vite app (:5173)
```

Open `http://127.0.0.1:5173` in a Chromium-based browser.

---

## Key Capabilities

- **Compensatory manual-control primary task:** Rate-integrator regulator (`K_PITCH = 15 °/s`, `K_ROLL = 20 °/s`) driven by a deterministic, seeded sum-of-sines disturbance (`low`: 7 frequencies, 2.0 °/s RMS; `high`: 10 frequencies, 4.0 °/s RMS; 4 s raised-cosine onset).
- **Multimodal secondary data entry:** Three study-ready modalities (**Touch Keypad**, **Hands-Free Voice**, **Joystick Keypad**) plus four registered catalog modalities (sliders, direct touch tape, push-to-talk voice) behind one `MODALITY_REGISTRY`.
- **McRuer-aligned control metrics:** Online time-weighted `RMSE`, `NRMSE`, and stick `RMS` (`∫u² dt`), plus derive-on-read Goertzel spectral metrics (`CCF`, `CCF_corrective`, `DRR`) with tracking-loss accounting.
- **Two-path eye tracking:** Lab-grade **Tobii Eye Tracker 5** (validated across 108/108 study sessions via local WebSocket bridge) and **WebGazer** webcam fallback (unvalidated) behind a shared `GazeAdapter` interface.
- **Guided experiment runner & assessments:** Counterbalanced 8-trial blocks (`/experiment`) with trial-level resume, NASA-TLX, MRQ, FLIDIS-Usability, scenario authoring (`/scenarios`), and results drilldown + CSV/JSON exports (`/results`).
- **Local-first SQLite persistence:** Built-in `node:sqlite` (schema v6) with startup orphan recovery, `Origin` allowlisting, and per-run bearer-token authentication.

---

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start SQLite API (`127.0.0.1:8787`) and Vite app (`127.0.0.1:5173`) |
| `npm run seed:demo` | Seed deterministic synthetic participant `DEMO001` into `data/flidis.sqlite` |
| `npm run typecheck` | Run TypeScript type checking (`tsc --noEmit`) |
| `npm test` | Run the Vitest suite (95 test files) |
| `npm run check:docs` | Verify live docs contain no retired timing constants |
| `npm run check:hygiene` | Verify the repository contains no participant data or private tokens |
| `npm run build` | Build production frontend bundle (`dist/`) |

---

## Documentation

| Guide | Covers |
| --- | --- |
| [Platform Index](docs/platform/README.md) | Complete index of technical references |
| [Databook](docs/platform/reference/databook.md) | SQLite schema v6, joins, exports, and quality flags |
| [Regulator Task](docs/platform/reference/regulator-task.md) & [Control System](docs/platform/reference/regulator-control-system.md) | Rate plant, sum-of-sines disturbance, and signal path |
| [Control Metrics](docs/platform/reference/control-metrics.md) | `RMSE`, stick `RMS`, `CCF`, `CCF_corrective`, and `DRR` |
| [Local SQLite Operations](docs/platform/reference/local-sqlite-operations.md) | Environment variables, security, backups, and migrations |
| [Gaze Guides](docs/platform/reference/tobii-how-to.md) | [Tobii Eye Tracker 5](docs/platform/reference/tobii-how-to.md) and [WebGazer](docs/platform/reference/webgazer-how-to.md) setup |
| [Paper 1 Companion](docs/paper1-companion/README.md) | Standalone Python instrument verification & linkage checks |
| [ADRs](docs/adr/README.md) | Architecture Decision Records (`0001`–`0039`) |

---

## Contributing, License & Correspondence

- **Contributing:** See [CONTRIBUTING.md](CONTRIBUTING.md), [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md), and [SECURITY.md](SECURITY.md).
- **Citation:** See [CITATION.cff](CITATION.cff).
- **License:** Apache License 2.0 ([LICENSE](LICENSE)).
- **Correspondence:** **hai+ Lab** ([www.haiilab.com](https://www.haiilab.com)) — <charles@haiilab.com>.
