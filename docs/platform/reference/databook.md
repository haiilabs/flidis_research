# FLIDIS databook

**Status:** Working data contract for the FLIDIS research instrument.
**Audience:** analysts, reviewers, study operators, and developers preparing FLIDIS for an open-source release.
**Last revised:** 2026-08-13.

This databook explains what FLIDIS records, why each record exists, how the tables join, which quantities are raw versus derived, and what checks make the resulting dataset falsifiable. It is deliberately written between a code contract and an analysis handbook: a reviewer should be able to see whether the empirical claims are licensed by the data, and a developer should be able to change the simulator without breaking the analysis surface by accident.

Read this alongside:

- [spec-language.md](spec-language.md) for the atom/pattern vocabulary.
- [interpreter.md](interpreter.md) for the transactional execution log.
- [regulator-task.md](regulator-task.md) for the primary control task and disturbance.
- [control-metrics.md](control-metrics.md) for the McRuer-aligned metrics.
- [local-sqlite-operations.md](local-sqlite-operations.md) for running, backing up, and locating the database.
- [regulator-control-system.md](regulator-control-system.md) for the end-to-end rate-plant signal path.

---

## 1. What this databook is for

FLIDIS is not only a browser-based flight-deck simulator. For the data-centric paper, its central contribution is an empirically integrated pipeline:

1. A structurally specified control and interaction task.
2. A reproducible scenario and disturbance generator.
3. A native-resolution trace of primary control, secondary-task execution, task events, assessments, and optional gaze.
4. Derive-on-read metrics that can be recomputed from raw signals.
5. Export shapes that let technical and non-technical researchers ask the same questions without rebuilding the pipeline.

The paper this supports can therefore be framed around this claim:

> FLIDIS operationalises multimodal control-task research as a falsifiable data system: modality structure, predicted channel interference, continuous-control behaviour, secondary-task execution, and subjective workload are all represented in one queryable record.

That is stronger than a fidelity claim. FLIDIS does not claim to model a certified aircraft or cockpit. It claims to make a class of dual-task multimodal research questions executable, repeatable, inspectable, and reusable.

---

## 2. Canonical data flow

One participant session flows through six layers:

| Layer | Runtime owner | Persisted artefact | Why it matters |
|---|---|---|---|
| Scenario authoring | `/scenarios`, scenario engine | `scenarios.params_json`, `sessions.params_json`, `task_intervals` | Defines the experimental condition before data exists. |
| Continuous primary control | `TrackingTask`, `src/app/sim` | `tracking_samples.sample_json`, continuous `pattern_log_entries` | Gives the raw time series for RMSE, stick effort, CCF, DRR, and per-callout deltas. |
| Transactional secondary task | modality component + interpreter | `pattern_log_entries`, `data_entries` | Records how an entry unfolded structurally and what value was committed. |
| Scenario events | scenario engine | `task_intervals.event_json` | Anchors callouts, expiries, responses, sensitivity changes, and disturbance-profile events on the same clock as tracking. |
| Post-task assessment | assessment overlay | `assessments.result_json` | Adds workload and usability reports tied to the exact session. |
| Optional gaze | Gaze source adapters (Tobii bridge or WebGazer, ADR 0025) + PFDHost | `gaze_samples.sample_json`, `sessions.summary_json.gazeAois` | Adds coarse visual-attention allocation without storing video. |

All high-volume streams are keyed by `session_id` and session-relative time `t`, in seconds.

The central join is:

```text
sessions.id
  -> tracking_samples.session_id
  -> task_intervals.session_id
  -> pattern_log_entries.session_id
  -> data_entries.session_id
  -> assessments.session_id
  -> gaze_samples.session_id
```

Within a session, `t` is the common analytical clock. The storage layer uses SQLite for study mode and IndexedDB only as the test adapter / historical fallback.

---

## 3. Units and conventions

| Quantity | Unit / domain | Notes |
|---|---:|---|
| `t` | seconds | Session-relative monotonic time used by samples, events, gaze, and logs. |
| `dt` | seconds | Per-frame interval; required for time-weighted metrics. |
| `durationMs` | milliseconds | Interpreter execution duration for transactional and continuous windows. |
| pitch / roll / target pitch / target roll | degrees | Attitude states shown on the PFD. |
| pitch / roll disturbance rate | deg/s | Sum-of-sines rate input to the plant. |
| `stickX`, `stickY` | unitless, nominal -1..1 | Joystick command axes after mapping. |
| RMSE | degrees | Root mean square of Euclidean attitude error. |
| NRMSE | unitless | RMSE divided by the configured error normaliser, default 90 deg. |
| stick energy | stick^2*s | Sum of squared stick magnitude times `dt`. |
| stick RMS | unitless stick magnitude | Square root of stick energy divided by accumulated time. |
| CCF / CCF_corrective | 0..1 or null | Spectral control-effort fractions. |
| DRR | (-infinity, 1] or null | Error-side disturbance rejection ratio. |
| gaze `x`, `y` | screen pixels | Browser viewport coordinate frame. |
| AOI rectangles | viewport fractions | Stored in `SessionSummary.gazeAois`, scaled to gaze frame on read. |

