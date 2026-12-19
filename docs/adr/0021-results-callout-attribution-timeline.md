# ADR 0021 - Results callout attribution timeline

Status: Accepted  
Date: 2026-05-22

## Context

Sprint 010 reworked `/results/:sessionId` from a row-oriented execution log into a review surface for interpreting primary-control performance in the context of secondary-task callouts. The previous timeline model treated each transactional execution as the visible secondary object. That was useful for debugging the interpreter, but it made the research view too implementation-shaped:

- callout firing time, participant entry start, and response/expiry time were split across task interval rows and pattern log rows;
- one execution block could look like the whole secondary task even when it was only the participant's response window;
- the chart preview showed a selected execution span but not the other callouts that framed the trial;
- Wickens attribution was available elsewhere as aggregate prediction, not as a selectable per-callout review lens;
- runtime callouts stayed visible until a later scenario-clear event even after the participant had supplied the requested value.

The user-facing review goal is different from the interpreter-debug goal. Researchers need to see the primary regulator trace and the secondary callouts on a shared trial clock, then inspect each callout's metric window without extending or distorting the task duration.

## Decision

Make the session drilldown timeline a callout-attribution read model.

- The primary lane spans the recorded primary-control window across the bounded task duration.
- The secondary lane is derived first from `task_intervals.callout_issued`, then matched to transactional pattern executions where available.
- Each secondary block spans participant entry start to response, expiry, abort, or fallback terminal time. The fired-time event is rendered as a ticker inside that block rather than as the whole object.
- The timeline axis is capped to `session.summary.durationS` when available; out-of-window samples do not extend the apparent task duration.
- The preview chart shows all callout windows as contextual overlays, with the selected callout highlighted.
- Metric charts remain interactive and adaptive, but draw a larger bounded sample set: 60% of session samples with a 500-point minimum.
- Wickens attribution is a selectable preview mode beside RMSE, ECS, pitch error, and roll error.
- Runtime PFD callouts are cleared by the response event after `logCalloutResponse` records the interval. Later scenario-clear events no longer have to be the only way a completed prompt disappears.

## Consequences

- The drilldown now reads like a trial review surface rather than a pattern-log table.
- Researchers can interpret secondary-task interference in the participant/session context: primary trace first, callout windows second, metric detail on selection.
- The chart and timeline use the same bounded task duration, reducing accidental inflation from late samples or cleanup rows.
- The system keeps backward compatibility with older sessions: when callout interval rows are missing, secondary executions still render as fallback callout windows.
- Callout completion now has a runtime lifecycle hook, which keeps the participant view cleaner and better aligned with the persisted response event.
- Wickens attribution is available in the same interaction model as measured metrics, but remains a predicted-conflict view until the persisted attribution schema becomes richer.

## Alternatives Considered

### Keep execution rows as the timeline source

Rejected. Execution rows are still useful audit artifacts, but they do not encode the full callout lifecycle. A researcher sees a secondary task as a prompt window, not as an interpreter transaction.

### Render callout fired events as point markers only

Rejected. The fired time matters, but the metric question is about the interval in which the participant responds while flying the primary task. A rectangle spanning entry to response gives the preview chart a meaningful window.

### Extend the timeline to every persisted sample

Rejected. Samples after the task duration are useful for debugging, but showing them in the main timeline conflates the designed trial with teardown or late persistence behaviour.

### Make Wickens attribution its own separate panel

Rejected for Sprint 010. Keeping Wickens as a preview mode lets researchers compare predicted interference and observed metrics without changing pages or adding another fixed chart to the already-dense drilldown.
