# ADR 0020 - Manual control and measurement modality set

Status: Accepted  
Date: 2026-05-22

> **Forward note (2026-06-09):** ECS as referenced below has since been
> deprecated in favour of the McRuer-aligned control metrics (CCF /
> CCF_corrective / DRR; [ADR 0023](0023-mcruer-aligned-control-metrics.md)).
> Read "RMSE and ECS" as "RMSE and the control-strategy metrics". The decision
> content (strictly manual plant, pinned 2×3 load-by-modality measurement set)
> is unchanged and current.

## Context

Sprint 010 tightened FLIDIS from a demo-capable multimodal platform into a measurement instrument for the thesis study. Three implementation details were still pulling in the wrong direction:

- The primary-control plant clamped pitch and roll to fixed attitude bounds and allowed an `auto` resolver mode that proportionally drove the stick toward the target.
- The participant scenario block generator emitted every registered transactional platform modality by default: touch keypad, push-to-talk voice, hands-free voice, gesture tape, single slider, and physical joystick keypad.
- The block generator treated modality as the only focal study factor, but the secondary-task design now defines a fully crossed 2 x 3 design: primary-task load (`low`, `high`) by modality.

These behaviours were useful during earlier development, but they blur the dependent measures. Autopilot-style correction and attitude clamping make RMSE/ECS partly a property of the simulator assist, not participant effort. Emitting every platform modality conflicts with the locked secondary-task design, where the thesis measurement block compares three experimentally separated modalities: `touch.keypad`, `physical.joystick.keypad`, and `voice.handsfree`. Omitting load also loses the Wickens (2008) capacity-bound prediction that modality interference should amplify as primary-task demand rises.

## Decision

Use a strictly manual primary-control plant for measurement sessions, and make the scenario block generator encode the locked 2 x 3 load-by-modality experimental set.

- The plant integrates pitch and roll directly from participant stick input plus disturbance rates. It does not clamp attitude to pitch/roll bounds.
- The primary-control hook no longer supports an auto resolver path. Tracking samples always report manual control.
- Participant-facing tracking HUD controls remain hidden in participant windows, but the primary task continues to run and log normally.
- `FLIDIS_MEASUREMENT_MODALITIES` is pinned to `touch.keypad`, `physical.joystick.keypad`, and `voice.handsfree`.
- `FLIDIS_MEASUREMENT_LOADS` is pinned to `low` and `high`, mapped onto the regulator disturbance preset.
- Participant blocks generate two baseline sessions and six measurement sessions. Generic practice scenarios remain manually authorable, but are not participant-tied counterbalanced block members.
- Measurement-session order is Williams-balanced over the six `(load, modality)` cells.
- Other registered modalities remain available as platform features and can still be used explicitly, but they are not emitted by the thesis measurement block by default.

## Consequences

- RMSE and ECS now reflect participant correction effort against the disturbance and secondary-task load, without hidden recovery assistance.
- Participants must actively correct attitude excursions; if they fly pitch or roll away from target, the plant only returns when they command the opposite input.
- Scenario blocks now produce six measurement sessions per participant, matching the 2 x 3 focal design and planned counterbalancing matrix.
- Baselines are primary-only practice scenarios, one per load. Any additional practice is handled as a simple generic scenario outside the participant-owned study block.
- Existing developer or exploratory scenarios that depended on auto resolver semantics need to be treated as obsolete. The runtime surface can still accept older scenario data, but measurement execution is manual.
- Platform modality tests remain valid for PTT, sliders, and gesture tape; they are simply outside the default thesis block.

## Alternatives Considered

### Keep clamping as physical safety bounds

Rejected for the study plant. Bounds are useful in a full flight simulator, but here they hide how far a participant lets the tracking task drift and compress the very error distribution we need to measure.

### Keep auto resolver for researcher preview mode

Rejected for now. Preview convenience does not justify keeping an assist branch inside the measurement hook, especially when samples previously had to distinguish `isAuto` from participant-driven data. If preview automation is needed later, it should live in a separate non-measurement harness.

### Emit all registered modalities and filter at analysis time

Rejected. The builder and generator should encode the study design directly so researchers do not accidentally run extra modality sessions or contaminate the counterbalancing matrix.

### Keep one measurement session per modality and model load post hoc

Rejected after the secondary-task design update. Load is a focal independent variable, not a nuisance term; it needs explicit low/high sessions and balanced session order.
