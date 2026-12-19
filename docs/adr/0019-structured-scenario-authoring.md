# ADR 0019 - Structured scenario authoring

Status: Accepted  
Date: 2026-05-22

> **Forward note (revised 2026-06-15):** the locked measurement-template
> *parameters* referenced below were revised by PI decision: sessions are now
> **180 s** with callouts at **30 / 80 / 130 s** and **45 s** response windows
> separated by a **5 s rest gap** (windows close at 75 / 125 / 175 s). This
> superseded the contiguous 50 s windows of the 2026-06-10 revision, which had
> itself superseded the original 240 s / 30, 100, 170 / 60 s values. The
> decision content of this ADR — structured authoring, template-first,
> compiled events — is unchanged; the template values live in
> `src/app/scenarios/defaults.ts`.

## Context

Sprint 010 removed local scenario seeds so the scenario builder is now the source of truth for runnable scenarios. The previous builder still exposed the system in implementation order: identify a scenario, edit raw event JSON, then manage callouts. That made it too easy for authored events, task duration, disturbance timing, and callout metadata to drift away from the locked secondary-task design.

The secondary-task design fixes measurement sessions at 240 seconds with three callouts at 30, 100, and 170 seconds, each with a 60 second response window (superseded values — see the forward note above). It also constrains callout targets to IAS, ALT, and HDG, with NASA-TLX after measurement sessions.

## Decision

Author scenarios through structured study fields first, and treat flat scenario events as compiled output.

- New scenarios start from the FLIDIS measurement template: experiment session, a regulator task at the template duration (240 s at decision time; superseded — see forward note), participant ID required, fixed callout slots, voice callout prompts, and NASA-TLX attached.
- The builder presents tabs in study-authoring order: setup, primary task, callouts, assessments, timeline.
- The raw events editor is removed from the visible authoring flow. The timeline tab previews the compiled event stream derived from structured fields.
- Changing duration or regulator disturbance settings synchronizes the persisted disturbance metadata before validation and save.
- Callout target choices in the builder are limited to IAS, ALT, and HDG. VS remains a visible setpoint but is not an authored callout target for the locked measurement design.

## Consequences

- Empty databases remain valid; researchers create runnable scenarios through the builder rather than relying on bundled local scenario seeds.
- Saved scenarios are more reproducible because events are generated from structured fields instead of hand-maintained JSON.
- The builder now matches the thesis measurement design well enough to create individual scenarios, while the counterbalanced multi-session block generator remains a follow-up.
- Advanced hand-authored event experiments no longer have a first-class UI. They can still be imported as scenario JSON, but save compiles events from the supported structured fields.

## Alternatives Considered

### Keep raw event editing as an advanced tab

Rejected for the main builder. It preserved flexibility, but it kept the highest-risk path visible and continued to make event drift a normal workflow.

### Auto-generate target values from size buckets

Rejected in the secondary-task design. Researchers enter exact target values so the scenario is inspectable and reproducible; size bins are computed at analysis time.

### Build the full participant block generator in the same ticket

Deferred. The counterbalancing helpers are in place, but emitting six modality-specific scenarios per participant needs its own persistence and review flow.
