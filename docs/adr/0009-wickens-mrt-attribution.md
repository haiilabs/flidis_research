# ADR 0009 — Wickens-MRT attribution + continuous-row metrics polish

**Status:** Accepted — 2026-05-19.
**Refined by:** [ADR 0027](0027-derived-channel-load.md) — channel-load is now derived from structure (kills circularity in the operationalisation test); the per-atom over-time trajectory supersedes the per-pattern delta for the where/when locus analysis.

## Context

After [ADR 0008](0008-continuous-pattern-execution-emission.md) shipped
in Sprint 004, `pattern_log_entries` carries both transactional
executions (the keypad / slider / speech-PTT log groups Sprint 003
established) and 2-row execution windows for the three continuous
primary tasks (`physical.joystick.regulator`,
`physical.joystick.attitude-tracking`,
`physical.joystick.precision-acquisition`). Both halves live in one
store, share a clock, and reach the `/results` view through the same
`DB.queryLogEntries` call.

That convergence was the whole point. v2.2's research target is
**dual-task interference** — how does a primary continuous-control task
affect a secondary discrete-data-entry task and vice versa? The data
to answer that has been accumulating in `pattern_log_entries` since
Sprint 004 closed, but nothing on the analysis side reads it yet.

Two named follow-ups from ADR 0008 are the natural Sprint 005
deliverables:

> **Wickens-MRT attribution.** Join primary windows × secondary
> executions by `sessionId` + time-window overlap. The `/results`
> view gains a "concurrent secondaries during this primary" detail
> panel.

> **Per-pattern columns in `/results`.** Continuous patterns might
> benefit from showing "mean RMSE" / "mean ECS" instead of
> "commit-latency p50/p90." Add a payload-aware per-pattern detail
> view.

Sprint 004's retro called the second one out as a rough edge: the
existing per-pattern table reads "commit-latency p50/p90" for every
row, including continuous ones where the same column is actually
"window duration." Researchers won't be confused for long, but a
column heading that lies is a documentation debt that compounds.

This ADR scopes both into one sprint because they share a substrate —
the per-execution header layer in `utils/metrics.ts` — and because
the column model can't be cleaned up without thinking about how
attribution detail panels will hang off it.

## Decision

**Add a pure attribution layer next to `summariseByPattern`; refresh
the per-pattern table to use kind-aware columns; surface attribution
in the detail panel.** Everything reads from `pattern_log_entries`;
no new store, no `db.version` bump, no changes to the emit side.

### Decision 1 — `joinPrimaryWithSecondaries` algorithm

The join is sessionId × time-window overlap. One pure function in
`utils/metrics.ts`:

```ts
interface AttributionLink {
  primaryExecutionId:   string;
  primaryPatternId:     string;
  secondaryExecutionId: string;
  secondaryPatternId:   string;
  /** Overlap interval in the session-relative clock both sides share. */
  overlapStartedAt:     number;
  overlapEndedAt:       number;
  overlapMs:            number;
}

export function joinPrimaryWithSecondaries(
  headers: ExecutionHeader[],
): AttributionLink[];
```

For each pair (primary continuous header `P`, secondary transactional
header `S`) where both share `sessionId` and their `[startedAt,
endedAt]` intervals overlap by at least 1 ms, emit one
`AttributionLink`. O(P × S) scan is fine — researcher sessions cap at
hundreds of primaries and thousands of secondaries, comfortably
sub-millisecond on the results view.

Three correctness notes baked into the algorithm:

- **Open-ended primaries** (`endedAt === null`, e.g. page-unload
  orphans) are excluded from the join. Their "true" end is unknown;
  fabricating one biases attribution.
