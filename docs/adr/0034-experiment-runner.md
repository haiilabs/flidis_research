# ADR 0034 — Experiment runner: driven PFDHost, block-level usability + gaze, experiment_runs grouping, resume

Status: Accepted

## Context

The FLIDIS study requires 8 trials per participant (2 baseline trials + 6
experiment trials — 2 load levels × 3 modalities = 6 measurement cells), run in
a fixed counterbalanced block order. Practice is run manually before Begin and
is deferred per the spec; it is not part of the 8-trial block. Before this runner existed, a researcher had to
manually navigate modality routes, trigger assessments, and track progress — an
error-prone, non-reproducible procedure unsuitable for an empirical instrument.

Two prior plan phases ("Plan 1: Assessment wiring", "Plan 2: Runner") delivered
the pre-requisites: per-trial NASA-TLX + MRQ wired into `PFDHost` via the
`AssessmentOverlay`, the `usePostSessionFlow` hook managing the assessment
handoff, and the `experiment_runs` SQLite table for grouping runs.

The runner needed to:

- Sequence all 8 trials without manual navigation.
- Drive a `PFDHost` session per trial (scenario, modality, load condition) and
  hand off to post-trial TLX + MRQ without researcher intervention.
- Administer FLIDIS-Usability once per modality (retrospective) and capture the
  cross-modality ranking in-app at the end of the block.
- Run gaze calibration once at block start (not per-trial) without making it a
  hard gate.
- Support resume if the session is interrupted mid-block.

## Decision

Build a `/experiment` route (launched from the dashboard "Start Experiment"
CTA) that implements a self-contained experiment runner with the following
design:

**Driven PFDHost seam.** The runner mounts a `PFDHost` in a controlled
sub-view, passing the trial's scenario, modality, and load as props. After the
participant finalises the session, `PFDHost`'s `usePostSessionFlow` hook fires
the per-trial NASA-TLX then MRQ via `AssessmentOverlay`. The runner listens for
the assessment-complete signal to advance to the next trial. The host runs as it
does in the normal modality routes — no forking of session lifecycle logic.

**Block-level usability + gaze.** FLIDIS-Usability is shown once after all 8
trials complete, administered three times in sequence (one per modality,
retrospective), followed by the in-app cross-modality ranking. This supersedes
the earlier design (per-modality-after-high-load) recorded in
subjective-assessment-rationale.md §1. Gaze calibration (`/gaze-check`) is
offered once at block start, before the first trial, and is skippable — gaze is
available-not-validated (ADR 0025) and must not block data collection.

**Counterbalancing + scenario model (per experimental-protocol.md §5; corrected
2026-06-30).** Modality-block order uses the six permutations (TJV, TVJ, JTV,
JVT, VTJ, VJT) assigned **4 participants per permutation** (`floor((p-1)/4) mod
6`). Within-block load order follows **participant parity** — odd → low-then-high,
even → high-then-low — applied to both baselines (which precede block 1) and
every modality block. Scenarios are **interface-agnostic**: a scenario carries a
load and a value-**set** label ("Set A/B/C"), never a modality; the runner maps
the three sets to modalities by a fixed bijection (sorted set labels →
`STUDY_MODALITIES` order) rather than parsing modality names. Participant ids are
formatted `FLIDIS001`; the numeric part drives counterbalancing. (Manual,
non-counterbalanced setups bypass the runner and use the `/pfd` routes directly.)

**`experiment_runs` grouping with `runId`/`trialIndex` session tags.** Each
runner invocation writes a row to `experiment_runs` (participant ID, start time,
counterbalance order). Each trial session is tagged with `runId` (the
`experiment_runs` PK) and `trialIndex` (0-based position in the block) via
session metadata, enabling per-run grouping in the results view and reporting
pipeline without changing the session schema.

**Resume at completed-trial granularity.** On runner load, the client queries
`experiment_runs` for an in-progress run for the participant. If found, it
counts the trials already completed (sessions with an end time tagged to that
`runId`) and resumes from `trialIndex + 1`. Completed trials are not re-run.
Partially-completed trials (interrupted mid-session) are flagged and the
participant is prompted to re-run that trial before continuing.

**End-block usability: study labels, Back navigation, deferred persistence
(added 2026-06-30, from live-session feedback).** The end-block flow rates the
three modalities in sequence (`EndBlockUsability`) then takes the cross-modality
ranking (`ModalityRanking`). Three refinements:

- *Study labels.* Each modality is shown by its full participant-facing study
  name — **Touch Keypad**, **Joystick Keypad**, **Voice Handsfree**
  (`studyModalityLabel`) — on the usability header and the ranking screen,
  replacing the ambiguous short sidebar labels (`Keypad` / `Joystick` /
  `Hands-Free`).
- *Back navigation.* A prior run had a participant skip a modality's form with
  no way to return, forcing a paper log. The participant can now step back to any
  earlier modality (or back from the ranking screen to the last modality) to
  correct an answer; answers are held in component state and pre-filled on
  return. (NASA-TLX and MRQ are single-page per-trial assessments and need no
  Back affordance.)
- *Deferred persistence.* Usability ratings are written exactly **once per
  modality, in order, only when the ranking is submitted** — not incrementally as
  each form completes. The assessment store is append-only
  (`submitAssessmentResult` adds a row; cohort/report reads take the *first*
  matching row), so persisting on every forward step would leave duplicate
  `flidis-usability` rows once a participant edits via Back, and the stale row
  would win on read. Deferring to the single terminal step guarantees one row per
  modality carrying the final values.

## Consequences

- A participant can complete the full 8-trial block without touching the sidebar
  or navigating manually — the runner is the only operator-facing surface during
  data collection.
- Block-level usability administration is retrospective across all trials for
  a modality, which carries recency risk; this is acceptable because the scale
  is descriptive-only and not used inferentially (subjective-assessment-
  rationale.md §4, §4.6).
- The `experiment_runs` table adds a lightweight grouping layer without
  changing the session schema; existing results views and the Python reporting
  pipeline read sessions as before, with `runId`/`trialIndex` as optional
  filters.
- Resume granularity is at the trial level; a crash mid-assessment (after the
  session is finalised but before the per-trial TLX/MRQ overlay completes) may
  leave an assessment partially recorded — the runner treats a finalised session
  as complete and does not re-administer.
- End-block usability persistence is deferred to ranking submit (one write per
  modality, final values, no duplicate `flidis-usability` rows under Back-edit).
  The trade-off: a crash during the end-block flow loses any end-block ratings
  entered so far and the end-block restarts on resume — acceptable for the short
  (~1–2 min) terminal flow, and preferable to append-only duplicate corruption
  that would silently win on read.

## Alternatives considered

- **Manual navigation (no runner)** — rejected: error-prone, not reproducible,
  unsuitable for an empirical instrument; requires researcher to manage
  ordering and assessment timing.
- **Per-trial usability** — rejected: the usability scale is modality-level, not
  load-level; administering it after each of the two load trials for a modality
  duplicates ratings without adding signal and inflates burden. End-of-block
  retrospective is the design intent (subjective-assessment-rationale.md §1).
- **Per-session gaze calibration** — rejected: gaze calibration is a
  seated-session setup step, not a per-trial reset; re-calibrating between trials
  would add ~2 min per trial and invalidate cross-trial gaze continuity.
- **Resume at session level (not trial)** — rejected: sessions are the atomic
  data unit; resuming mid-session would require partial-session logic throughout
  the host. Trial granularity (a completed session = a completed trial) is the
  natural boundary.
