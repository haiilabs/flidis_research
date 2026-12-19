# ADR 0025 — Tobii Eye Tracker 5 as the lab-grade gaze source (two-path gaze + GazeAdapter seam)

**Status:** Accepted (seam landed; Tobii adapter, bridge, and availability-based selection landed — see §Implementation status).
**Date:** 2026-05-31.
**Amends:** [ADR 0024](0024-webgazer-gaze-tracking.md) (does not supersede it — WebGazer is retained; see §Decision 1).
**Relates:** scope brief [docs/scoping/gaze-integration.md](../scoping/gaze-integration.md); design spec [2026-05-31-gaze-adapter-seam-design.md](../superpowers/specs/2026-05-31-gaze-adapter-seam-design.md); plan [2026-05-31-gaze-adapter-seam.md](../superpowers/plans/2026-05-31-gaze-adapter-seam.md); methods §3.3/§6 ([methods.md](../thesis/methods.md)).

## Context

ADR 0024 implemented webcam gaze (WebGazer): browser-only, no hardware, privacy-local, ~4–5° accuracy. It explicitly **rejected** research-grade trackers (Tobii/Pupil) as defeating the "runs on one laptop, no specialised hardware" premise. That accuracy is adequate only for region/AOI-level analysis and is the single largest caveat on the gaze results (methods §6 limitation ii).

A Tobii Eye Tracker 5 has since been acquired for the lab. At a measured 0.74° mean error (Housholder et al., 2022) it is roughly an order of magnitude more accurate than the webcam path, which materially improves the gaze evidence for the thesis. The question this ADR settles: does Tobii *replace* WebGazer, and how is it integrated without coupling the platform to lab hardware?

## Decision

### 1. Two-path gaze model — Tobii is the lab source; WebGazer is retained

Gaze has two sources, selected by availability, not one replacing the other:

- **Tobii** — the **lab / thesis-grade** source. Used for pilots and the study; its accuracy closes the methods §6 webcam-accuracy limitation for finer PFD sub-region analysis.
- **WebGazer** — **retained** as the portable, no-hardware path that keeps FLIDIS web-deliverable for the open-source platform story and for development without the rig.

This **amends** ADR 0024 rather than reversing it: research-grade tracking is admitted as a *lab* path while the *web* path stays. FLIDIS is primarily the MSc-thesis instrument and secondarily an extensible open-source platform; the two-path model serves both. ADR 0024 carries a forward-link to this record.

### 2. One source-agnostic `GazeAdapter` seam (landed, sub-project #3)