Empty cells in CSV exports are missing data. They should be parsed as missing values, not as zero.

---

## 4. SQLite domain schema

The live study database is `data/flidis.sqlite` by default. It contains `schema_migrations` plus ten domain tables. The canonical migration file is [src/server/schema.mjs](../../../src/server/schema.mjs).

### 4.1 `sessions`

One row per participant run.

| Column | Meaning |
|---|---|
| `id` | Primary key, generated locally. |
| `created_at` | ISO timestamp for session creation. |
| `params_json` | Session metadata and condition assignment. |
| `summary_json` | Final summary written at session close, or null for open/orphan sessions. |
| `scenario_id` | Generated JSON projection from `params_json.scenarioId`. |
| `participant_id` | VIRTUAL generated column (not stored): `json_extract(params_json, '$.participantId')`. Indexed by `idx_sessions_participant_id`. Use this column in SQL `WHERE` and `GROUP BY` clauses; do not re-extract from JSON inline. Added in schema migration v3 (2026-06-10). |
| `run_id` | VIRTUAL generated column (not stored): `json_extract(params_json, '$.runId')`. Indexed by `idx_sessions_run_id`. Links a session to its `experiment_runs` row (§4.9). Added in schema migration v4. |

Important `params_json` fields:

| Field | Meaning |
|---|---|
| `participantId` | Pseudonymous participant id when supplied. |
| `sessionLabel` | Researcher-readable label. |
| `sessionType` | Scenario/session type — one of `practice`, `experiment`, `baseline` (the `ScenarioType` vocabulary; see §4.7 and §8.1). Mirrors the session's scenario `scenarioType`. |
| `interactionStyle` | UI-level style label, e.g. `keypad`, `hands-free`, `physical-keypad`. |
| `controlPanelSide` | `left` or `right` — the side the control panel was rendered on (handedness covariate; the panel occludes part of the PFD, so it affects the primary-task DVs). Absent on pre-2026-06-30 sessions ⇒ treat as `right` (the legacy fixed layout). |
| `primaryTaskId` | `regulator`, `attitude-tracking`, or `precision-acquisition`. |
| `scenarioId`, `scenarioName` | Scenario provenance. |
| `disturbancePreset` | `low` or `high` when the regulator is used. |
| `runId` | Experiment-run id when the session was launched by the guided runner (§4.9). |
| `trialIndex` | Zero-based position of this trial inside its run's `trial_sequence_json`. |

Important `summary_json` fields:

| Field | Meaning |
|---|---|
| `endedAt`, `durationS`, `outcome` | Session lifecycle. `outcome` is `completed`, `abandoned`, `orphaned`, or `voided_data_loss` (tracking-loss void, ADR 0029; see §8). A fifth value, `superseded`, appears in the live database on sessions manually retired by the researcher during data curation — it is written by hand, never by code. |
| `abandonReason` | Researcher/user reason when ended early. |
| `rmseMean`, `nrmseFinal` | Primary-task time-domain summary. |
| `stickRms`, `stickEnergy` | McRuer-aligned effort summary. |
| `controlEffortTotal`, `ecsFinal`, `ecsDcSum`, `ecsCeSum` | Deprecated legacy metrics retained for comparability only. |
| `disturbanceOnsetT` | Onset threshold used by the session summary. |
| `gazeAois` | Optional AOI rectangles (viewport fractions) captured from the rendered layout. Each AOI may carry a two-level taxonomy: `level` (`coarse` or `fine`; absent = coarse) and `parent` (coarse parent label for a fine AOI). |
| `gazeSource` | `tobii` or `webcam` — which gaze source recorded this session. Absent if gaze was off. |
| `gazeLostDuringSession` | True if the Tobii bridge connection dropped at any point during the run. |
| `captureReport` | Per-source data-integrity report attached after session finalise + assessments complete. Opaque JSON. |
| `trackingLoss` | Present only when `droppedFrames > 0`. Shape: `{ attemptedFrames: number, droppedFrames: number, fraction: number, firstDropAt?: number, lastDropAt?: number }`. Written at session finalise by the persistence client. `fraction` is `droppedFrames / attemptedFrames`. `firstDropAt` and `lastDropAt` are session-clock `t` values. Used to assign the `tracking_loss_minor` and `voided_data_loss` quality flags (§8). |

Analytical note: `summary_json` is convenient but not always authoritative for derived metrics. Where possible, recompute headline quantities from `tracking_samples`.

### 4.2 `tracking_samples`

One row per frame of primary-control telemetry.

| Column | Meaning |
|---|---|
| `id` | Auto-increment key. |
| `session_id` | Foreign key to `sessions.id`. |
| `t` | Copy of `sample_json.t`, indexed for time-window reads. |
| `sample_json` | Raw `TrackingSample` payload. |

Core `sample_json` fields:

