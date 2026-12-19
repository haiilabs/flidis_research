# ADR 0017 - Participant/session-first results navigation

Status: Accepted  
Date: 2026-05-21

## Context

Sprint 009 added richer results surfaces: aggregate quick wins, `/results/:sessionId`, execution details, and tracking charts. The aggregate `/results` page still led with per-pattern summaries, which made the first view pattern-centric rather than study-centric.

That ordering is awkward for research review. Pattern executions are meaningful only after the researcher knows which participant and which session(s) they are looking at. The same participant may complete multiple sessions, and per-pattern execution rates should be interpreted across that participant's session history before drilling into individual executions.

## Decision

Keep `/results` as the aggregate index, but make its first visible structure participant/session context:

- add a participant selector that scopes results across all sessions for one participant;
- keep the session selector as a narrower drilldown scope within the current participant context;
- render a participant/session overview before aggregate cards and per-pattern tables;
- keep the existing per-pattern summary table, attribution panels, exports, and `/results/:sessionId` links as downstream drilldowns.

No persistence migration is required. Sessions already carry `params.participantId`, and pattern log rows already carry `sessionId`. The page derives participant groups in memory from the existing session rows and joins execution counts by session from the existing pattern log rows.

## Consequences

- Researchers start from "who and which runs" before interpreting per-pattern behavior.
- Per-pattern summaries can now be scoped across all sessions for one participant.
- Session drilldowns remain deep-linkable and continue to use the read model from ADR 0016.
- Existing exports still operate on the currently filtered execution set.
- Unassigned sessions remain visible under an explicit "Unassigned" participant bucket.

## Alternatives Considered

### Add a first-class participants table

Rejected for Sprint 009. The existing session rows already contain the participant id needed for review, and adding a table would require schema/version work before the participant model has stabilised.

### Move all per-pattern summaries into `/results/:sessionId`

Rejected. Researchers still need cross-session participant context, and the aggregate page remains the right place to compare patterns across scoped sets of sessions.

### Keep the session selector as the only top-level context

Rejected. It supports single-run review, but it does not answer the question "how did this participant perform across their sessions?"
