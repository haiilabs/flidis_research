# Apparatus and study configuration

Use this protocol to compare a local implementation with the thesis configuration. Record the exact revision under test. The development version can differ from the collection build. Run a bench rehearsal with dummy identifiers before collecting any new study data.

## 1. Start the software

Use a clean Windows checkout with the supplied lockfile, Node.js 22.13 or later and an empty local data directory. In the application root run each command in order.

```powershell
npm ci
npm run typecheck
npm test
npm run dev
```

Resolve failed tests before a rehearsal. Record the test counts and any skipped tests. Open `http://127.0.0.1:5173`. The local API listens on port 8787. It stores records in `data/flidis.sqlite`. Keep that directory outside the release. Record the browser version, viewport, scale, display refresh rate and device drivers. Use a browser with gamepad and speech recognition support. Review the speech service’s data handling before using the microphone.

## 2. Assemble and test the rig

| Component | Study setup and bench action |
|---|---|
| Display | EVICIV 15.6-inch capacitive touchscreen, 1920 × 1080. Base about 30 cm from the desk edge, center about 24 cm above the desk. Nominal viewing distance 50–70 cm. The original study did not fix posture. Use full screen without vibration. |
| Stick | Thrustmaster T.A320 Pilot. Test zero, both directions on each axis, trigger and hat. Forward stick pitches up. Record panel side and input sensitivity. |
| Eye tracker | Mount the Tobii Eye Tracker 5 below the display. Calibrate in Tobii Experience. Use the bridge below. The study recorded about 33 accepted samples per second. |
| Speech | Select a wireless lavalier microphone. Allow microphone access. Test wake, recognition, cancellation, correction and confirmation. Record the browser language and recognizer. |

Use the matching `madebycharles/enhanced-tobii-eyetracker` bridge if available. The Windows bridge needs Python 3.10+, `bin/eyeTrack.exe` and the MinGW libraries `libstdc++-6.dll`, `libgcc_s_seh-1.dll` and `libwinpthread-1.dll`. Record the bridge revision. Confirm access and redistribution terms separately. From its root run the following in a second terminal.

```powershell
python -m pip install websockets
python python/flidis_ws_bridge.py
```

Keep `ws://127.0.0.1:8765` running. Enable Tobii in FLIDIS. Complete the nine points in full screen. A webcam substitution changes the measurement chain. Record deviations separately.

## 3. Set the scenarios

Open `/scenarios`. Choose the regulator task and a duration of 180 s. Hold pitch and roll at zero. Each axis integrates stick rate plus an unseen disturbance. Use 15°/s for pitch and 20°/s for roll at unit input. Use the seeded generator in the study code. There is no fitted pilot model.

Set seed 2026, separate sequential phase draws for the axes and a four-second raised-cosine onset. The frequency grid in hertz is 0.017, 0.037, 0.061, 0.091, 0.137, 0.211, 0.317, 0.463, 0.719 and 1.103. Low uses the first seven at a target RMS of 2°/s per axis. High uses all ten at 4°/s. Each component amplitude equals the target RMS divided by √(component count / 2).

Use `bench_base_low` and `bench_base_high` for tracking only. For dual tasks, use the values below. Issue indicated airspeed (IAS), altitude (ALT) and heading (HDG) in order. Allow 45 s for each. Keep tracking active after each response.

| Load | Interface and set | IAS at 30 s (kt) | ALT at 80 s (ft) | HDG at 130 s (°) |
|---|---|---:|---:|---:|
| Low | Touch A | 180 | 12000 | 270 |
| Low | Joystick C | 250 | 17000 | 330 |
| Low | Voice B | 220 | 15000 | 300 |
| High | Touch A | 184 | 12470 | 274 |
| High | Joystick C | 253 | 16850 | 317 |
| High | Voice B | 217 | 15330 | 293 |

## 4. Exercise the workflow

1. Practice each interface. For touch, select the field, tap digits and use ENT or CLR. For joystick, use the trigger to focus, the hat to choose and the trigger to commit. For voice, say “AIRCRAFT”, then “SET HDG 293”, then “Confirm” or “Cancel” for the high heading example.
2. Open `/experiment`. Run both baselines first. Run one block per interface with one session at each load. Record the actual order. Keep tracking while entering the requested values accurately.
3. Collect raw NASA-TLX and MRQ after every session, including baselines. Collect usability and preference rankings after all eight sessions.
4. Inspect `/results`. In a separate dummy run, force a wrong entry, a retry, a cancellation and an expiry. Preserve abandoned attempts separately.
5. Close the application and server. Run the [offline checks](README.md). Use the [report](REPORT.md) to identify differences before interpreting any outcome.