| Field | Meaning |
|---|---|
| `t`, `dt` | Session time and inter-frame duration. |
| `primaryTaskId`, `taskPhase` | Active primary-task identity and phase. |
| `pitch`, `roll`, `targetPitch`, `targetRoll` | State and target attitude. |
| `pitchError`, `rollError` | Error components used for RMSE and spectral DRR. |
| `stickX`, `stickY` | Control command. |
| `disturbancePitchRate`, `disturbanceRollRate` | Known rate disturbance; required for CCF/DRR. |
| `rmse`, `nrmse`, `controlEffort`, `ecs`, `dcContrib`, `ceContrib`, `ecsDcSumTotal`, `ecsCeSumTotal` | Runtime summaries; `controlEffort`/`ecs` and the ECS accumulators are legacy (ADR 0023). Recompute when publishing. |
| `userDx`, `userDy`, `fadeFactor`, `accumulatorsActive`, `holdProgressS`, `holdComplete` | Runtime control/UI state: user stick deltas, onset fade factor, accumulator gating, and acquisition-hold progress (hold fields optional, acquisition tasks only). |
| `trackingStatus` | `running`, `paused`, or `stopped`. Non-running frames are excluded from spectral metrics. |
| `isAuto`, `sensitivity` | Runtime control state. |

Source of truth:

- Raw control trace: `pitch`, `roll`, `targetPitch`, `targetRoll`, `stickX`, `stickY`, `disturbancePitchRate`, `disturbanceRollRate`, `t`, `dt`.
- Headline metrics: recompute from raw fields using [control-metrics.md](control-metrics.md).

### 4.3 `pattern_log_entries`

One row per structured interpreter or continuous-window log entry.

| Column | Meaning |
|---|---|
| `id` | Auto-increment key. |
| `session_id` | Foreign key to `sessions.id`. |
| `execution_id` | Groups rows into one pattern execution. |
| `pattern_id` | Pattern catalog id, e.g. `touch.keypad`. |
| `t` | Session time for the log entry. |
| `kind` | Log-entry kind, indexed for filtering. |
| `entry_json` | Full structured log payload. |

For transactional patterns, an execution usually includes:

- `execution_start`
- `atom_received`
- `atom_match` / `atom_no_match`
- `accumulator_write`
- `iteration_continue` / `iteration_complete`
- timer entries
- `modality_event` or `modality_rejection` where needed
- terminal `execution_commit`, `execution_dismiss`, `execution_abort`, or `execution_incomplete`

For continuous patterns (`physical.joystick.regulator`, `physical.joystick.attitude-tracking`, `physical.joystick.precision-acquisition`), the log is a window header:

- `execution_start` at window open.
- terminal entry at window close.

The per-execution header is derived on read by grouping rows by `execution_id` and selecting the first start plus the last terminal. The implementation lives in [src/app/utils/metrics.ts](../../../src/app/utils/metrics.ts).

### 4.4 `data_entries`

One row per confirmed or cancelled secondary-task attempt.

| Column | Meaning |
|---|---|
| `id` | Auto-increment key. |
| `session_id` | Foreign key to `sessions.id`. |
| `t_confirm` | Indexed copy of `event_json.tConfirm`, nullable. |
| `event_json` | Data-entry outcome payload. |

Important `event_json` fields:

| Field | Meaning |
|---|---|
| `tModeSelect`, `tEntryStart`, `tConfirm`, `tFeedback` | Entry timeline. |
| `mode` | Target field such as `IAS`, `ALT`, `HDG`, or `VS`. |
| `valueBefore`, `valueEntered`, `valueAfter` | Numeric state before/entered/after commit. |
| `isValid`, `isConfirmed` | Validity and terminal outcome. |
| `timeToEntryMs`, `timeToConfirmMs` | Secondary-task latency measures. |
| `rmseAtEntry`, `rmseAtConfirm` | Primary-task state sampled at interaction milestones. |
| `pitchAtConfirm`, `rollAtConfirm` | Attitude sampled at confirm time. |
| `inputMethod` | UI-level interaction style. |
| `cancelReason` | Explicit cancellation reason where available; only value in use is the literal `'explicit_cancel'`. |

Analytical note: use `pattern_log_entries` to analyse the structural execution path, and `data_entries` to analyse the committed value and validity. They overlap but are not substitutes.

### 4.5 `task_intervals`

One row per scenario-engine event.

| Column | Meaning |
|---|---|
| `id` | Auto-increment key. |
| `session_id` | Foreign key to `sessions.id`. |
| `t` | Event time. |
| `event_type` | Indexed event type. |
| `callout_id` | Optional callout id. |
| `event_json` | Full event payload. |

Event types:

- `callout_issued`
- `callout_response`
- `callout_expired`
- `resolver_auto`
- `resolver_manual`
- `sensitivity_change`
- `disturbance_profile`

The callout window for per-callout interference is usually:

```text
[callout_issued.t, min(callout_response.t, callout_issued.t + duration)]
```

If no response exists, use the expiry or scheduled duration.

### 4.6 `assessments`

One row per completed post-session assessment.

