# ADR 0016 - Results session drilldown read model

Status: Accepted  
Date: 2026-05-21

## Context

Sprint 009 moved `/results` from a flat aggregate dashboard toward a researcher-facing review surface. The existing persistence model already stores the rows needed for session review: session summaries, pattern log entries, data entries, task intervals, assessments, and tracking samples. S009-017 added typed DB query helpers for those stores, and S009-018 added aggregate quick wins and timeline CSV export.

The next missing capability is a per-session review path. Researchers need to inspect what happened inside one run before richer charts or modal-level replay controls are added. The route also needs to remain safe for incomplete, orphaned, or missing sessions because Sprint 009 now explicitly recovers unfinalised sessions at startup.

## Decision

Add a deep-linkable `/results/:sessionId` route and keep `/results` as the aggregate index.

The drilldown page reads directly from the existing IndexedDB stores through the typed `DB` helper surface. It does not introduce a denormalized `session_results` store or a schema migration. The page derives execution groups on read from pattern log rows using the same grouping utilities as the aggregate results page, and combines that with artifact counts from data entries, task intervals, and assessment rows.

For Sprint 009, the page presents:

- session-level outcome, duration, execution count, and persisted artifact counts;
- a per-pattern breakdown of starts, commits, aborts, and median duration;
- a chronological execution timeline with terminal status, duration, abort reason, and payload keys;
- an explicit missing-session state when neither a session row nor log rows exist.

Execution modals, RMSE/ECS charts, and richer replay affordances remain separate follow-up tickets.

## Consequences

- No migration is required; existing recorded sessions remain readable.
- The same read helpers serve aggregate exports and drilldown views, keeping data access bounded and testable.
- `/results/:sessionId` can be linked from `/results`, bookmarked, and used directly in research review workflows.
- Incomplete, orphaned, and missing sessions are handled by the combination of session row presence and log-row presence.
- The page can evolve incrementally into charts and modal details without changing the persistence contract.

## Alternatives Considered

### Add a denormalized `session_results` store

Rejected for now. It would make the initial page simpler to render, but would add write-time coupling and migration work before the read model has stabilised.

### Put all drilldown content inside `/results`

Rejected. The aggregate page is already responsible for cohort-level summaries and exports. Folding per-session detail into the same surface would make filtering and navigation harder to reason about.

### Precompute execution timelines at write time

Rejected. Pattern log entries are already the canonical persisted event stream for executions. Deriving timeline groups on read preserves that contract and avoids duplicating event interpretation at write time.
