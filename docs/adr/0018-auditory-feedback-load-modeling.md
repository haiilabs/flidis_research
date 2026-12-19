# ADR 0018 - Auditory feedback load modeling

Status: Accepted  
Date: 2026-05-21

## Context

The pattern catalog separates input load from feedback load using Wickens MRT dimensions. Several transactional controls were modeled as visual-feedback only even though the runtime deliberately emits non-speech audio cues for participant-recognisable state changes: keypad taps, touch commits, slider/tape engagement, push-to-talk arming, and joystick keypad hat/button navigation.

Voice hands-free already modeled auditory feedback because wake-word activation and speech confirmation use verbal-auditory feedback. The inconsistency was in the sonified non-voice controls: the participant experienced visual and auditory feedback, while the catalog only attributed visual feedback load.

## Decision

Treat deliberate participant-facing sonification as feedback load.

Patterns that use intentional non-speech audio cues now include `PERCEPTION_SPATIAL_AUDITORY` alongside their existing visual-focal feedback load:

- `touch.keypad`
- `touch.slider.multi`
- `touch.slider.single`
- `touch.gesture.tape`
- `voice.ptt` touch scaffolding
- `physical.joystick.keypad`

`voice.handsfree` remains verbal-auditory plus ambient visual feedback. The singular `feedback.channel` atom field continues to describe the dominant feedback channel for now; multi-channel attribution is represented by `channel_load.feedback`, which already supports multiple Wickens dimensions.

Continuous joystick patterns were not changed in this decision because Sprint 009 has not identified a deliberate auditory feedback path for those controls.

## Consequences

- Channel-load summaries now match the participant-facing feedback channels for sonified transactional controls.
- Visual-vs-voice distinguishability is preserved: hands-free voice still avoids visual-focal feedback load.
- Wickens predictor/export output will include auditory feedback for the affected transactional patterns.
- The current atom metadata remains slightly under-expressive because `feedback.channel` is singular. If future analysis needs exact per-atom multi-channel metadata, evolve the schema rather than overloading the dominant-channel field.

## Alternatives Considered

### Keep audio out as UI chrome

Rejected. These cues are presented to participants as state/commit/navigation feedback, so excluding them undercounts auditory load.

### Change every affected atom's `feedback.channel` to `auditory`

Rejected. The controls still provide visual feedback, and the existing field is singular. Using it to pick one channel would hide the other. `channel_load.feedback` is the correct current place for multi-channel attribution.

### Add multi-channel atom feedback metadata immediately

Deferred. It is a reasonable future schema improvement, but Sprint 009 only needs the derived load model to reflect actual participant feedback without a broader migration.