| Column | Meaning |
|---|---|
| `id` | Auto-increment key. |
| `session_id` | Foreign key to `sessions.id`. |
| `assessment_type` | `nasa-tlx`, `mrq`, `sus`, or `flidis-usability`. |
| `completed_at` | Completion timestamp. |
| `result_json` | Structured assessment payload. |

Current cohort export includes NASA-TLX, the MRQ (7-item flight-deck subset, ADR 0033), and the FLIDIS usability scale. SUS exists in the codebase but is not part of the focal study protocol.

### 4.7 `scenarios`

One row per authored or imported scenario.

| Column | Meaning |
|---|---|
| `id` | Scenario id. |
| `created_at`, `last_modified_at` | Authoring timestamps. |
| `params_json` | Full `GeneratedScenario` payload. |
| `scenario_type` | Generated JSON projection for filtering. The `scenarioType` value inside `params_json` is the source of truth: one of `practice`, `experiment`, `baseline` (the `ScenarioType` union in `src/app/scenarios/types.ts`, derived from the runtime `SCENARIO_TYPES` constant). Analysis tooling reads the vocabulary from `docs/reports/predictor_table.json` rather than hardcoding it; see §8.1. |

Important `params_json` fields:

| Field | Meaning |
|---|---|
| `task_duration` | Session duration in seconds. |
| `primaryTask` | Primary task config. |
| `disturbance` | Preset, duration, and start time metadata. |
| `callOuts` | Scheduled secondary-task prompts. |
| `events` | Scenario-engine event list. |
| `assessments` | Post-session assessment list. |
| `requireParticipantId` | Whether the participant URL flow requires an id. |

For reproducibility, the scenario row must be preserved with the exported dataset or regenerated from a version-controlled scenario template.

### 4.8 `gaze_samples`

One row per optional gaze estimate (Tobii eye tracker via the bridge, or WebGazer webcam fallback — ADR 0025; `summary_json.gazeSource` records which).

| Column | Meaning |
|---|---|
| `id` | Auto-increment key. |
| `session_id` | Foreign key to `sessions.id`. |
| `t` | Session time. |
| `sample_json` | Gaze coordinate payload. |

Important `sample_json` fields:

| Field | Meaning |
|---|---|
| `t` | Session-relative time. |
| `x`, `y` | Predicted point of regard in screen pixels. |
| `confidence` | Optional quality proxy in 0..1. |
| `valid` | Presence/track validity (Tobii only). Absent means valid. |
| `headPose` | `{yaw, pitch, roll}` head pose (Tobii only) — log-only movement covariate. |
| `vw`, `vh` | Viewport size at capture time. |

Privacy note: no video is stored, only derived coordinates.

### 4.9 `experiment_runs`

One row per guided 8-trial experiment run (migration v4). Sessions join back via the generated `sessions.run_id` column.

| Column | Meaning |
|---|---|
| `id` | Run id, primary key. |
| `participant_id` | Pseudonymous participant id. |
| `status` | Run lifecycle status. Indexed by `idx_experiment_runs_status`. |
| `modality_order_json` | The modality order assigned to this participant. |
| `trial_sequence_json` | The ordered trial plan the runner executes. |
| `ranking_json` | End-of-run modality ranking, or null if not captured. |
| `created_at`, `completed_at` | Run lifecycle timestamps; `completed_at` null while open. |

### 4.10 `recognizer_events`

One row per hands-free speech-recognizer lifecycle event (migration v5). Bench telemetry for the `voice.handsfree` pipeline.

| Column | Meaning |
|---|---|
| `id` | Auto-increment key. |
| `session_id` | Foreign key to `sessions.id` (`ON DELETE CASCADE`, added in migration v6). |
| `t` | Session-relative time, shared clock with tracking and gaze. |
| `event_json` | Flattened `{t} & RecognizerEvent` payload from `useHandsFreeSpeech`. |

---

## 5. Pattern and task identifiers

FLIDIS uses pattern ids as stable analytical keys. Do not collapse them into broad labels like "touch" or "voice" unless that aggregation is the explicit analysis question.

### 5.1 Continuous primary patterns

| Pattern id | Role | What it measures |
|---|---|---|
| `physical.joystick.regulator` | `regulation` | Hold pitch/roll at target under deterministic disturbance. |
| `physical.joystick.attitude-tracking` | `pursuit` | Track a moving attitude target. |
| `physical.joystick.precision-acquisition` | `acquisition` | Acquire and hold a target state. |

The data-centric paper should focus on `physical.joystick.regulator` when discussing CCF, CCF_corrective, and DRR, because those metrics depend on a known sum-of-sines disturbance.

### 5.2 Secondary transactional patterns

| Pattern id | Mechanism | Main analytical use |
|---|---|---|
| `touch.keypad` | On-screen discrete keypad | Visual-manual baseline for data entry. |
| `touch.slider.multi` | One slider per target | Continuous touch input without mode-switching. |
| `touch.slider.single` | Shared slider with mode-switching | Continuous touch input with extra selection cost. |
| `touch.gesture.tape` | Direct tape manipulation | PFD-integrated direct manipulation. |
| `voice.ptt` | Touch-scaffolded push-to-talk speech | Voice with manual/visual activation. |
| `voice.handsfree` | Wake-word command and spoken confirm | Lowest manual demand in the catalog. |
| `physical.joystick.keypad` | Stick-mounted hat/buttons | Maximum channel sharing with the joystick regulator. |

