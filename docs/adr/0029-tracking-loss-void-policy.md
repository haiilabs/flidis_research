# ADR 0029 — Tracking-loss void policy and per-session loss accounting

**Status:** Accepted
**Date:** 2026-06-10
**Relates:** [ADR 0015](0015-persistence-failure-and-orphan-recovery.md) (researcher-visible fail-closed gate), [ADR 0022](0022-local-sqlite-persistence.md) (SQLite persistence), [design spec](../superpowers/specs/2026-06-10-data-integrity-pre-pilot-design.md).

## Context

A 2026-06-09 deep-dive into the tracking persistence path found a silent data-loss mode in the browser-side buffer. The buffer for tracking samples had a 50,000-row cap — the same cap shared by gaze and pattern-log buffers. When the cap was reached (API unavailable or slow to flush), the buffer silently evicted the oldest rows via a shift operation to make room for new ones. The only signal was a counter incremented in a dev-console `console.warn`; it was never persisted, never surfaced in the researcher UI, and invisible to the databook exclusion rules in §8.

For a human-subjects instrument, this is unacceptable: a participant could complete an apparently normal run whose tracking record had a structural hole, with no flag in the exported data or in the session summary. The researcher would only discover the problem when computing spectral metrics that returned `insufficient_frames` or `null` — silently corrupting the cohort rather than failing loudly during collection.

The 50k cap corresponds to about 13–14 minutes of tracking at 60 Hz. Sustained API unavailability is not realistic jitter; it is a genuine failure. But intermittent brief drops at the start of a session (a few hundred frames, fraction under 1 %) may not compromise time-domain metrics and do not justify aborting the participant's run.

## Decision

PI decision recorded 2026-06-10. Three changes applied together:

### 1. Raise the tracking buffer cap to 200,000 rows

The tracking cap is raised from 50,000 to 200,000. At 60 Hz this is approximately 55 minutes of total API unreachability — a genuine infrastructure failure, not jitter. Gaze and pattern-log buffers remain at 50,000 (their volumes do not create the same risk). When the 200k cap overflows, the existing shift-eviction path runs and the dropped-frame count is incremented. The cap is named `TRACKING_BUFFER_CAP = 200_000` in `src/app/utils/serverDbClient.ts`.

### 2. Per-session loss accounting persisted into summary_json

The persistence client maintains per-session counters: `attemptedFrames` (every tracking sample offered to the buffer) and `droppedFrames` (every eviction). At session finalise, when `droppedFrames > 0`, the client injects a `trackingLoss` block into `summary_json`:

```json
{
  "attemptedFrames": <number>,
  "droppedFrames":   <number>,
  "fraction":        <number>,
  "firstDropAt":     <number | undefined>,
  "lastDropAt":      <number | undefined>
}
```

This block is absent (not null) when there is no loss, so a missing field is unambiguously clean. The `firstDropAt` / `lastDropAt` values are session-clock `t` in seconds, useful for post-hoc window inspection.

### 3. Thresholded verdict: minor flag or void

The verdict is computed by `evaluateTrackingLoss()` in `src/app/utils/trackingLossPolicy.ts` from the raw counts, not from the caller-supplied `fraction` field — an inconsistent adapter cannot skew the verdict.

| Condition | Verdict | Outcome |
|---|---|---|
| No dropped frames | `ok` | No flag. |
| Dropped frames > 0 and (fraction < 0.01 OR attempted < 600) | `minor` | `tracking_loss_minor` quality flag (§8 databook). Spectral metrics excluded; time-domain metrics usable. |
| Fraction ≥ 0.01 after ≥ 600 attempted frames | `void` | One-shot mid-run abort. Session finalised with `outcome: "voided_data_loss"`, `abandonReason: "data_loss"`. |

The 600-frame minimum (≈ 10 s at 60 Hz) prevents voiding on a trivially small denominator. Below that threshold the fraction is not meaningful and the worst outcome is `minor`.

The `minor` flag follows the ADR 0015 researcher-visible-gate pattern in the sense that the state is persisted and queryable rather than silently resolved. Unlike ADR 0015 orphan recovery (which runs at startup on prior sessions), the `minor` verdict is written at the moment of finalise for the current session.

The `void` verdict follows the ADR 0015 researcher-visible-gate pattern directly: a red alarm banner is displayed in the PFD host during the session, the run is aborted once, and the session is finalised as `voided_data_loss`. The participant cell must be re-run. Voided sessions are excluded from the `/results` default completed-only filter (which already filters to `outcome = "completed"`).

## Consequences

- **Cohort CSV gains two columns.** `droppedFrames` and `droppedFraction` appear after `abandonReason` in the `toCohortCsv()` output. Empty strings for clean sessions; populated for minor and voided sessions. See databook §6.1.
- **Databook §8 gains two quality flags.** `tracking_loss_minor` and `voided_data_loss` are now defined exclusion rules. See databook §8.
- **sessions.participant_id is now a VIRTUAL generated column.** Schema migration v3 (2026-06-10) adds `participant_id` as `json_extract(params_json, '$.participantId')` with a covering index `idx_sessions_participant_id`. This is not directly related to tracking loss; it ships as its own standalone migration (v3) on the same pre-pilot hardening branch because it reduces inline JSON extraction in every participant-grouped query.
- **Participant-time vs data-purity trade-off.** The alarm interrupts a participant mid-trial by design. A void abort wastes one participant cell but protects the cohort from an invisible hole. The PI accepted this trade-off on 2026-06-10.
- **55-minute overflow approximation.** The 200k cap means the instrument can sustain roughly 55 minutes of total API unreachability before any eviction occurs. Real measurement sessions are 3 minutes (180 s); even a full participant visit's cumulative tracking (~24 min across eight sessions) sits well inside the envelope. In practice, brief network blips (< 1 % of frames) result in a `minor` flag, not a void.
- **The unmount race is guarded.** `useSessionLifecycle.ts` guards the voided outcome against the React unmount race: a void verdict set during the run is not overwritten by a later cleanup path.

## Alternatives considered

### Always fail-closed on any loss

Reject the session as voided on any `droppedFrames > 0`, including a single evicted frame. Rejected because intermittent brief drops at the start of a session (API startup jitter, a single buffer hiccup) do not compromise time-domain metrics. Aborting a participant run for a fraction below 0.1 % wastes participant time and researcher resources on a problem that does not affect the publishable results.

### Spill-to-IndexedDB durable queue with replay

Buffer evicted frames to IndexedDB as a durable overflow queue, then replay them to the API when the connection recovers. Rejected because FLIDIS is a localhost instrument where the API and the browser run on the same machine; the failure mode that would cause sustained overflow is a genuine process crash, not a transient connectivity drop. Adding a durable replay queue introduces complexity and a new failure mode (partial replay, ordering guarantees) before pilots. The simpler approach — raise the cap and persist the loss account — handles the realistic failure envelope.

### Flag-only without void

Record `tracking_loss_minor` for all loss severities, never abort. Rejected because a session with ≥ 1 % loss is not usable for spectral metrics (CCF, CCF_corrective, DRR all require a contiguous window), and time-domain RMSE computed over a sample with structural holes produces artefacts that may not be detectable post-hoc. Discovering an unusable cell at export time, after the participant has left the lab, is worse than catching it during collection and re-running.
