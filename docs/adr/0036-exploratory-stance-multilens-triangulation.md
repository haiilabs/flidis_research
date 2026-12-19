# ADR 0036 — Exploratory stance; tiered multi-perspective triangulation

Status: Accepted

**Date:** 2026-07-02
**Relates:** [ADR 0035](0035-analysis-roles-practice-baseline-experiment.md) (analysis roles), [ADR 0033](0033-mrq-subjective-resource-profile.md) (MRQ instrument), [ADR 0025](0025-tobii-eye-tracker-lab-gaze.md) (gaze paths; empirical attention substrate). Supersedes the confirmatory framing in `generate_participant_report.py` / `cohort_report.py`.

## Context

The report generators framed the study as a **confirmatory** test: the §6 conclusion read "Against the hypotheses" and adjudicated H1–H6 with verdict vocabulary ("Confirmed", "the structural prediction survives", "candidate falsification"), and §1/§4.2 asked whether observed control cost "matches" the CompSpec-predicted ordering.

This is epistemically wrong for this thesis. The predictive framework — CompSpec spec-language decomposition feeding a modified conflict-only Multiple-Resource-Theory (MRT) predictor — is the author's own proposal, following established theoretical commitments (Wickens MRT, McRuer crossover) but **not itself validated**. A study cannot "confirm" a hypothesis against an instrument whose own validity is the open question; a modification of a canonical framework must not posit its own confirmation. The contribution is the *method* and its first instantiation; confirmation is future work for others who apply the method to their own studies.

A second problem surfaced in the triangulation (§5.4). It ranked NASA-TLX, MRQ, FLIDIS-Usability and observed RMSE_Δ on a single axis captioned "1 = most demanding / least usable / most interfering" — fusing three distinct referents. Usability is a property of the *modality* (interface quality); NASA-TLX is *global workload* (a single hard task raises it); neither measures dual-task **interference**. Treating a usability-vs-RMSE_Δ divergence as instruments "disagreeing about interference" is a category error. Only MRQ, read as **resource overlap with the primary task's channels**, is subjectively diagnostic of interference — the same conflict structure the MRT predictor formalises (the code's §5.2 "structural triangulation" already gestures at this before §5.4 flattens it away).

## Decision

### 1. The reports are exploratory, not confirmatory

The objective is to **explore the mechanism of dual-task interference** (a continuous compensatory regulator × a discrete data-entry task serviced by three modalities) **through the proposed CompSpec/MRT framework, instantiated in this study**. The framework is presented, not validated. Consequences for the generated prose:

- §6 "Against the hypotheses / H1–H6" becomes **"Exploratory probes"**: each item reads *"the framework anticipates X; in this data, Y; [converges with / diverges from]."* No "Confirmed / falsified / survives / matches" vocabulary anywhere.
- §1 overview, §4.2 observed-vs-predicted, and the rank-order check keep the *comparison* but drop the *verdict*: "converges with / diverges from", not "matches / does not match the prediction".
- Confirmation is explicitly deferred to future replication by independent studies applying the method.

### 2. The framework schema — three cores, plus the adjudication cut

**Amended 2026-07-02 (schema redesign).** The perspectives are organised into **three cores** by epistemic source. Convergence/divergence is the object of study *across* these cores.

**Core A — Theoretical** (the plural "theories"; each is a *pre-data prediction* of interference from structure):

| Set | Mechanism | Predicts | Driver | Status |
|---|---|---|---|---|
| Set 1 | MRT resource conflict | intensity | which resource channels overlap | active |
| Set 2 | Threaded cognition (bursty, step-locked) | procedural bottleneck | execution count N (shortest-path, structural) | designed, not yet built |
| Set 3 | Sustained resource occupancy | tonic occupancy | time on channel (N·t; KLM for manual, empirical for voice) | designed, not yet built |

(SEEV, previously floated as a visual-attention lens, is **not** part of the redesigned theoretical core; gaze/AOI evidence sits with the empirical frequency-domain analysis.)

**Core B — Empirical** (measured, not predicted): **Control Outcome Data** (RMSE_Δ and the per-role locus signals — the active `observed` lens), the **McRuer Crossover Model**, and **Frequency-Domain Analysis** (CCF / DRR / coherent power). The last two already exist in the reports as the §4 spectral/control-strategy layer; only Control Outcome Data is currently a ranking lens (see `docs/platform/reference/control-metrics.md`).

**Core C — Subjective** (self-report): **NASA-TLX** (felt workload magnitude), **MRQ** (which resources were used), **FLIDIS-Usability** (modality quality).

**The adjudication cut (orthogonal to the cores).** Reading convergence requires separating lenses that are *diagnostic of interference* from those that only *inference* it — this governs the triangulation tiers (§3), cutting across the three cores:

| Adjudication family | Lenses (by core) | Referent |
|---|---|---|
| Interference-diagnostic | Theoretical Set 1 (Set 2, Set 3 later); Empirical Control-Outcome (+ McRuer/freq-domain); Subjective **MRQ-overlap** | the mutual dual-task cost or its mechanism |
| Workload / usability (contextual) | Subjective NASA-TLX; FLIDIS-Usability | general cost / quality of the modality; interference only *inferable* |

**MRQ overlap vs total.** MRQ measures resource *demand*. Demand becomes *interference* only via **overlap with the primary task's channels** (all spatial for the tracker: response·spatial·proprioceptive, perception·spatial·visual, cognition·spatial·visual). MRQ summed as a **total** is a demand ranking (a modality may load channels the tracker does not use); its interference-diagnostic form is the conflict-relevant **overlap**, computed with the same conflict matrix as Set 1 (the subjective analogue of the Set 1 score). The full MRQ demand profile remains descriptive (§5.2); MRQ-overlap is the interference-tier lens.

### 3. Triangulation is a tiered, extensible perspective bank

§5.4 is restructured into two tiers, not one flat table:

1. **Interference tier** — convergence/divergence is adjudicated *here*, among interference-diagnostic lenses only, normalised so rank 1 = most interfering. Rank table + qualitative narrative; **no concordance statistic**. This is the core exploratory finding: whether independent interference lenses converge, and where they diverge (a finding in itself).
2. **Workload / usability tier** — NASA-TLX and FLIDIS-Usability on their own axes ("most workload", "least usable"), compared to the interference ordering only as a *secondary* felt-vs-measured question. Divergence here is expected and interpretable, never a "disagreement about interference".

The lens bank is a registry (`docs/reports/lenses.py`) carrying a `family` per lens, so Set 2, Set 3, the McRuer/frequency-domain empirical lenses, and MRQ-overlap refinements are added as registry entries without reworking the section. The triangulation is **not frozen at any fixed count**. Applying multiple independent perspectives — across all three cores — within a single instrument (FLIDIS) is itself a stated novelty.

### 4. Reporting is fully data-driven on the collected sample

Generated reports describe only the N actually present in `data/flidis.sqlite`. No target enrolment figure (e.g. "N = 30") appears in generated output until that data is collected. The N-scaling of inferential language (ADR-independent, already in `cohort_report.py`) is retained.

## Consequences

- The generators (`generate_participant_report.py`, `cohort_report.py`) and a shared `lenses.py` change; report artifacts regenerate. Generated report documents are gitignored (source generators remain tracked).
- The felt-vs-measured gap is now a first-class, honestly-framed result rather than an implied instrument failure.
- Adding Set 2 / Set 3 (and the McRuer/frequency-domain empirical lenses) later is additive (one registry entry each) and does not reopen this decision.
- Any future claim of framework *validation* must come from a separate confirmatory study on an independent sample; this instrument does not make that claim.