For the current 2 by 3 study design, the focal secondary patterns are:

- `physical.joystick.keypad`
- `touch.keypad`
- `voice.handsfree`

These form a deliberately clean Wickens-MRT contrast: high, medium, and low predicted overlap with the regulator.

---

## 6. Derived datasets

The raw database is intentionally event-rich. Most analysis begins by deriving one of these rectangular datasets.

### 6.1 Session-level cohort table

One row per `sessions.id`.

The `COHORT_COLUMNS` array (`src/app/utils/metricsExport.ts`):

```text
sessionId, participantId, sessionLabel, sessionType, interactionStyle,
controlPanelSide, primaryTaskId, scenarioId, scenarioName,
createdAt, endedAt, durationS, outcome, abandonReason,
droppedFrames, droppedFraction,
disturbancePreset, disturbanceOnsetT,
rmseMean, nrmseFinal, stickRms, stickEnergy,
ccf, ccfCorrective, drr,
controlEffortTotal_legacy, ecsFinal_legacy, ecsDcSum_legacy, ecsCeSum_legacy,
executionCount, commitCount, abortCount, incompleteCount,
nasaTlx{MentalDemand,PhysicalDemand,TemporalDemand,Performance,Effort,Frustration,Overall,CompletedAt,DurationMs},
usability{OverallEase,Confidence,UseWhileFlying,ErrorRecovery,PerceivedSpeed,LikedFeatures,DislikedFeatures,CompletedAt,DurationMs},
mrq{VisualLexical,SpatialPositional,SpatialAttentive,ShortTermMemory,Manual,Vocal,AuditoryLinguistic,CompletedAt,DurationMs}
```

This is the shape emitted by `toCohortCsv()` in [src/app/utils/metricsExport.ts](../../../src/app/utils/metricsExport.ts).

`droppedFrames` and `droppedFraction` are present in every export row. They are empty strings (missing) when no tracking loss was recorded for that session. `droppedFraction` corresponds to `summary_json.trackingLoss.fraction`. These columns are the primary fast-path for applying the `tracking_loss_minor` and `voided_data_loss` quality flags without querying the JSON field directly.

Two export semantics worth knowing:

- `interactionStyle` is routed through `sessionModality()`: baseline sessions export an **empty** modality cell, because a baseline's style tag is incidental (§8.1).
- `ccf`, `ccfCorrective`, and `drr` cells are force-blanked whenever `trackingLoss.droppedFrames > 0`, even if values were computed (ADR 0029: spectral metrics require contiguous windows).

Use it for:

- participant-level summaries,
- session-level mixed models,
- pilot QA,
- reviewer-facing descriptive tables.

Do not use it when the question is per-callout interference; use the callout-window table below.

### 6.2 Pattern execution table

One row per `execution_id`, derived from `pattern_log_entries`.

Typical columns:

```text
sessionId, executionId, patternId, kind,
startedAt, endedAt, durationMs,
terminalKind, abortReason, payload
```

Use it for:

- completion rate by pattern,
- latency distributions,
- abort and timeout rates,
- sequence/timing diagnostics,
- primary-secondary overlap joins.

### 6.3 Callout-window table

One row per callout window, normally keyed by `(sessionId, calloutId)`.

Typical columns:

```text
sessionId, participantId, load, secondaryPatternId,
calloutId, field, targetValue,
issuedAt, respondedAt, expiredAt, windowStart, windowEnd,
committed, valueEntered, valueError,
tFirstAtomMs, tCommitMs,
rmseWindowDeg, rmseBaselineDeg, deltaRmseDeg,
stickRmsWindow,
gazeOnScreenFraction, pfdDwellFraction, controlPanelDwellFraction
```

Use it for:

- the central dual-task interference analysis,
- field and task-size robustness checks,
- per-callout gaze allocation,
- linking structural execution features to primary-task degradation.

The callout table is where FLIDIS becomes more than a session-summary simulator: the same primary trace can be sliced into before, during, and after secondary-task windows.

### 6.4 Wickens prediction table

One row per primary-secondary pattern pair.

Typical columns:

```text
primaryPatternId, secondaryPatternId,
predictedInterference,
observedMeanDeltaRmse,
n
```

The predicted score is derived from the structural pattern specs. The observed signal is derived from tracking samples during overlapping windows. This split matters: the theory is specified before observing participant performance.

### 6.5 Gaze AOI table

One row per `(sessionId, calloutId, aoiLabel)`.

Typical columns:

```text
sessionId, calloutId, aoiLabel,
dwellFraction, onScreenFraction, sampleCount
```

Use it as a coarse, within-subject attention allocation measure. Do not treat consumer-webcam gaze as sub-degree fixation data.

---

## 7. Metric definitions

This section is the short-form reference. For derivations, see [control-metrics.md](control-metrics.md).

### 7.1 Time-weighted RMSE

