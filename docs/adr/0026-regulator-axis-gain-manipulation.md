# ADR 0026 — Regulator axis-gain asymmetry as a within-subject plant-gain manipulation

**Status:** Accepted — 2026-06-03.

## Context

The regulator rate plant uses **different per-axis gains**: pitch
`K_PITCH = 15.0` and roll `K_ROLL = 20.0` °/s per unit stick deflection
([`PLANT_CONFIG`](../../src/app/hooks/useFlightPhysics.ts)). They were originally
chosen for display feel — and incidentally echo the real-rig intuition that roll
is more responsive than pitch (CoG distance, fuselage length, feel propagation
tail-to-nose). But FLIDIS has **no vehicle dynamics** for which those physical
reasons hold: the controlled element is a pure single-integrator per axis,
`Y_c(s) = K/s`, with no actuator lag, aero, or cross-coupling (ADR 0007,
[regulator-control-system.md](../platform/reference/regulator-control-system.md)).

The BT002 bench-test data show roll RMS error consistently exceeding pitch
(~1.4–1.7×) in every modality × load cell. Because the only per-axis asymmetry
in the entire loop is the scalar gain (the disturbance amplitude is identical on
both axes), that error difference cannot come from the rig — it can only be the
operator's response to the gain. This forced a decision: remove the asymmetry
(equalise the gains) or retain and own it.

## Decision

**Retain the 15/20 °/s asymmetry and treat it as a deliberate within-subject
manipulation of controlled-element gain**, documented as part of the
methodology, with per-axis control-strategy metrics (CCF, DRR, stick RMS)
reported alongside the combined values.

## Rationale — why this matters for distinguishing control behaviour from interference

The study's object is *interface-driven interference*: does a secondary modality
disrupt the tracking task, predictably from its channel-load structure?
Control-dynamics behaviour intrinsic to the plant must be **separable** from that
interface effect. The gain asymmetry, read through the McRuer crossover model,
provides exactly such a separation:

- Near crossover the operator adapts loop gain to hold a roughly
  **gain-invariant crossover frequency** `ω_c` (McRuer & Jex, 1967). The
  disturbance-rejection component of error then scales with `ω_c`, **not** with
  the controlled-element gain `K` — so it is axis-neutral.
- The operator's **remnant** — output not linearly correlated with the display,
  injected at the stick and roughly constant in stick units (McRuer & Krendel,
  1959; McRuer & Jex, 1967) — passes through the plant gain on its way to
  attitude, so its contribution to error scales **linearly with `K`**.

Equalising the gains (`K_pitch = K_roll`) would make these two error sources
indistinguishable across axes — one could not tell remnant amplification from
disturbance rejection. The asymmetry instead turns the two axes into a
**within-subject contrast in controlled-element gain at fixed disturbance and
fixed operator**, isolating the remnant/coherence component of control
behaviour. That isolation is what lets us measure this control-behaviour
property cleanly, so it is not mistaken for — or confounded with — secondary-task
interference.

## Prediction (pre-specified; derived, not fit)

With identical disturbance amplitude per axis and a single operator per trial:

- **CCF_roll < CCF_pitch** — the higher-gain axis spends a larger share of stick
  power on remnant, leaving a smaller coherent fraction.
- **DRR_roll < DRR_pitch** — worse disturbance rejection on the higher-gain axis.
- **Stick RMS approximately equal across axes** — the operator does not work
  *less* on roll; the gain, not effort, drives the difference.
- First order, when remnant dominates, the per-axis error ratio approaches the
  gain ratio: `RMS_roll / RMS_pitch ≈ K_roll / K_pitch = 20/15 ≈ 1.33`.
- **Falsification:** a control condition with `K_pitch = K_roll` should largely
  collapse the per-axis CCF/error asymmetry. If it does not, the
  gain-amplified-remnant account is wrong.

*BT002 bench-test (descriptive, n = 1):* CCF_roll < CCF_pitch in 6/6 cells
(pooled 0.27 vs 0.43) at near-equal stick RMS; per-axis error ratio ~1.4–1.5.
Consistent with the prediction — not a powered test.

## Consequences

- **Axis is a fixed factor, not exchangeable.** Per-axis pooling/modelling treats
  axis (and its gain) as a fixed effect; pitch and roll are not interchangeable
  replicates. Combined `‖e‖` / CCF / DRR are implicitly roll-weighted and reported
  as such.
- **Raw stick units are not cross-axis comparable** (different gains).
- **Per-axis CCF / DRR / stick RMS emission is pending (status corrected
  2026-06-09):** the TS spectral-metrics pipeline
  ([`regulatorSpectralMetrics.ts`](../../src/app/sim/regulatorSpectralMetrics.ts))
  currently reports combined (power-weighted) values only; the BT002 per-axis
  figures were computed offline. Emitting per-axis values in the pipeline,
  participant reports, and cohort export is owed before this manipulation can be
  analysed in the main study.
- **The interference DVs are unaffected.** `RMSE_delta` and the modality
  comparison are within-axis quantities compared across modalities that all fly
  the identical plant, so the asymmetry is constant across the focal contrast and
  differences out.
- methods.md §3.4 and the control-system reference are updated to describe the
  gains as a deliberate manipulation, superseding the earlier "display-feel
  artefact" wording.

## Alternatives considered

- **Equalise the gains (`K_pitch = K_roll`).** Cleaner for the interference
  question alone and restores axis exchangeability (doubling within-trial tracking
  replicates), but forfeits the gain manipulation and the clean separation of
  remnant from rejection. Rejected: the asymmetry is scientifically useful at no
  cost to the focal interference contrast.
- **Leave the asymmetry undocumented.** Rejected — an unowned artefact invites a
  reviewer confound question and risks the roll-error difference being misread as
  an operator deficit or an interface effect.

## References

- McRuer, D. T., & Krendel, E. S. (1959). The human operator as a servo system
  element. *Journal of the Franklin Institute, 267*(5), 381–403.
- McRuer, D. T., & Jex, H. R. (1967). A review of quasi-linear pilot models.
  *IEEE Transactions on Human Factors in Electronics, HFE-8*(3), 231–249.
