# ADR 0010 — Wickens canonical predictor, predicted-vs-observed chart, data export

**Status:** Superseded by [ADR 0030](0030-mrt-parameterisation-owned-cognition-reinstated.md).
**Refined by:** [ADR 0027](0027-derived-channel-load.md) — the predictor's demand vectors come from *derived* channel-load (not hand-assigned). The `channel_load_summary` union remains the time-collapsed pattern-pair score; the per-atom trajectory supersedes it for the locus analysis.

> **Forward note (2026-06-15, ADR 0030).** Two claims in this ADR are now
> corrected. (1) The conflict matrix here is described as the "**literal Wickens
> 2008 conflict coefficient matrix**" (Decision 1, and the user-quote in Context).
> This attribution is **inaccurate**: Wickens (2008) is a workload review and
> contains **no** conflict matrix. The numerically-additive conflict scheme MRT's
> computational versions use appears in **Wickens (2002)** (and Horrey & Wickens,
> 2003) as the *0.2 baseline + 0.2 per shared dimension* additive rule, which
> yields uniform per-dimension values — not the graded `sensory 0.9/0.5, …` table
> shipped here. FLIDIS's same/cross values are an **owned parameterisation** of
> MRT's ordinal commitments, now named `FLIDIS_CONFLICT` (the constant
> `WICKENS_2008_CONFLICT` was renamed), with the genuine Wickens (2002) additive
> scheme provided separately as `WICKENS_2002_ADDITIVE`, a sensitivity knob. (2)
> The predictor now **scores** the cognition stage (amodally) on both task sides
> rather than reading perception/response only. The frozen prediction matrix moved
> from 2.30/2.20/1.70 to **2.108/2.000/1.700** (ordering preserved, and now robust
> under both matrices). See ADR 0030 for the full rationale.

## Context

Sprint 005 ([ADR 0009](0009-wickens-mrt-attribution.md)) closed the
v2.2 data layer for dual-task analysis. `pattern_log_entries` carries
both continuous primary windows and transactional secondary executions
in one store; `joinPrimaryWithSecondaries` produces an `AttributionLink[]`
that pairs them by `sessionId` + time-window overlap.

What's missing for the ICMI'26 paper draft is the **model layer that
turns attribution data into a Wickens-MRT prediction**, plus the
**UI** to make that prediction visible alongside observed effects, plus
the **export** path so the same data is reachable by R / Python tooling.

ADR 0009 deferred the predictor because the weight question hadn't
been settled. The user resolved it on 2026-05-19:

> Use Wickens' canonical predictor — literal Wickens 2008 conflict
> coefficient matrix.

This unblocks Sprint 006. Three deliverables, all paper-facing.

### What changes vs ADR 0009

ADR 0009 said the predictor "needs paper-author weights" and queued
it as a follow-up. ADR 0010 takes the same module shape — read the
output of `joinPrimaryWithSecondaries`, multiply by a weight source —
and pins the weight source as the canonical Wickens 2008 conflict
matrix. The data layer doesn't change.

### What the catalog already gives us

A discovery from re-reading Sprint 001's spec types
([src/app/spec/types.ts](../../src/app/spec/types.ts)): every atom
carries a `WickensDimension`:

```ts
interface WickensDimension {
  stage:              'perception' | 'cognition' | 'response';
  code:               'verbal' | 'spatial';
  sensory:            'visual' | 'auditory' | 'tactile' | 'proprioceptive';
  visual_processing:  'focal' | 'ambient' | 'n/a';
}
```

And every Pattern's `channel_load_summary` is the dedup'd union over
atom dimensions (Sprint 001 Ticket 02 wired this via
`deriveChannelLoadSummary(composition)`). **Demand vectors per pattern
are already in the catalog** — no separate authoring step. The
predictor module reduces to:

1. Encode the Wickens 2008 conflict coefficient matrix as a TypeScript
   constant with citation.
2. For each `AttributionLink`, look up both patterns' `channel_load_summary.input`.
3. Compute pairwise conflict over the dimension category set.

This is leaner than ADR 0009's pre-look suggested — the per-task
demand vectors don't need hand-assignment + citations because they're
embedded in the pattern catalog already.

## Decision

### Decision 1 — Wickens canonical predictor in a new pure module

A new `src/app/utils/wickensPredictor.ts` exports:

```ts
/** Per-dimension conflict coefficient table from Wickens (2008). */
export const WICKENS_2008_CONFLICT: WickensConflictMatrix;

export interface WickensConflictMatrix {
  stage:             { same: number; cross: number };
  code:              { same: number; cross: number };
  sensory:           { same: number; cross: number };
  visual_processing: { same: number; cross: number };
}

/**
 * Predicted interference between two patterns under Wickens' Multiple
 * Resource Theory. Reads each pattern's `channel_load_summary.input`
 * (the dedup'd WickensDimension list Sprint 001 encoded) and returns
 * a non-negative score — higher means more resource conflict.
 */
export function predictInterference(
  primaryPatternId:   string,
  secondaryPatternId: string,
  matrix?:            WickensConflictMatrix,   // defaults to WICKENS_2008_CONFLICT
): number;

/**
 * Per attribution link, attach the predicted-interference score
 * and the modality-pair key the score corresponds to.
 */
export function annotateLinks(
  links:   AttributionLink[],
  matrix?: WickensConflictMatrix,
): AnnotatedAttributionLink[];

export interface AnnotatedAttributionLink extends AttributionLink {
  predictedInterference: number;
  modalityPairKey:       string;   // `${primaryPatternId} | ${secondaryPatternId}`
}
```