For each frame:

```text
e(t) = [pitch(t) - targetPitch(t), roll(t) - targetRoll(t)]
```

Window RMSE:

```text
RMSE = sqrt(sum(||e||^2 * dt) / sum(dt))
```

Use `dt` whenever available. Falling back to frame-count weighting is a legacy compatibility path only.

### 7.2 NRMSE

```text
NRMSE = RMSE / errorNormaliserDeg
```

Default `errorNormaliserDeg` is 90 deg. If a scenario overrides this in the future, export the override with the dataset.

### 7.3 Stick energy and stick RMS

```text
stickEnergy = sum((stickX^2 + stickY^2) * dt)
stickRms = sqrt(stickEnergy / sum(dt))
```

The live HUD label "Control Effort" maps to stick RMS. The old `controlEffortTotal` field is a legacy rectified-magnitude measure and should not headline new results.

### 7.4 Coherent control fraction

CCF is the share of stick power at the active disturbance frequencies:

```text
CCF = P_stick_at_disturbance_freqs / P_total_stick
```

Implementation:

- Detect active frequencies from `disturbancePitchRate` and `disturbanceRollRate`.
- Use targeted Goertzel bins rather than a full FFT.
- Exclude warmup and non-running frames.

### 7.5 Corrective coherent fraction

CCF_corrective down-weights coherent stick power that is in phase with the disturbance:

```text
psi = 0.5 * (1 - cos(phase(stick) - phase(disturbance)))
CCF_corrective = sum(psi * coherent_stick_power) / P_total_stick
```

Interpretation:

- CCF near CCF_corrective means coherent effort is mostly corrective.
- CCF greater than CCF_corrective means the participant is moving at the disturbance frequencies but partly driving rather than opposing the disturbance.

### 7.6 Disturbance rejection ratio

DRR compares observed error power with the predicted open-loop error power from the known rate disturbance:

```text
DRR = 1 - P_error_observed / P_error_open_loop
```

Interpretation:

- `1` means perfect rejection.
- `0` means no better than unattended open-loop response.
- negative means the participant made the disturbance worse.

### 7.7 Per-callout interference

The focal dual-task cost is:

```text
deltaRmse = RMSE_callout_window - RMSE_baseline
```

Baseline choices:

| Baseline | Use |
|---|---|
| Within-session outside-callout baseline | Fast in-app predicted-vs-observed view. |
| Participant's same-load no-secondary baseline | Thesis/paper analysis; stricter and aligned with the 2 by 3 design. |

Always state which baseline was used.

### 7.8 Secondary-task timing and accuracy

Common derived measures:

| Metric | Source | Meaning |
|---|---|---|
| completion rate | `pattern_log_entries`, `data_entries` | Commit vs dismiss/abort/expiry. |
| time to first atom | first non-scaffolding `atom_received` after callout | Perception/decision latency. |
| time to commit | terminal `execution_commit.durationMs` or `data_entries.timeToConfirmMs` | Full secondary-task duration. |
| value error | `abs(valueEntered - expectedValue)` | Entry accuracy. |
| abort/timeout rate | `execution_abort.reason` | Structural failure mode, not missingness. |

Timeouts are data. A timeout may indicate the participant lost the secondary-task thread under primary load.

### 7.9 Gaze AOI dwell

For one callout window and one area of interest:

```text
dwellFraction = gaze samples inside AOI / gaze samples in window
onScreenFraction = gaze samples inside viewport / gaze samples in window
```

Report `sampleCount` and `onScreenFraction` with any gaze result.

---

## 8. Quality flags and exclusion rules

These are recommended analysis flags. A study may choose stricter thresholds, but it should report them.

| Flag | Rule | Action |
|---|---|---|
| `practice_session` | session's scenario has `scenarioType = "practice"` | **Exclude from analysis entirely** — practice is warm-up, never a data point. This holds regardless of `outcome` (a completed, callout-bearing practice trial is still practice) and is **not** overridable by `--include-incomplete`. Practice trials share a modality/load with experiment cells, so failing to drop them silently contaminates that cell. |
| `orphaned_session` | `sessions.summary_json.outcome = "orphaned"` | Exclude from confirmatory analysis; inspect for salvage. |
| `abandoned_session` | `outcome = "abandoned"` | Keep only if abandonment is part of the research question. |
| `no_tracking_samples` | zero `tracking_samples` for session | Exclude primary-task metrics. |
| `missing_dt` | substantial samples without finite positive `dt` | Use legacy fallback only for exploratory analysis. |
| `non_running_frames` | samples with `trackingStatus != "running"` | Drop from spectral metrics; report count. |
| `frame_rate_unstable` | spectral metric returns reason `frame_rate_unstable` | Set CCF/DRR to missing for confirmatory analysis. |
| `insufficient_frames` | spectral metric returns reason `insufficient_frames` | Set CCF/DRR to missing. |
| `no_disturbance` | spectral metric returns reason `no_disturbance` | Do not compute regulator spectral metrics. |
| `no_gaze_consent_or_capture` | no `gaze_samples` | Treat gaze measures as missing, not zero. |
| `poor_gaze_quality` | low on-screen fraction or failed calibration | Report separately or exclude gaze-only analyses. |
| `missing_scenario` | session references scenario not present/exported | Keep behavioural data, but flag provenance weakness. |
| `tracking_loss_minor` | `summary_json.trackingLoss.droppedFrames > 0` and (fraction < 0.01 OR `attemptedFrames` < 600) | Exclude from spectral metrics (CCF, CCF_corrective, DRR require contiguous windows); time-domain metrics (RMSE, stick RMS) are usable. Report the flag and the fraction. Note: short sessions (< 600 attempted frames) can carry `droppedFraction` ≥ 0.01 and still receive `minor` rather than `void`; treat the spectral exclusion identically. |
| `voided_data_loss` | `summary_json.outcome = "voided_data_loss"` | Exclude entirely. The session was aborted mid-run by the instrument because tracking loss reached ≥ 1 % (after ≥ 600 attempted frames). The participant cell was re-run during collection; a replacement completed session exists. |
| `superseded_session` | `summary_json.outcome = "superseded"` | Exclude entirely. Manual curation value set by the researcher when a session was replaced by a re-run; written by hand in the database, not by any code path. |

