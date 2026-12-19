# How-to: webcam gaze tracking (WebGazer) — running it & the data pipeline

Companion to [ADR 0024](../../adr/0024-webgazer-gaze-tracking.md) and
[tobii-how-to.md](tobii-how-to.md). Covers running the
gaze check, calibrating with a consumer webcam (e.g. a 720p Logitech), and the
gaze data + analysis pipeline.

> **Two-path gaze (ADR 0025).** Gaze is source-agnostic behind a single
> `GazeAdapter` seam ([src/app/utils/gaze/gazeAdapter.ts](../../../src/app/utils/gaze/gazeAdapter.ts)).
> WebGazer (this how-to) is the **portable, no-hardware** fallback path (not
> validated in a live human study); the **Tobii Eye Tracker 5** is the
> **validated lab-grade** path (see [tobii-how-to.md](tobii-how-to.md)).
> Consumers import gaze functions from the `gazeAdapter` facade, not from
> `webgazerAdapter` directly.

**Privacy first:** the webcam video stays in the browser. WebGazer derives a
gaze point `(x, y)` locally; only those coordinates are stored. No video or
frames are persisted or transmitted, and WebGazer's cross-session store is off.

---

## 1. Setup (works with a 720p webcam)

- **Camera:** any webcam works; 720p (1280×720) is plenty — gaze accuracy is
  limited by lighting and head-pose, not resolution.
- **Lighting:** even, front-facing light. Avoid a bright window *behind* you
  (back-light blows out the face). Glasses are fine; reduce screen glare on them.
- **Distance/pose:** ~50–70 cm from the screen, face roughly centred, and **keep
  your head reasonably still** during a block — WebGazer maps eye+face features
  to screen position, so large head moves degrade it.
- **Browser:** a Chromium-based desktop browser; grant the camera permission.
- The full screen is the coordinate frame — run maximised/fullscreen so gaze px
  match the layout the analysis assumes.
- **One window owns gaze.** WebGazer runs in a single browser window; calibrate in
  the window that hosts the trial (see §3). In a two-screen setup that's the
  **participant window**, not the operator's.

## 2. Run the gaze check

1. Start the app (`npm run dev`) and open **`/gaze-check`**.
2. Click **Enable webcam gaze** → allow the camera prompt.
3. **Calibrate:** look at each of the 9 dots and click it 5× (the click teaches
   the regressor that "looking here = this pixel"). Work through all 9.
4. **Validate:** hold your gaze on the centre dot for ~2 s. The page reports a
   **calibration quality**: a rating + mean error in px and as a % of the screen
   diagonal. Bands (consumer webcam): **excellent ≤5%, good ≤8%, usable ≤12%
   (the pass gate), poor above**. ≤12% is adequate for region/AOI-level gaze;
   **Recalibrate** if it's poor or after any big posture change. First attempts
   are often poor — even front lighting and a still head matter most.
5. **Live check:** the green dot follows your gaze — sanity-check it tracks.

Troubleshooting: no green dot / wild jumps → improve lighting, re-centre, hold
still, recalibrate. "Not supported" → the browser lacks `getUserMedia`.

## 3. In-session capture (wired)

Persistence (`gaze_samples`) and routing are in place. **Key constraint:**
WebGazer is a **per-window singleton** (the adapter's state lives in one browsing
context), and a browser window can't share a running WebGazer instance or the
camera stream with another window. So **WebGazer must run in the same window as
the session**, calibrated to *that* window's screen.

### Single-screen (operator = participant, or solo testing)

1. Calibrate on **`/gaze-check`** — gaze keeps running when you leave the page.
2. In the **same window**, navigate to the modality (`/pfd/<id>`) and run the
   trial. Do **not** click "Launch participant window" — a popped-out window is a
   separate context and won't see this window's WebGazer.
3. Click **"Stop gaze (release camera)"** when finished.

### Two-screen (operator window + participant window)

The camera points at the participant, who looks at the **participant window** on
their screen — so WebGazer must run *there*, not in the operator window.

1. From the operator window, **Launch participant window** and place it on the
   participant's screen (maximise/fullscreen).
2. In the **participant window**, click the **"Enable eye tracking"** toggle
   (top-right) → consent/permission → calibrate the 9 points → validate. This
   runs WebGazer in the participant window, mapped to the participant's screen.
   Click **"Return to trial"**.
3. Run the trial in the participant window as normal — **PFDHost routes the live
   gaze to the active session automatically**, stamped on the session-relative
   clock so it aligns with `tracking_samples` / `task_intervals`.