**Algorithm.** For every pair `(dim_A ∈ primary.channel_load_summary.input, dim_B ∈ secondary.channel_load_summary.input)`:

```
pairConflict =
   (dim_A.stage             === dim_B.stage             ? M.stage.same             : M.stage.cross)
 + (dim_A.code              === dim_B.code              ? M.code.same              : M.code.cross)
 + (dim_A.sensory           === dim_B.sensory           ? M.sensory.same           : M.sensory.cross)
 + (dim_A.visual_processing === dim_B.visual_processing ? M.visual_processing.same : M.visual_processing.cross)
```

Pattern-level conflict is the **mean** of `pairConflict` across all
`A × B` dimension pairs. Mean over sum because pattern dimension lists
are dedup'd unions — using the sum would over-weight patterns with
more atom variety. Mean is the right normalisation when the underlying
shape is "what resources does this pattern touch?", not "how many
atoms touch them."

**Wickens 2008 matrix values.** From Wickens (2008), *Multiple
resources and mental workload*, Human Factors 50(3), and the earlier
computational MRT formulation in Wickens (2002):

| Dimension          | Same | Cross |
|--------------------|------|-------|
| stage              | 0.7  | 0.2   |
| code               | 0.7  | 0.1   |
| sensory            | 0.9  | 0.5   |
| visual_processing  | 0.7  | 0.2   |

These are encoded as a constant with the citation in source. They are
the canonical reference set — papers commonly cite-and-adapt but
Sprint 006 ships them literally per the user's 2026-05-19 decision.

### Decision 2 — Predicted-vs-observed scatter chart on `/results`

A new section in `/results` titled **"Wickens predicted vs observed
interference"** — visible whenever any attribution links exist in the
current session filter. One scatter plot:

- **X-axis:** predicted Wickens interference score (from
  `predictInterference`).
- **Y-axis:** observed interference proxy. Sprint 006 uses
  *secondary commit-latency ratio*: the secondary's `durationMs`
  during overlap divided by that secondary pattern's median `durationMs`
  across all executions in the filter (overlap and non-overlap alike).
  Ratio > 1 means slower-than-usual during a primary; ratio < 1 means
  faster. NaN-protected — secondaries with no median (single-execution
  edge) are excluded.
- **Aggregation level:** **per modality pair**, not per link. Each
  point is one `(primaryPatternId, secondaryPatternId)` pair, plotted
  at the predicted score for that pair and the mean observed ratio
  across all overlap links for that pair. Per-link scatter is too noisy
  to read at ~21 possible pairs × tens of executions.
- **Hover tooltip:** modality-pair key + N (overlap count) + raw values.
- **Reference line:** y = 1 (no interference) drawn faintly so the
  reader can see "above the line = secondary slowed during overlap"
  at a glance.

No regression line in Sprint 006 — the paper will compute correlation
externally from the exported data; a regression overlay in the UI
risks looking like a model fit. Keep the chart honest: dots + the
reference line.

### Decision 3 — CSV / JSON export of attribution + predictor data

A new "Export" button in the `/results` header, opening a small
chooser:

- **Format:** CSV (one row per annotated attribution link) or JSON
  (the full annotated link array + a per-session summary block).
- **Scope:** the current session filter (or "all sessions" when no
  filter is active).
- **Filename:** `flidis-metrics-{sessionId-or-all}-{YYYY-MM-DD}.{csv,json}`.

**CSV columns** (one row per attribution link):
`sessionId, primaryExecutionId, primaryPatternId, secondaryExecutionId, secondaryPatternId, overlapStartedAt, overlapEndedAt, overlapMs, predictedInterference, secondaryDurationMs, secondaryDurationRatio`

**JSON shape:**
```jsonc
{
  "filter":        "<sessionId or 'all'>",
  "exportedAt":    "<ISO8601>",
  "matrixVersion": "wickens-2008",
  "patternSummaries": [ /* PatternSummary objects */ ],
  "annotatedLinks":  [ /* AnnotatedAttributionLink objects, with observed ratio */ ],
}
```

Export is pure transformation — no new DB calls beyond what
`/results` already issues. The export logic lives in
`src/app/utils/metricsExport.ts` so it's unit-testable without the
UI.

### Decision 4 — What we DON'T do in Sprint 006

- **No calibration / re-fit of the matrix.** Canonical Wickens 2008
  values only. If the paper reviewers ask for sensitivity, the matrix
  is a `const` we can swap; the model-comparison work is a follow-up
  sprint.