In a paper, the exclusion table should list counts per condition so exclusions cannot hide a modality-specific failure.

### 8.1 Analysis roles (practice / baseline / experiment)

Every completed session resolves to exactly one **analysis role**, derived from its scenario `scenarioType` (and, for legacy runs predating the flag, callout count). The role — not the incidental modality/load tag — decides how a session is used:

| Role | Rule | Use in the 2 × 3 analysis |
|---|---|---|
| `practice` | `scenarioType = "practice"` | Excluded entirely (warm-up; see `practice_session` above). |
| `baseline` | `scenarioType = "baseline"`, or (legacy) a completed session with **zero callouts** | A **secondary-free reference only**. It is the RMSE_Δ baseline (matched by load; per §7.7) and is **never pooled into a modality × load cell**. Its modality tag is incidental. |
| `experiment` | a completed, callout-bearing measurement trial | The **only** role that fills a modality × load cell (one trial per cell per participant). |

A baseline shares a modality/load tag with experiment cells (e.g. a low-load baseline authored on the touch keypad), so it must be selected by **role**, not by `(style, load)` alone — otherwise a baseline or an early practice trial can be picked as "the" cell and silently replace the real experiment trial. The report generators (`generate_participant_report.py`, `cohort_report.py`) route every cell selection and every pooled aggregate (RMSE, CCF, DRR, RMSE_Δ, atoms, per-callout, per-role locus) through the `experiment` role; baselines feed in only as the RMSE_Δ reference.

Experiment and baseline trials share the **same trial duration** (180 s in the current scenario set); practice may differ. Report any trial-duration heterogeneity, since it changes the steady-state sample budget.

---

## 9. Falsifiability contract

The data pipeline is designed so the theory can fail visibly.

### 9.1 Structural prediction can fail

The Wickens-MRT prediction is derived from pattern specs before participant data:

```text
physical.joystick.keypad > touch.keypad > voice.handsfree
```

for primary-task interference with `physical.joystick.regulator`.

The prediction fails if observed `deltaRmse` does not follow that ordering, or if load does not amplify the predicted gaps under the planned high-load condition. A failure is informative: it can mean the channel-load model is incomplete, the task implementation does not instantiate the theoretical contrast, or the metric lacks sensitivity.

### 9.2 Metric interpretation can fail

CCF/DRR are not decorative metrics. They should triangulate:

- high CCF and high DRR: effective disturbance rejection,
- high CCF and low/negative DRR: coherent but misdirected or badly phased control,
- low CCF and low DRR: remnant/noisy control,
- low CCF and good RMSE: possible chance cancellation, low-gain strategy, or metric-window issue.

If RMSE, CCF, CCF_corrective, and DRR disagree, the disagreement is a result to explain, not a reason to pick the friendliest metric.

### 9.3 Reproducibility can fail

The regulator disturbance should be byte-identical for the same:

```text
disturbancePreset, disturbanceSeed, disturbanceOnsetS, t
```

If a later build produces a different disturbance for the same tuple, the dataset is not comparable without versioning the generator change.

### 9.4 Data capture can fail

The persistence layer exposes failure modes:

- API unavailable,
- high-volume buffer overflow,
- orphaned sessions,
- missing tracking/gaze rows.

These are visible data-quality states. They must be surfaced and counted, not silently smoothed away.

---

## 10. Minimal reviewer audit

A skeptical reviewer should be able to ask these questions and answer them from the dataset:

1. Which scenario and primary-task parameters produced this session?
2. Was the disturbance low or high, and what frequencies were active?
3. Was the participant actually controlling during the metric window?
4. Which secondary pattern was active during each callout?
5. Did the secondary task commit, abort, dismiss, or expire?
6. What value was requested, what value was entered, and was it valid?
7. Did RMSE worsen during the callout relative to baseline?
8. Did the structural Wickens prediction match the observed interference?
9. Did CCF/CCF_corrective/DRR support the same interpretation as RMSE?
10. Were any rows excluded, and did exclusions cluster by condition?
11. If gaze is reported, how many samples were on screen and which AOIs were used?
12. Can the headline metrics be recomputed from raw rows?

