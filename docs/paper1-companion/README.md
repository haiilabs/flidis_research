# Reproducing the FLIDIS instrument checks

Paper 1 • Flight Deck Interaction Simulator • Summary-only companion

Use this package to test a calculation, inspect a recording made in your lab or compare a new study with the original summaries. It contains no individual records. The examples create artificial inputs in memory.

## Run the two examples

Use Python 3.10 or later with SQLite. Run these commands from this directory. No third-party Python packages are required.

```powershell
python -B benchmark.py
python -B linkage.py
```

Both commands print `PASS` on success. The first tests control calculations and the second tests event boundaries. A failure raises an error and returns a nonzero exit code. These examples work without FLIDIS or any hardware.

## Test a local recording

1. Follow the [apparatus guide](APPARATUS.md) with a compatible FLIDIS study build. This package does not include that build or the Tobii bridge.
2. Stop the recorder. Use an offline, checkpointed SQLite copy. Do not remove pending SQLite journal files. Let the database owner close and checkpoint the database first.
3. Replace the example path and keys below. Run the first command once per completed session. Run the second once per complete eight-session run.

```powershell
python -B benchmark.py --database "D:/lab/closed-copy.sqlite" --session "SESSION_ID"
python -B linkage.py --database "D:/lab/closed-copy.sqlite" --run "RUN_ID"
```

Use `sessions.id` for the session and `params_json.runId` for the run. Keep those keys local. The scripts open the file read-only. Never run them against a live recording.

4. Complete the manual checks in the [benchmark appendix](BENCHMARKS.md). Record warnings and exceptions in the [lab report](REPORT.md).
5. Use the [aggregate reference](REFERENCE.md) to compare results. The published summaries alone cannot reconstruct individual trajectories or paired uncertainty.

## Record structure

| Source | Link and interpretation |
|---|---|
| `sessions` | `id` joins the sample, event and assessment tables through `session_id`. The parameter record gives the run, participant, task, load and interface. The summary holds the outcome and stored measures. |
| `tracking_samples` | Each JSON sample gives elapsed time `t`, duration `dt` in seconds, pitch and roll errors in degrees, normalized stick inputs and disturbance rates in degrees per second. |
| `task_intervals` and `data_entries` | Pair issue and terminal events by session and callout. Count attempts separately. For entry records without callout keys, inspect time, field and outcome. Flag ambiguous links. |
| `gaze_samples` | Sample time uses elapsed session seconds. Use the recorded viewport and layout for areas of interest. Missing samples do not indicate where a person looked. |
| `assessments` | Link raw NASA-TLX and the Multiple Resources Questionnaire (MRQ) once per session. Count usability once per interface across the run. Never copy free text into a shared report. |

A linked session can span several tables. One key links the streams. The application clock places samples within each request. A successful join alone cannot establish physical synchronization.
