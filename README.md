# FLIDIS

Flight Deck Interaction Simulator (FLIDIS) is a browser-based experimental testbed for studying how interface modalities (touch, voice, and physical controls) interact with continuous manual control under varying task load.

Developed by [Charles Njoku](https://www.charlesnjoku.com) at Cranfield University and currently maintained by [hai+ Lab](https://www.haiilab.com).

---

## Quick Start

### Prerequisites

1. **Git** — install from [git-scm.com](https://git-scm.com/) if not already installed.
2. **Node.js (v22.13 or newer)** — download the LTS release from [nodejs.org](https://nodejs.org/) (`.nvmrc` pins Node 24 for built-in `node:sqlite`). You can check your version in a terminal with:

```bash
node -v
```

### Install and Run

Open a terminal (PowerShell, Command Prompt, or Terminal) and run each step in order:

1. **Download the repository and move into its folder:**

```bash
git clone https://github.com/haiilabs/flidis_research.git
cd flidis_research
```

2. **Install dependencies** *(make sure you are inside the `flidis_research` folder)*:

```bash
npm ci
```

3. **(Optional) Add a synthetic 8-trial demo dataset (`DEMO001`)** so you can explore the Results page right away:

```bash
npm run seed:demo
```

4. **Start FLIDIS** *(starts both the local database server on port `8787` and the web app on port `5173`)*:

```bash
npm run dev
```

5. **Open the app:** Go to `http://127.0.0.1:5173` in a Chromium-based browser (Chrome or Edge). Press `Ctrl + C` in the terminal to stop the server when finished.

### What to Expect During Installation

- **Normal warnings:** During `npm ci`, npm may print yellow `npm warn deprecated` lines (from upstream libraries used by eye tracking or testing) or occasional `npm audit` notices. As long as the command finishes with `added ... packages` and `[webgazer-assets] face_mesh assets ready in public/`, installation succeeded.
- **Do not run `npm audit fix --force`:** This command forces breaking major-version upgrades or downgrades (for example, changing Vitest or WebGazer versions) and will break the test suite. If you ran it by mistake, restore the tested dependency files and reinstall:

```bash
git checkout -- package.json package-lock.json
npm ci
```

- **Verify your setup (optional):** Run `npm test` inside `flidis_research` to confirm all tests pass before running a study.

---

## Key Capabilities

### Primary Task

Compensatory manual-control task inspired by McRuer's crossover model (McRuer & Krendel, 1959). Participants use a joystick (or keyboard fallback) to hold pitch and roll at zero on a Primary Flight Display (PFD) against a continuous, unpredictable attitude disturbance.

- **Rate-integrator plant:** Pitch and roll are independent integrators with gains of 15 °/s (pitch) and 20 °/s (roll) per unit stick input in [-1, 1]:

```math
\dot{\theta}(t) = K_\theta u_\theta(t) + d_\theta(t), \qquad \dot{\phi}(t) = K_\phi u_\phi(t) + d_\phi(t)
```

```math
\mathbf{e}(t) = \bigl[\theta(t) - \theta_{\text{target}},\; \phi(t) - \phi_{\text{target}}\bigr]
```

- **Sum-of-sines disturbance:** Each axis receives a deterministic, seeded sum of N non-harmonic sinusoids with independent random phases and a smooth raised-cosine onset ramp over 4 s:

```math
d(t) = E(t)\sum_{i=1}^{N} A \sin(2\pi f_i t + \varphi_i), \qquad A = \frac{\text{RMS}_{\text{target}}}{\sqrt{N/2}}
```

```math
E(t) = \tfrac{1}{2}\!\left(1 - \cos\!\left(\frac{\pi t}{t_{\text{onset}}}\right)\right) \quad (0 < t < t_{\text{onset}})
```

- **Two built-in load presets:** `low` (7 frequencies from 0.017 to 0.317 Hz, target RMS = 2.0 °/s) and `high` (10 frequencies from 0.017 to 1.103 Hz, target RMS = 4.0 °/s).

### Secondary Task

Multimodal data entry task where participants respond to timed callouts by setting target flight values (`IAS`, `ALT`, `HDG`, or `VS`) while continuing to fly the primary task.

**Default study modalities:**

| Modality | Channel | How it works |
| --- | --- | --- |
| **Touch Keypad** | Touch | Tap the target parameter, enter digits on an on-screen keypad, and tap confirm. |
| **Hands-Free Voice** | Voice | Wake-word speech input — speak the parameter, value, and confirmation with no manual input. |
| **Joystick Keypad** | Physical | Navigate and confirm digits on the same keypad layout using joystick hat-switch and buttons. |

Four additional built-in modalities (**Multi-Slider**, **Single-Slider**, **Direct Touch Tape**, and **Push-to-Talk Voice**) are also included in the codebase and can be enabled via `MODALITY_REGISTRY`.

### Measures

**Aggregate Measures** — computed over all active running frames, weighted by frame duration Δt with total running time T = Σ Δt:

- **RMSE** *(tracking error, degrees)* — root mean square of Euclidean pitch/roll error:

```math
\text{RMSE} = \sqrt{\frac{1}{T}\sum_n \|\mathbf{e}(t_n)\|^2 \Delta t_n}
```

- **NRMSE** *(normalised tracking error, unitless)* — RMSE scaled by a reference range (default 90°):

```math
\text{NRMSE} = \frac{\text{RMSE}}{e_{\text{norm}}}
```

- **Stick RMS** *(control effort, unitless)* — root mean square stick deflection:

```math
u_{\text{RMS}} = \sqrt{\frac{1}{T}\sum_n \|\mathbf{u}(t_n)\|^2 \Delta t_n}
```

**Derived Measures** — computed on read over the steady-state window (t ≥ onset + 5 s) at the active disturbance frequencies:

- **CCF** *(Coherent Control Fraction, range [0, 1])* — fraction of total stick power located at the disturbance frequencies:

```math
\text{CCF} = \frac{P_{\text{coherent}}(\mathbf{u})}{P_{\text{total}}(\mathbf{u})}
```

- **CCF\_corr** *(Corrective Coherent Fraction, range [0, 1])* — coherent stick power weighted by phase opposition, distinguishing corrective control from in-phase error driving:

```math
\text{CCF}_{\text{corr}} = \frac{\sum_i \psi_i P_i(\mathbf{u})}{P_{\text{total}}(\mathbf{u})}, \qquad \psi_i = \tfrac{1}{2}(1 - \cos\Delta\varphi_i)
```

- **DRR** *(Disturbance Rejection Ratio, ≤ 1)* — error power cancelled at the disturbance frequencies relative to an unattended open-loop plant (1 = perfect rejection, 0 = same as no input, < 0 = amplified error):

```math
\text{DRR} = 1 - \frac{P_{\text{error}}}{P_{\text{open-loop}}}
```

### Eye Tracking

- **Tobii Eye Tracker 5:** Connects over a local WebSocket bridge built on [enhanced-tobii-eyetracker](https://github.com/basophobic/enhanced-tobii-eyetracker) by `basophobic`, using the FLIDIS WebSocket bridge fork at [madebycharles/enhanced-tobii-eyetracker](https://github.com/madebycharles/enhanced-tobii-eyetracker). Captures screen gaze coordinates and dwell across PFD and control-panel areas of interest.
- **WebGazer.js (fallback):** Webcam-based alternative requiring no extra hardware, powered by [WebGazer.js](https://github.com/brownhci/WebGazer) by Alexandra Papoutsaki et al. (Brown HCI Group). Video stays local in the browser; only gaze coordinates are saved.

### Scenario Builder

Researchers can create, edit, duplicate, import, and export custom experimental scenarios as JSON from `/scenarios`. Customisable variables include:

- **Session setup:** scenario name, type (`practice`, `experiment`, `baseline`), trial duration (`task_duration`), participant ID requirement, and voice wake word.
- **Primary task & disturbance:** task mode (`regulator`, `attitude-tracking`, `precision-acquisition`), disturbance preset (`low` / `high`), on/off toggle, random seed, onset ramp duration, start time, and joystick sensitivity.
- **Secondary callouts:** issue time, response window duration, target parameter (`IAS`, `ALT`, `HDG`, `VS`), expected value, prompt text, and audio cue (`voice`, `chime`, or `none`).
- **Questionnaires & events:** post-task assessment list and custom timed or reactive events.

### Post-Task Questionnaire

FLIDIS includes built-in post-trial and end-of-block questionnaires:

| Questionnaire | Items & Scale | What it captures |
| --- | --- | --- |
| **NASA-TLX** | 6 subscales, 0–100 sliders | Mental Demand, Physical Demand, Temporal Demand, Performance, Effort, and Frustration. |
| **MRQ** | 7-item flight-deck subset, 0–4 scale | Perceived demand across visual lexical, spatial positional, spatial attentive, short-term memory, manual, vocal, and auditory channels. |
| **FLIDIS Usability** | 5 Likert items (1–5) + free text | Ease of use, confidence, use while flying, error recovery, perceived speed, liked/disliked notes, and end-of-block modality ranking. |
| **SUS** | 10 standard items, scored 0–100 | General system usability score. |

### Local Server

FLIDIS runs completely offline on your local machine — no internet connection, cloud account, or external database server is required. All session data (tracking samples, callouts, data entries, gaze coordinates, and questionnaire responses) is stored in a single local SQLite file (`data/flidis.sqlite`) served over `127.0.0.1:8787`, and can be inspected or exported to CSV/JSON from `/results`.

---

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the local SQLite server (`:8787`) and app (`:5173`) |
| `npm run seed:demo` | Populate a synthetic 8-trial demo dataset (`DEMO001`) |
| `npm run typecheck` | Run TypeScript checks |
| `npm test` | Run the test suite |
| `npm run check:docs` | Verify live docs against current timing defaults |
| `npm run check:hygiene` | Verify no participant data or private files are present |
| `npm run build` | Build the production bundle (`dist/`) |

---

## Documentation

| Guide | Covers |
| --- | --- |
| [Platform Index](docs/platform/README.md) | Full index of technical references |
| [Databook](docs/platform/reference/databook.md) | SQLite tables, joins, and export formats |
| [Regulator Task](docs/platform/reference/regulator-task.md) & [Control System](docs/platform/reference/regulator-control-system.md) | Rate plant, disturbance design, and signal flow |
| [Control Metrics](docs/platform/reference/control-metrics.md) | Detailed derivations for RMSE, stick RMS, CCF, and DRR |
| [Local SQLite Operations](docs/platform/reference/local-sqlite-operations.md) | Server configuration, backups, and migrations |
| [Gaze Setup](docs/platform/reference/tobii-how-to.md) | [Tobii Eye Tracker 5](docs/platform/reference/tobii-how-to.md) and [WebGazer](docs/platform/reference/webgazer-how-to.md) instructions |
| [Paper 1 Companion](docs/paper1-companion/README.md) | Standalone Python calculation and linkage checks |
| [ADRs](docs/adr/README.md) | Architecture Decision Records |

---

## Contributing, License & Correspondence

- **Contributing:** See [CONTRIBUTING.md](CONTRIBUTING.md), [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md), and [SECURITY.md](SECURITY.md).
- **Citation:** See [CITATION.cff](CITATION.cff).
- **License:** Apache License 2.0 ([LICENSE](LICENSE)).
- **Correspondence:** [hai+ Lab](https://www.haiilab.com) via <charles@haiilab.com>.