If any answer requires private notes outside the database, the databook or export needs another field.

---

## 11. Useful SQL starting points

These are inspection queries, not a complete analysis pipeline.

List completed experiment sessions:

```sql
SELECT
  id,
  created_at,
  json_extract(params_json, '$.participantId') AS participant_id,
  json_extract(params_json, '$.interactionStyle') AS interaction_style,
  json_extract(params_json, '$.primaryTaskId') AS primary_task,
  json_extract(params_json, '$.disturbancePreset') AS disturbance_preset,
  json_extract(summary_json, '$.durationS') AS duration_s
FROM sessions
WHERE json_extract(params_json, '$.sessionType') = 'experiment'
  AND json_extract(summary_json, '$.outcome') = 'completed'
ORDER BY created_at;
```

Count samples by session:

```sql
SELECT session_id, COUNT(*) AS n_samples, MIN(t) AS t0, MAX(t) AS t1
FROM tracking_samples
GROUP BY session_id
ORDER BY n_samples DESC;
```

List terminal pattern executions:

```sql
SELECT
  session_id,
  execution_id,
  pattern_id,
  kind,
  t,
  json_extract(entry_json, '$.durationMs') AS duration_ms,
  json_extract(entry_json, '$.reason') AS abort_reason
FROM pattern_log_entries
WHERE kind IN ('execution_commit', 'execution_dismiss', 'execution_abort', 'execution_incomplete')
ORDER BY session_id, t;
```

List callout events:

```sql
SELECT
  session_id,
  callout_id,
  event_type,
  t,
  json_extract(event_json, '$.expectedValue') AS expected_value,
  json_extract(event_json, '$.observedValue') AS observed_value,
  json_extract(event_json, '$.valueMatches') AS value_matches
FROM task_intervals
WHERE event_type LIKE 'callout_%'
ORDER BY session_id, t;
```

Count gaze rows:

```sql
SELECT session_id, COUNT(*) AS n_gaze, MIN(t) AS t0, MAX(t) AS t1
FROM gaze_samples
GROUP BY session_id
ORDER BY n_gaze DESC;
```

---

## 12. Developer map

| Concern | Code |
|---|---|
| SQLite schema and migrations | [src/server/schema.mjs](../../../src/server/schema.mjs) |
| HTTP persistence API | [src/server/api.mjs](../../../src/server/api.mjs) |
| Browser persistence adapter | [src/app/utils/serverDbClient.ts](../../../src/app/utils/serverDbClient.ts) |
| DB compatibility types | [src/app/utils/db.indexeddb.ts](../../../src/app/utils/db.indexeddb.ts) |
| Primary control and disturbance | [src/app/sim/primaryControl.ts](../../../src/app/sim/primaryControl.ts) |
| Regulator spectral metrics | [src/app/sim/regulatorSpectralMetrics.ts](../../../src/app/sim/regulatorSpectralMetrics.ts) |
| Spectral primitives | [src/app/sim/spectralAnalysis.ts](../../../src/app/sim/spectralAnalysis.ts) |
| Structural pattern types | [src/app/spec/types.ts](../../../src/app/spec/types.ts) |
| Pattern catalog | `src/app/spec/patterns/*.ts` |
| Interpreter execution | `src/app/spec/interpreter/` |
| Execution grouping and RMSE-delta helpers | [src/app/utils/metrics.ts](../../../src/app/utils/metrics.ts) |
| Cohort and metrics export | [src/app/utils/metricsExport.ts](../../../src/app/utils/metricsExport.ts) |
| Gaze analysis primitives | [src/app/utils/gaze/gazeAnalysis.ts](../../../src/app/utils/gaze/gazeAnalysis.ts) |

When changing code, preserve these invariants unless an ADR updates the databook:

- `session_id` remains the join key across domain tables.
- `t` remains session-relative seconds.
- raw tracking signals remain sufficient to recompute RMSE, stick RMS, CCF, CCF_corrective, and DRR.
- `pattern_id` remains the structural analysis key.
- `entry_json` remains the authoritative pattern-log payload.
- gaze remains optional and video-free.
- legacy ECS fields remain explicitly deprecated.

---

## 13. Open databook gaps

These should be closed before a public dataset or open-source release:

- Add a machine-readable data dictionary for CSV export columns.
- Version scenario templates used in the pilot and main study.
- Add explicit `disturbanceSeed` and `errorNormaliserDeg` columns to cohort export if they are not recoverable from scenario/session metadata.
- Decide the confirmatory `dtJitterCoV`, gaze-quality, and minimum-frame thresholds and report them in the Methods.
- Freeze a sample anonymised database fixture for reviewers and developers.

Closed: `docs/reports/cohort_report.py` and `docs/reports/generate_participant_report.py` regenerate the cohort and per-participant tables from SQLite.
