# Architecture Decision Records

Short records of load-bearing architectural choices. Each ADR captures one
decision: the context that forced it, what we chose, what we gave up, and
the alternatives we passed on.

| #   | Title                                                                | Status     |
|-----|----------------------------------------------------------------------|------------|
| 001 | [PFDHost + Modality Registry](0001-pfd-host-and-modality-registry.md) | Accepted   |
| 002 | [Stubbed backend boundary for Sprint 00](0002-stubbed-backend-boundary.md) | Superseded by 0006, 0022 |
| 003 | [Testing strategy - Vitest with selective v2.1 adoption](0003-testing-strategy.md) | Accepted |
| 004 | [Adopt the structural-spec language for modalities](0004-adopt-structural-spec-language.md) | Accepted |
| 005 | [Interpreter design for transactional patterns](0005-interpreter-design.md) | Accepted |
| 006 | [v2.2 persistence: IndexedDB-backed, interpreter log as schema](0006-indexeddb-persistence.md) | Superseded by 0022 |
| 007 | [Primary control task model](0007-primary-control-task-model.md) | Accepted |
| 008 | [Continuous-pattern execution emission](0008-continuous-pattern-execution-emission.md) | Accepted |
| 009 | [Wickens-MRT attribution + continuous-row metrics polish](0009-wickens-mrt-attribution.md) | Accepted |
| 010 | [Wickens canonical predictor, predicted-vs-observed chart, data export](0010-wickens-predictor-export-chart.md) | Superseded by 0030 |
| 011 | [Scenario engine rebuild - run-to-completion + IDB + authoring + reactive triggers](0011-scenario-engine-rebuild.md) | Partially superseded by 0022 |
| 012 | [Participant URL session identity](0012-participant-url-session-identity.md) | Accepted |
| 013 | [Test infrastructure baseline](0013-test-infrastructure-baseline.md) | Accepted |
| 014 | [Scenario authoring validation](0014-scenario-authoring-validation.md) | Accepted |
| 015 | [Persistence failure and startup orphan recovery](0015-persistence-failure-and-orphan-recovery.md) | Accepted |
| 016 | [Results session drilldown read model](0016-results-session-drilldown-read-model.md) | Accepted |
| 017 | [Participant/session-first results navigation](0017-participant-session-first-results.md) | Accepted |
| 018 | [Auditory feedback load modeling](0018-auditory-feedback-load-modeling.md) | Accepted |
| 019 | [Structured scenario authoring](0019-structured-scenario-authoring.md) | Accepted |
| 020 | [Manual control and measurement modality set](0020-manual-control-and-measurement-modality-set.md) | Accepted |
| 021 | [Results callout attribution timeline](0021-results-callout-attribution-timeline.md) | Accepted |
| 022 | [Local SQLite persistence](0022-local-sqlite-persistence.md) | Accepted |
| 023 | [McRuer-aligned control-effort and ECS redesign](0023-mcruer-aligned-control-metrics.md) | Accepted |
| 024 | [Webcam gaze tracking via WebGazer](0024-webgazer-gaze-tracking.md) | Accepted (amended by 0025) |
| 025 | [Tobii Eye Tracker 5 as the lab-grade gaze source](0025-tobii-eye-tracker-lab-gaze.md) | Accepted |
| 026 | [Regulator axis-gain asymmetry as a within-subject plant-gain manipulation](0026-regulator-axis-gain-manipulation.md) | Accepted |
| 027 | [Channel-load: annotated → derived-and-validated](0027-derived-channel-load.md) | Accepted (amended by 0030; Phase 2 complete) |
| 028 | [Demand-weighted MRT predictor (renamed Prediction Set 3) + knob-robustness pre-registration](0028-demand-weighted-predictor-and-robustness.md) | Accepted (implemented, as Set 3 — renamed by 0037) |
| 029 | [Tracking-loss void policy and per-session loss accounting](0029-tracking-loss-void-policy.md) | Accepted |
| 030 | [MRT predictor: owned conflict parameterisation, cognition reinstated both sides](0030-mrt-parameterisation-owned-cognition-reinstated.md) | Accepted (superseded in part by 0031) |
| 031 | [FLIDIS predictor: de-knobbed + unified inapplicable-axis averaging + renamed flidisPredictor](0031-flidis-predictor-deknobbed-and-renamed.md) | Accepted |
| 032 | [Voice modality: on-screen transcript verification read scored as input (P7)](0032-voice-verification-read.md) | Accepted |
| 033 | [MRQ subjective resource-demand profile](0033-mrq-subjective-resource-profile.md) | Accepted |
| 034 | [Experiment runner: driven PFDHost, block-level usability + gaze, experiment_runs grouping, resume](0034-experiment-runner.md) | Accepted |
| 035 | [Analysis roles: practice excluded, baseline referenced not pooled, data-driven narrative](0035-analysis-roles-practice-baseline-experiment.md) | Accepted |
| 036 | [Exploratory stance; tiered multi-perspective triangulation](0036-exploratory-stance-multilens-triangulation.md) | Accepted |
| 037 | [Prediction Sets 2 & 3: procedural-count (threaded cognition) and tonic occupancy](0037-prediction-sets-2-3-procedural-and-tonic.md) | Accepted (amended by 0038) |
| 038 | [Voice grain correction: Set 2 count and structural Set 3 duration](0038-voice-grain-correction-structural-duration.md) | Accepted |
| 039 | [Prediction Set 4: SEEV attention allocation (ordinal EV reduction)](0039-set4-seev-attention-allocation.md) | Accepted |

## Conventions

- One decision per file.
- File name: `NNNN-kebab-case-title.md`.
- Status field at the top: `Proposed` / `Accepted` / `Superseded by NNNN` / `Deprecated`.
- Update existing ADRs in place when the decision evolves; mark them
  `Superseded` and add a forward-link rather than rewriting history.
- ADRs describe **why**. Implementation details belong in code comments.
