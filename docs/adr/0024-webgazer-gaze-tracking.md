# ADR 0024 — Webcam gaze tracking via WebGazer

**Status:** Accepted (first increment landed; in-session capture wiring follow-up).
**Date:** 2026-05-24.
**Amended by:** [ADR 0025](0025-tobii-eye-tracker-lab-gaze.md) — the Tobii Eye Tracker 5 is added as a **lab-grade** gaze source (two-path model); WebGazer is retained as the portable, no-hardware path. The "no research-grade tracker" stance below is revised, not the WebGazer decision itself.
**Supersedes / relates:** scoping doc [docs/scoping/webgazer-gaze-tracking.md](../scoping/webgazer-gaze-tracking.md); the participant docs (PIS, consent item 7, methods §3.3) that already describe gaze.

## Context

The participant-information sheet, consent form, and methods chapter describe
webcam-based gaze tracking, but the instrument did not implement it. This ADR
records the architecture chosen to close that gap with a lightweight,
privacy-preserving, browser-only approach that fits FLIDIS's "runs on one
laptop, no specialised hardware" stance.

## Decision

1. **Client-side WebGazer, no server vision.** Use WebGazer.js (ridge
   regression + a face-mesh tracker) running entirely in the browser. The
   **webcam video never leaves the device**; only the derived gaze coordinates
   `(x, y)` are surfaced and persisted. WebGazer's cross-session data store is
   disabled (`saveDataAcrossSessions = false`).

2. **One isolated adapter.** WebGazer is browser-only (getUserMedia + canvas)
   and ships no types. It is imported **only** by
   [`webgazerAdapter.ts`](../../src/app/utils/gaze/webgazerAdapter.ts), via a
   **dynamic `import()`** behind a `getUserMedia` capability check — so it stays
   off the SSR/test import graph and out of the bundle until a participant opts
   in. A minimal ambient type declaration lives in `src/types/webgazer.d.ts`.

3. **Gaze on the session clock, via a swappable sink.** The adapter exposes
   `setGazeSink(sink)`; the running WebGazer instance routes each raw `(x, y)`
   to the current sink and the **consumer stamps the session-relative clock**.
   PFDHost points the sink at the active session — so one calibrated instance
   captures across trials and gaze `t` aligns with `TrackingSample.t` /
   `task_intervals.t` without re-alignment.

4. **Separate `gaze_samples` store, not folded into tracking.** Gaze persists to
   a dedicated table/store `gaze_samples (session_id, t, sample_json)` —
   schema migration v2 (SQLite) and IndexedDB store v3 — mirroring the
   `tracking_samples` buffered-write/batch-flush pipeline across `serverDbClient`
   and the IndexedDB fallback. Rationale: gaze is a different rate (~30 Hz vs the
   60 Hz control loop), optional (opt-in), and privacy-segregated; round-trip
   number fidelity is preserved (JSON, no decimation).

5. **Pure logic split out + tested.** Calibration geometry/quality
   (`calibration.ts`) and analysis primitives (`gazeAnalysis.ts` — AOI dwell,
   on-screen fraction, centroid) are DOM-free and unit-tested independently of
   the camera.

6. **Consent-gated, opt-out-safe.** Gaze is opt-in; the session runs identically
   if declined or unsupported. A 9-point calibration with a quality gate
   (rating bands: excellent ≤5%, good ≤8%, usable ≤12% of the screen diagonal;
   ≤12% is the pass gate, adequate for region/AOI-level gaze) precedes measurement.

## Consequences

- **Positive:** no hardware/server dependency; privacy is structural (video
  stays local); gaze data is analysis-ready and joins to callouts; WebGazer is
  contained behind one swappable adapter.
- **Negative / accepted:** consumer-webcam gaze is coarse and lighting/head-pose
  sensitive — a documented quality gate and an `onScreenFraction` data-quality
  measure mitigate but don't eliminate this. WebGazer's per-frame inference must
  be kept off the control-loop critical path (throttled).
- **In-session capture (done):** PFDHost routes live gaze to the active session
  via `setGazeSink`, stamped on the session clock; inert unless WebGazer is
  running (calibrated), so gaze stays opt-in.
- **AOIs are measured live, not pinned (done):** the session view is a centred,
  letter-boxed, responsive box, so AOI rectangles can't be static constants.
  PFDHost measures them (`getBoundingClientRect` → viewport fractions) and stores
  them in `SessionSummary.gazeAois` (no migration — the summary is opaque JSON in
  both adapters); `/results` scales them per session and bins per-callout dwell.
  The geometry travels with the data, removing the "freeze the layout" blocker.

## Alternatives considered

- **Research-grade tracker (Tobii/Pupil):** rejected — defeats the web-deliverable,
  no-special-hardware premise. *(Revised by [ADR 0025](0025-tobii-eye-tracker-lab-gaze.md): a Tobii Eye Tracker 5 is admitted as a lab-only path behind the same adapter seam, while WebGazer keeps the web-deliverable path.)*
- **Fold gaze into `tracking_samples`:** rejected — different rate, optionality,
  and privacy segregation argue for a separate store.
- **Eager static `import 'webgazer'`:** rejected — pulls a browser-only,
  untyped, heavy module into every bundle/test.