Both sources implement a single `GazeAdapter` interface ([src/app/utils/gaze/gazeAdapter.ts](../../src/app/utils/gaze/gazeAdapter.ts)) behind a facade that preserves the historical function names. Consumers (`PFDHost`, `GazeCalibrator`) are **source-unaware**. The session clock stays with the consumer (ADR 0024 §3) — adapters never own it. Selection is by availability (see #4 — implemented via `gazeSource.ts`, not the `pickGazeAdapter()` stub originally sketched here). WebGazer behaviour is unchanged.

### 3. Calibration differs by source: train vs. validate

WebGazer *trains* a regressor from the 9 click-points (`GazeAdapter.train?`). Tobii *self-calibrates* on-device (Tobii Experience), so for Tobii the 9-point routine is a **validation/residual check only**, not training. `GazeAdapter.validate()` returns a `GazeResidual` (reusing `calibration.ts`'s `CalibrationQuality` + per-point captures), feeding the existing ≤12%-diagonal quality gate for both sources.

### 4. Tobii integration is an isolated localhost bridge (landed — see §Implementation status)

The Windows-only Tobii path is kept off the cross-platform FLIDIS server. The [madebycharles/enhanced-tobii-eyetracker](https://github.com/madebycharles/enhanced-tobii-eyetracker) fork (C++ Stream Engine + Python) exposes gaze over a **localhost WebSocket**, emitting `{t_device_us, x, y (normalized 0–1), head_pose, valid}` plus a device→session **clock-sync handshake**. A `TobiiWebSocketAdapter` maps normalized→px (live `vw`/`vh`), applies the clock offset into session time, and feeds the existing `GazeSink`. A raw file log on the bridge is retained for re-analysis.

### 5. Persistence is unchanged — no migration

`valid`/`headPose` ride inside the opaque `gaze_samples.sample_json` (annotated, not dropped on `valid:false`). A `validFraction()` data-quality measure joins the existing `onScreenFraction()`. No SQLite/IndexedDB schema change.

### 6. Privacy

As with WebGazer, raw camera/IR data stays on the lab machine; only derived gaze (and optional head pose) crosses the localhost WebSocket and persists. This must be reflected in the PIS/consent and the CURES ethics text *if and when* Tobii is used with participants.

## Consequences

- **Positive:** ~10× accuracy gain for the study; the platform stays web-deliverable; one seam, two sources, no consumer churn to add a third; the existing gaze persistence + AOI + analysis + results pipeline is reused untouched.
- **Negative / accepted:** the Tobii path is **lab-only** (Windows + hardware + a running bridge); a second clock domain (device→session) requires a sync handshake; a second calibration model (validate-only) to support; cross-platform CI cannot exercise the bridge (the seam is unit-tested via a `FakeGazeAdapter`).
- **Research framing:** until pilots validate the Tobii path end-to-end, gaze remains *available, not yet validated*; methods/CURES/PIS gaze text should not assert Tobii as the committed instrument ahead of that (see the doc-update list in §Follow-ups).

## Implementation status

- **#3 GazeAdapter seam — landed** (merged to `main`, 2026-05-31): interface, facade, WebGazer refactored behind it, `FakeGazeAdapter`, widened `RawGaze`/`GazeSample`, `validFraction`, `computeResidual`.
- **#2 WS message contract — landed** (2026-06-04): frozen in [docs/superpowers/specs/2026-06-04-tobii-ws-contract-design.md](../superpowers/specs/2026-06-04-tobii-ws-contract-design.md) and mirrored in code as [src/app/utils/gaze/tobiiProtocol.ts](../../src/app/utils/gaze/tobiiProtocol.ts).
- **#4a — landed:** `TobiiWebSocketAdapter` (`src/app/utils/gaze/tobiiAdapter.ts`), `tobiiBridgeClient` (`tobiiBridgeClient.ts`), `computeClockOffset` (`computeClockOffset.ts`), and `fakeWebSocket` (`fakeWebSocket.ts`) are all in `src/app/utils/gaze/`, test-covered, and merged to `main`.
- **#4b — landed:** availability/source-selection is now handled by `src/app/utils/gaze/gazeSource.ts` (`selectTobii` / `selectWebcam` / `useGazeSourceStatus`), with Tobii-primary behaviour and a Retry/Use-webcam/Cancel dialog in `GazeCalibrator`. **Note:** the `pickGazeAdapter()` stub described in §Decision 2 above was bypassed and has since been removed from the codebase (verified 2026-06-09); `gazeSource.ts` is the selection site.
- **#4c — built:** the localhost bridge is a Python WS server in the `madebycharles/enhanced-tobii-eyetracker` fork (`python/flidis_ws_bridge.py` + `flidis_bridge_protocol.py`). It drives the prebuilt `eyeTrack.exe` and serves the frozen WS contract. No MinGW toolchain is required in v1 (the native C++ path is deferred to 4c-v2). Operational how-to: [docs/platform/reference/tobii-how-to.md](../platform/reference/tobii-how-to.md).
- **#4d session-capture checklist — shipped.**
- **#6 per-session validation residual persistence + exclusion threshold — pending.**

## Follow-ups (docs)

- Update [methods.md](../thesis/methods.md) §3.3 (apparatus) and §6 (limitation ii) and the CURES/PIS/consent gaze text **when Tobii becomes the committed study instrument** (gated on pilots).
- Tobii operational how-to shipped at [docs/platform/reference/tobii-how-to.md](../platform/reference/tobii-how-to.md); refresh [webgazer-how-to.md](../platform/reference/webgazer-how-to.md) to add the two-path framing and `gazeAdapter` facade context.

## Alternatives considered

- **Tobii fully replaces WebGazer.** Rejected — loses the no-hardware/web-deliverable capability and the open-source portability story.
- **Replace WebGazer's role with a MediaPipe fallback** (as an earlier, non-FLIDIS-specific draft proposed). Rejected — discards a working, validated path for no benefit to this study.
- **Tobii Game Integration API instead of Stream Engine.** Rejected — wrong abstraction, restrictive licence, game-tuned filtering.
- **Drive Tobii through the FLIDIS server.** Rejected — would couple the cross-platform server to Windows-only native code; the localhost bridge keeps them isolated.
