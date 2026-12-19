# ADR 0035 — Analysis roles: practice excluded, baseline referenced not pooled

Status: Accepted

**Date:** 2026-06-30
**Relates:** [ADR 0029](0029-tracking-loss-void-policy.md) (outcome eligibility gate), [ADR 0034](0034-experiment-runner.md) (experiment_runs grouping), [databook §8](../platform/reference/databook.md).

## Context

The first two full human pilots (FLIDIS003, FLIDIS004) each ran 12 sessions: 4–5 practice, 2 secondary-free baselines, 6 experiment trials (2 load × 3 modality). A deep-dive on 2026-06-30 found that `generate_participant_report.py` was selecting the **wrong session** for every low-load modality cell.

Root cause: the report pipeline admitted any session whose `summary_json.outcome == "completed"` and then selected a cell with `cell(S, style, load)` returning the *earliest* matching non-baseline session. Two facts combined to corrupt the result:

1. **Practice trials carry callouts.** The practice scenario issues the same IAS/ALT/HDG callouts as an experiment trial, so the "no callouts ⇒ baseline" heuristic did not catch them; they presented as ordinary callout-bearing sessions.
2. **Practice and baseline share the experiment cells' `(style, load)` tag.** Practice is always low-load and authored on a real modality; baselines carry an incidental modality tag too. Selecting a cell by `(style, load)` alone therefore could not distinguish a practice/baseline session from the real experiment trial.

Because every low-load practice trial precedes its experiment trial, the earliest-wins selector picked the **practice** session for all three low-load cells. Both participants' low-load metrics, RMSE_Δ, modality orderings, and the headline "matches / does not match the structural prediction" verdict were computed on warm-up data. FLIDIS003's reported "matches the prediction" was an artifact; corrected (experiment-only), neither participant's ordering matched.

A parallel issue: the narrative prose hard-asserted directional findings (e.g. "the ALT callout disrupts most", "roll exceeds pitch in every modality", "~2× the atoms of touch") inherited from early testing. These assertions printed regardless of whether the embedded numbers supported them — and after the corrected selection they frequently did not.

## Decision

### 1. Every session resolves to one analysis role

Introduce a single classifier, `session_role(scenario_type, outcome, n_callouts)`, that the loader and all cell selection route through:

| Role | Rule |
|---|---|
| `practice` | scenario `scenarioType == "practice"` |
| `excluded` | `outcome != "completed"` |
| `baseline` | `scenarioType == "baseline"`, or (legacy) completed with zero callouts |
| `experiment` | completed, callout-bearing measurement trial |

The scenario-type vocabulary (`practice` / `experiment` / `baseline`) is defined once, as the runtime `SCENARIO_TYPES` constant in `src/app/scenarios/types.ts` from which the `ScenarioType` union derives. It is exported into `docs/reports/predictor_table.json` (drift-guarded by `flidisPredictor.fixture.test.ts`) and read from there by the Python pipeline, which asserts the role names it special-cases are present in that vocabulary and excludes any scenario carrying a type the schema does not define. No scenario-type literal is hardcoded as a free-standing string in two places.

### 2. Practice is excluded completely

Practice sessions are dropped in `load()` before any metric computation, **unconditionally** — including under `--include-incomplete` / `FLIDIS_INCLUDE_INCOMPLETE=1`. Practice is not "incomplete" data to be optionally re-admitted; it is out of analysis scope. The loader logs the count of excluded practice sessions for provenance.

### 3. Baseline is a reference, never a cell

Only `role == "experiment"` fills a modality × load cell. This is enforced at every selection and pooling site: `cell()`, `atoms_by_modality()`, `callout_deltas()`, the per-axis pools, the cohort `cells()`/aggregates, and the figure writers. Baselines remain the RMSE_Δ reference (matched by load via `_attach_baseline_siblings`, per databook §7.7) and are displayed in descriptive/gaze tables labelled **"Baseline"**, never under a modality heading. The cohort report (`cohort_report.py`) applies the same `experiment`-only filter; baselines are reported as a referenced count, not pooled.

### 4. Narrative is data-driven; no hardcoded assertions

All directional/comparative prose reads its claim off the numbers via pure helpers (`cmp_word`, `rel_word`, `rank_phrase`, `order_of`, `count_phrase`, `argmax_label`, `argmin_label`). Each insight states the ordering/direction the data show and flips wording when the data flip (e.g. "IAS carries the most, not the 5-digit ALT"; "the split is near-even, so the signature is equivocal"). Per-cell claims report an honest tally ("in every cell (6/6)" / "3 of 6 cells"). A report can no longer assert a finding its own table contradicts.

### 5. Figure axes derive from the data

The metrics-timeline figure's x-extent is the actual trial duration (180 s for the current scenario set, not a hardcoded 120 s) and its RMSE ceiling is the 95th percentile of steady-state binned error (not a fixed 6°), so neither the trial tail nor a high-error participant is silently clipped.

## Consequences

- The corrected pilots: FLIDIS003 RMSE_Δ Touch 3.12 > Joystick 2.98 > Voice 0.74; FLIDIS004 Joystick 7.32 > Voice 4.63 > Touch 3.24 — neither matches the predicted Joystick > Touch > Voice. The pooled N = 2 cohort does match (underpowered). The earlier "FLIDIS003 matches" was practice contamination.
- Baseline-only participants (FLIDIS001, FLIDIS002 — bench tests with no experiment trials) degrade to a one-line "nothing to analyse" report instead of crashing or emitting empty cells.
- Guarded by `test_report_gating.py` (`TestSessionRole`, `TestProseHelpers`); an adversarial DB re-audit confirmed every claim in the regenerated reports against `flidis.sqlite`.
- Robust cross-participant signals survive the correction: roll-error > pitch (plant gain), CCF rises with load, joystick heaviest atoms and worst subjective rank.

## Falsifiability note

The corrected pipeline keeps the falsifiability contract (databook §9): with practice removed and baselines referenced rather than pooled, a per-participant ordering that contradicts Joystick > Touch > Voice is now a genuine candidate falsification rather than a selection artifact. The cohort supplies the inference as N grows.
