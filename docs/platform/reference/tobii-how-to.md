# Tobii Eye Tracker — operational how-to

The lab-grade gaze source (ADR 0025). FLIDIS speaks a frozen WebSocket contract
(`src/app/utils/gaze/tobiiProtocol.ts`); a small Python bridge in the
`madebycharles/enhanced-tobii-eyetracker` fork serves that contract by driving
the prebuilt `eyeTrack.exe`.

## Prerequisites (Windows lab machine)

1. **Tobii Experience** installed and the Eye Tracker 5 **calibrated** (run its
   calibration before a session — poor calibration yields constant coordinates).
2. The fork cloned at `C:\Projects\enhanced-tobii-eyetracker`.
3. The MinGW runtime DLLs present in the fork's `bin/` next to `eyeTrack.exe`:
   `libstdc++-6.dll`, `libgcc_s_seh-1.dll`, `libwinpthread-1.dll` (copy from
   `C:\Program Files\Git\mingw64\bin\` if missing — the prebuilt exe needs them).
4. Python 3.10+ with `websockets` (`pip install websockets`).

## Run

```
python C:\Projects\enhanced-tobii-eyetracker\python\flidis_ws_bridge.py
```

It prints `serving ws://127.0.0.1:8765 (device tobii-...)`. Leave it running.
Then in FLIDIS, enable eye tracking (the gaze pill) — Tobii is the primary
source, so it connects automatically, runs the 9-point validation, and streams
gaze into the PFD. Ctrl-C stops the bridge (and the eye tracker subprocess).

## Troubleshooting

- **"Tobii Eye Tracker is unreachable" dialog in FLIDIS** — the bridge isn't
  running, or port 8765 is blocked/in use. Start the bridge; retry. (You can
  also choose "Use webcam instead" to fall back to WebGazer.)
- **Bridge: "Tobii device not found"** — the tracker isn't detected; check the
  USB connection and that the Tobii services are running.
- **Bridge exits immediately / no banner** — the MinGW runtime DLLs are missing
  from `bin/` (see prerequisite 3).
- **Gaze is offset** — FLIDIS must run **fullscreen** (the adapter warns
  otherwise); the normalized→pixel mapping assumes a fullscreen viewport.

## Scope

This v1 bridge streams valid gaze (x/y normalized, device timestamp) over the
contract. Head pose, explicit invalid-sample flags, and a native C++ WebSocket
server are deferred to a later iteration (4c-v2) gated on a real need.