- **Open-ended secondaries** (transactional executions still
  cursor-walking when the page reloaded — possible after
  ADR 0006's "best-effort flush" failure mode) are excluded for the
  same reason.
- The primary/secondary classification is by patternId membership in
  the continuous-task set (`PRIMARY_TASK_PATTERN_ID` values from
  ADR 0008). No introspection on payload shape. New continuous
  patterns added later will need this set extended; not a hot path.

### Decision 2 — Per-pattern table: kind-aware columns

The current table column model is transactional-shaped:

| Pattern | Starts | Commits | Dismisses | Aborts | Commit rate | p50 | p90 | p99 |

Sprint 005 ships these neutral columns:

| Pattern | Kind | Starts | Commits | Dismisses | Aborts | Completion rate | Duration p50 | Duration p90 | Duration p99 |

- **Kind badge.** A small chip showing `continuous` or `transactional`,
  derived from patternId. Helps researchers parse the table at a glance.
- **"Commit rate" → "Completion rate."** Same value (`commits / starts`),
  more honest label — for continuous patterns, "commit" means "window
  closed with metric frames," not "user pressed OK."
- **"p50/p90/p99" → "Duration p50/p90/p99."** Same value (`commitLatencies`
  is renamed `commitDurationsMs` in the summary), neutral label for both.
- **No new columns at the top level.** Continuous-specific aggregates
  (mean RMSE, mean ECS, final-phase distribution) live in the
  payload-aware detail panel — the table stays scannable.

`PatternSummary` gains a `kind: 'continuous' | 'transactional'` field
+ a rename. Backwards-compat shims are not added — `commitLatencies`
becomes `commitDurationsMs` cleanly. The summary type is internal to
`utils/metrics.ts`; no external consumers exist yet.

### Decision 3 — Payload-aware detail panel for continuous patterns

When the user clicks a `continuous`-kind row, the detail panel branches:

- **Window-duration histogram** (same shape as the existing
  commit-latency histogram; just relabelled).
- **Mean RMSE / mean ECS / mean control-effort** read from the
  `execution_commit.payload` field added in ADR 0008. Box-plot-style
  min/median/max readouts; no SVG for these yet — three text rows
  with the numbers. Histograms can come in a follow-up if researchers
  need shape data.
- **Final-phase distribution** (precision-acquisition only): how often
  each window ended in `baseline` / `pre-acquisition` /
  `active-acquisition` / `sustained-hold`. Critical for the
  precision-acquisition design's "did the participant actually
  acquire the target" question.
- **Concurrent secondaries panel** (new): for each window, list the
  transactional executions that overlapped, with their patternId +
  overlap duration. Sorted by overlap descending so the most-relevant
  pairing shows first.

When the user clicks a `transactional`-kind row, the detail panel
keeps the existing histogram + abort-reason layout AND adds:

- **Concurrent primary panel**: same join surface, viewed from the
  secondary side. For each commit, which primary window was running.
  Useful for "did secondaries during regulator look different from
  secondaries during attitude-tracking?" without leaving the page.

### Decision 4 — What we DON'T do this sprint

- **Wickens channel-load tagging is out of scope.** The full MRT
  model annotates each modality with its visual / auditory /
  cognitive / response demands on spatial vs verbal codes, then
  predicts interference from channel collisions. v2.2 has the *data*
  for this (every modality has a known interaction style) but the
  *model* needs paper-author input on weights. ADR is named
  "Wickens-MRT" because that's the framework the analysis serves, not
  because Sprint 005 ships the predictor. The detail panel surfaces
  raw overlap data; the model layer is a paper-collaboration follow-up.
- **CSV / JSON export of attribution data.** Useful for external
  analysis tooling but not blocking the view-side question. Queue.
- **Live updates.** The page still re-reads on session-picker change
  and refresh button. No live IDB subscription. Sprint 005 stays
  read-after-refresh.
- **Cohort-level cross-session aggregation.** Per-session is the unit
  for this sprint. Multi-session aggregation (across participants,
  across conditions) is a larger UI surface than fits and was
  deferred from Sprint 003 already.

## Consequences

**Pure layer first, view layer second.** Ticket 01 lands the
attribution + payload-aware summary helpers as a self-contained PR;
the existing 20 tests in `metrics.test.ts` get ~6 new ones covering
overlap edge cases (back-to-back windows, fully-contained vs
partially-overlapping, zero-overlap shared-session, cross-session
isolation). Ticket 02 lands the view changes on top — table column
refactor + branched detail panel. Two reviewable units, same
sequencing that worked in Sprint 004.

**No `db.version` bump.** Continues the streak from ADR 0008 — the
analysis layer reads from the same store; the emit layer is unchanged.

**Detail panels grow.** The continuous detail panel adds 3–4 small
sub-sections (window-duration histogram, per-window metric stats,
phase distribution if applicable, concurrent secondaries). The
transactional detail panel adds 1 (concurrent primary). Some scroll
inside the panel; acceptable for the research-time use case.

**Column-renaming ripples through tests.** `metrics.test.ts` and
`MetricsPage.test.tsx` reference `commitLatencies` + the existing
column labels. Both update in lockstep with the source change in
Ticket 01 / 02 — small, mechanical.

**Sprint 005 closes the v2.2 data layer story.** Sprint 001 defined
modalities; Sprints 002–003 made them transact and persist; Sprint 004
unified continuous + transactional in one store; Sprint 005 makes
them answerable across the dual-task axis the paper asks about. The
ICMI'26 deliverable surface from here is paper-writing + cohort runs,
not platform work.

## Alternatives considered

- **Two separate per-pattern tables (transactional / continuous).**
  Pros: each table can have its own column model without compromise;
  no "kind" column needed. Cons: scanning across patterns gets harder
  (you have to compare numbers across two tables); the dual-task
  question is intrinsically cross-table, so the UI fights the data
  shape. Rejected — single table with kind-aware columns is the
  right shape for the questions researchers ask.
- **Channel-load predictor in Sprint 005.** Pros: the data is here.
  Cons: the model weights aren't pinned (paper authors haven't
  validated; v2.2's Wickens implementation would need to defend its
  numbers); the predictor would need its own test surface that's
  effectively meaningless without those weights. Rejected — defer
  until paper collaboration nails the weighting and we have something
  to test against.