> Don't also calibrate in the operator window — one webcam can't feed two
> WebGazer instances. Calibrate only where the participant looks.

Mechanically, the adapter exposes a swappable sink and PFDHost points it at the
current session (a mount effect, cleared on unmount):

```ts
import { setGazeSink } from '../utils/gaze/gazeAdapter';
setGazeSink(({ x, y }) => {
  const sid = sessionIdRef.current;          // null outside a running session
  if (sid) DB.logGaze(sid, { x, y, t: getTimeElapsed() });
});
```

The calibrator (`components/gaze/GazeCalibrator`, shared by `/gaze-check` and the
participant overlay) **borrows the sink while open and restores the session sink
on close**, so calibrating mid-session doesn't kill capture. Capture is fully
opt-in: if no one calibrated (WebGazer not running in that window), the listener
never fires and nothing is logged — sessions run identically without gaze.

## 4. Gaze data + analysis pipeline

**Storage.** Each sample is `{ t, x, y, confidence? }` (`GazeSample` in
`db.indexeddb.ts`; the optional `valid?` / `headPose?` fields are populated only
by the Tobii path and ride in the same opaque sample JSON — no migration): `t` =
session-relative seconds (same clock as
`tracking_samples.t` and `task_intervals.t`); `x`/`y` = screen-pixel point of
regard. Persisted to the `gaze_samples` store at native rate, round-trip
faithful (JSON; no decimation).

**Retrieval.** `await DB.getGazeSamples(sessionId)` → `GazeSample[]` (ordered by
`t`), in both the SQLite and IndexedDB adapters.

**Results view.** The session drilldown (`/results/:sessionId`) shows a dedicated
**Gaze** section: a screen-frame heatmap of where the participant looked (binned,
normalised by the captured viewport `vw`/`vh`), a mean-gaze marker, the captured
**AOI boxes** overlaid (PFD vs control panel), and a **per-callout AOI dwell
table** (whole-session row + one row per callout). It's its own section — gaze is
2-D spatial, not a time-series for the metrics cluster.

**Analysis primitives** (`src/app/utils/gaze/gazeAnalysis.ts`, pure + tested):

- `gazeInWindow(samples, { start, end })` — slice to a time window.
- `aoiDwellFraction(samples, window, { x, y, w, h })` — fraction of in-window
  gaze inside an area of interest (the headline measure). Define the AOI rect in
  the same screen-px frame the gaze was recorded in.
- `onScreenFraction(samples, window, { width, height })` — **data-quality**
  gate: share of gaze on-screen (low ⇒ tracking lost the eyes; consider
  excluding that window).
- `scaleAoiToFrame(fracAoi, frame)` — scale a viewport-fraction AOI into the
  gaze px frame; `aoiDwellForWindow(samples, window, rects, frame)` — the
  per-callout row (dwell per AOI + on-screen + sample count) the table renders.
- `meanGazePosition(samples, window)` — centroid.

**Joining to callouts.** The `/results` page derives the callout windows from
`task_intervals` (the same builder the metrics timeline uses) and, for each,
computes `aoiDwellForWindow` against the session's AOIs — e.g. did the
participant's gaze stay on the PFD during a voice entry vs leave it for the
control panel? That per-callout × AOI dwell, crossed with the modality, is the
gaze contribution to the dual-task story (it operationalises the gaze-flexibility
probe the attitude-tracking `decoupled` condition was designed for — methods
§3.3). Dwell fractions are within-window shares; the remainder `1 − Σ dwell` is
gaze in the letter-box margins between the AOIs.

**Defining AOIs (now captured live).** The session view is a centred,
letter-boxed, responsive box, so AOIs can't be pinned as static constants. Instead
`PFDHost` **measures the on-screen rectangles at runtime** (the PFD viewport and
the control panel) via `getBoundingClientRect`, stores them as **viewport
fractions** in `SessionSummary.gazeAois`, and `/results` scales them into each
session's gaze frame. This removes the old "freeze the layout first" blocker:
the geometry travels with the data, reproducible at whatever resolution the run
used. Finer sub-AOIs (attitude indicator, individual IAS/ALT/HDG tapes) are a
later refinement — they'd need refs into the PFD instrument internals.

**Caveats for the writeup.** Consumer-webcam gaze is coarse and head-pose
sensitive — report the calibration quality and per-window `onScreenFraction`
with the gaze results, and treat dwell as a relative within-subject measure
rather than an absolute fixation count.
