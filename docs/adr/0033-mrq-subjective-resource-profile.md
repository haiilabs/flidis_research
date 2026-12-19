# ADR 0033 — MRQ as a per-trial subjective resource-demand profile

Status: Accepted

## Context

The FLIDIS predictor scores interference from **derived per-resource Wickens
channel-load vectors** (ADR 0027). The administered subjective battery (ADR
history; subjective-assessment-rationale.md) carried NASA-TLX (felt workload
magnitude) and an end-of-study FLIDIS usability scale — neither of which yields
a *subjective per-resource demand profile* that could be set against the derived
vectors. The Multiple Resources Questionnaire (Boles & Adair, 2001) is exactly
that: a resource-by-resource subjective demand rating grounded in the same
Multiple Resource Theory the predictor uses.

## Decision

Administer the MRQ per trial (after each measurement session, both load levels,
alongside TLX — TLX first, then MRQ), using a **7-item flight-deck subset** of
the 17-resource instrument: visual lexical, spatial positional, spatial
attentive, short-term memory, manual, vocal, auditory linguistic. Each rated
0–4 with verbatim Boles & Adair definitions. Item metadata carries a `wickens`
channel tag so a later analysis can compare the subjective profile against the
derived channel-load vectors. Keep NASA-TLX in the battery.

## Why the 7-item subset

The full 17 would force ratings of ~10 resources the digit-entry-under-tracking
task cannot load, and present six confusable "spatial" sub-resources — inviting
mis-attribution that defeats the MRQ's diagnosticity. The paper itself sanctions
deleting irrelevant items (Boles & Adair, 2001, p.1792). The subset covers every
channel the predictor scores plus the one auditory channel it excludes.

## Why keep NASA-TLX

Different constructs. TLX = theory-neutral workload *magnitude* (normed,
literature-comparable, load manipulation-check). MRQ = theory-aligned *resource
profile* (no global magnitude, modest single-rater reliability). The MRQ is the
more thesis-relevant instrument but complements TLX rather than replacing it.

## Consequences

- Per-trial questionnaire burden rises by 7 items; mitigated by the curated
  subset and a fast 0–4 button UI.
- New analysis affordance: subjective-vs-derived channel-load comparison
  (deferred — data is captured now via the `wickens` tag; the comparison view
  is out of scope for the wiring task).
- MRQ data exports in the cohort CSV (9 columns).

## Alternatives considered

- **MRQ replaces TLX** — rejected: loses literature comparability and the simple
  load manipulation-check; MRQ has no global magnitude.
- **Full 17-item MRQ** — rejected: irrelevant-item mis-attribution and spatial-
  sub-resource confusion reduce diagnosticity.
- **End-of-study (like the usability scale)** — rejected: the per-(load×modality)
  profile is the whole point, so it must be per-trial.