- **Persist attribution as a derived table.** Pros: faster read at
  page load. Cons: another store to migrate, another emit-site to
  bug-proof, attribution becomes stale if a session's terminal write
  arrives late. Rejected — the join is fast (single-digit ms on
  realistic data), and "always derive from log entries" is the same
  rule that made the metrics layer simple in Sprint 003.
- **Histograms for every continuous metric.** Pros: visual at a
  glance. Cons: 4 SVG sub-panels per continuous detail view is a lot
  of pixels for data that's mostly three numbers (min/median/max).
  Rejected — text readouts now; promote to histograms when there's
  enough data per pattern for the shape to be readable.

## Follow-ups (Sprint 006+)

- **Wickens channel-load predictor.** After paper authors pin the
  weights for visual/auditory/cognitive vs spatial/verbal channels
  per modality, add a predictor + a "predicted vs observed
  interference" comparison view.
- **CSV / JSON export of attribution links** for external R/Python
  analysis. One-button download next to the refresh control.
- **Cross-session cohort aggregation.** Per-participant + per-condition
  grouping, between-group comparisons. Bigger UI surface than fits
  here.
- **Live updates.** Subscribe to IDB writes (or poll on a timer) so
  the results view tracks a running session without manual refresh.
- **Per-window detail panel.** Click a single window inside the
  continuous detail panel to see its tracking samples (RMSE timeseries,
  stick input, disturbance). Powerful but big — defer until the join
  surface is exercised.

## Related

- [ADR 0006 — IndexedDB persistence](0006-indexeddb-persistence.md) — the schema the join reads from
- [ADR 0008 — Continuous-pattern execution emission](0008-continuous-pattern-execution-emission.md) — the windows the primary side of the join consumes
- [docs/persistence.md](../platform/reference/persistence.md) §5 — worked queries; §2.6.3 — continuous-window row shape
- [Sprint 004 retro](../retros/0005-continuous-pattern-emission.md) — the column-semantics rough edge this ADR resolves
