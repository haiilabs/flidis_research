# ADR 0012 - Participant URL session identity

**Status:** Accepted - 2026-05-21.

## Context

FLIDIS supports a researcher window and a separate participant window.
The researcher selects a scenario and enters a participant ID in
`SessionBar`; the participant window can be launched from that context
or opened directly through `/participant/pfd/:modality`.

Sprint 009 found a split contract:

- Participant routes documented and preserved `?pid=...`.
- `useParticipantAutoStart` ignored `pid`, so Start could remain
  disabled even when a participant ID was present in the URL.
- `PFDHost` launched participant windows with `scenario` only, so the
  researcher-entered participant ID did not carry into the participant
  tab.

This mattered because `SessionConfig.participantId` is the canonical
session attribution source and Start is disabled until it is present.

## Decision

The participant URL contract is:

```text
/participant/pfd/:modality?scenario=<scenario-id>&pid=<participant-id>&session=<session-id>
```

- `scenario` preselects the scenario.
- `pid` hydrates `SessionConfig.participantId`.
- `session` may hydrate an existing session ref when present.
- The URL never auto-starts a scenario; the participant still clicks
  Start explicitly.
- Researcher-launched participant windows include `pid` when the
  current participant ID is non-blank.
- Blank or whitespace-only participant IDs are omitted from URLs.

## Consequences

- The researcher and participant windows agree on participant identity.
- URL-launched participant windows can satisfy Start gating without
  manual participant ID re-entry.
- `SessionConfig.participantId` remains the single source of truth for
  persistence attribution.
- Direct participant URLs remain hand-authorable for testing and lab
  setup.

## Alternatives Considered

### Keep participant ID local to each window

Rejected. It forces duplicate entry and makes the launch button less
useful in two-screen lab setups.

### Auto-start when URL params are complete

Rejected. ADR 0011 chose explicit Start as part of the run-to-completion
lifecycle. URL params configure the session; they do not begin data
collection.

### Encode participant identity in path segments

Rejected for now. Query params are sufficient, backward-compatible with
the existing `scenario` and `session` params, and easier to generate from
researcher tooling.