- **No scenario-engine work in this sprint.** The user flagged the
  scenario engine as needing a "broader rethink" on 2026-05-19; that
  conversation lives in a separate scoping doc
  ([docs/scoping/scenario-engine-rethink.md](../scoping/scenario-engine-rethink.md))
  and is on track for Sprint 007. Sprint 006 stays paper-facing.
- **No per-link scatter (only per-modality-pair).** Per-link points
  would be noisier than the chart can carry visually; ~21 modality
  pairs × dozens of links each would crowd the viewport. If the paper
  benefits from a per-link view, the CSV export already carries every
  link individually — researchers run their own scatter externally.
- **No live updates.** Page still re-reads on session change + refresh.
- **No predictor configurability in the UI** (slider to override
  coefficients, etc.). The matrix is a constant; sensitivity studies
  are done by swapping the constant + re-rendering.

## Consequences

**Predictor is a 50-line pure module.** Because the catalog already
encodes demand vectors, the model layer is essentially the conflict
matrix + a nested-loop accumulator. Unit-testable in isolation.
**The Wickens 2008 paper is cited directly in source** so a future
reader knows where the numbers come from.

**One new export path.** Mirrors the dev-panel CSV / JSON download
Sprint 002 shipped, but for the metrics layer this time.

**Chart is small.** One SVG scatter, hover tooltips, reference line.
Reuses the size + style of the existing histogram. ~80 lines of TSX.

**Sprint 006 stays focused.** Three deliverables (predictor + chart +
export), all paper-facing, all read from data already in IDB.
Scenario-engine work is queued for Sprint 007 with a separate scoping
doc as the discussion-starter — keeps the rethink conversation in its
own surface rather than tangled with the predictor implementation.

**`/results` grows by one section.** The page layout becomes:
1. Per-pattern table (Sprint 003 + 005)
2. Per-pattern detail panel (Sprint 003 + 005)
3. **NEW**: Wickens predicted-vs-observed scatter (this sprint)
4. **NEW**: Export button in the header

## Alternatives considered

- **Hand-author per-pattern demand vectors.** Pros: full control over
  what each pattern "demands" independent of the catalog's atom
  encoding. Cons: duplicates data that's already in
  `channel_load_summary` and forces a parallel source of truth.
  Rejected — Sprint 001's encoding is fit for purpose; lean on it.
- **Sum instead of mean for pattern-level conflict.** Pros: rewards
  patterns with more atoms (more total resource touchpoints). Cons:
  patterns with more dimension variety get artificially-inflated
  scores; a 1-atom pattern gets a tiny number compared to a 4-atom
  one. Rejected — the underlying signal is "what resources does this
  pattern touch?", which is a set question, not a count question.
- **Per-link scatter + regression line.** Pros: maximises the data
  shown. Cons: noisy, and an in-UI regression line invites
  over-interpretation. Rejected — per-pair scatter + CSV export gives
  reviewers both the headline shape and the raw data.
- **Skip the predictor; just compute observed-only stats.** Pros:
  least controversial. Cons: defeats the point — the paper's
  contribution is the Wickens-MRT framing of a flight-deck dual-task
  domain. Rejected; the user explicitly chose canonical predictor.

## Follow-ups (Sprint 007+)

- **Scenario engine rethink.** Separate scoping doc at
  [docs/scoping/scenario-engine-rethink.md](../scoping/scenario-engine-rethink.md);
  Sprint 007 likely converts it into ADR 0011 + tickets after a
  scoping conversation.
- **Predictor sensitivity studies.** Swap the matrix for alternate
  published variants (Wickens 2002 had slightly different values);
  generate the same chart side-by-side; report sensitivity.
- **Per-link drilldown view.** Click a modality-pair point in the
  scatter to see the underlying links + per-link observed ratios.
- **Researcher-broadcast revival.** Still a no-op stub from Sprint 0.
- **Per-window detail panel.** Click a continuous window inside the
  /results detail to see its raw tracking samples (carried from
  Sprint 005's deferred list).

## Related

- [ADR 0008 — Continuous-pattern execution emission](0008-continuous-pattern-execution-emission.md) — the windows the predictor consumes
- [ADR 0009 — Wickens-MRT attribution + metrics polish](0009-wickens-mrt-attribution.md) — the join surface this sprint's predictor reads
- [src/app/spec/types.ts](../../src/app/spec/types.ts) — `WickensDimension`, `ChannelLoad`, and the catalog's atom-level demand encoding (Sprint 001)
- [docs/scoping/scenario-engine-rethink.md](../scoping/scenario-engine-rethink.md) — separate exploratory doc for the work the user flagged for "begin considering"
- Wickens, C. D. (2008). *Multiple resources and mental workload.* Human Factors 50(3), 449–455.
- Wickens, C. D. (2002). *Multiple resources and performance prediction.* Theoretical Issues in Ergonomics Science 3(2), 159–177.
