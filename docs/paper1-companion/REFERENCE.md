# Aggregate reference for independent labs

The thesis reports 19 completed participants. It excluded one with no gaze data. The retained cohort contains 18 participants. These results describe the retained records. They do not set performance targets for a new sample.

## Capture and computation

| Quantity | Reference |
|---|---:|
| Completed sessions | 36 tracking only + 108 dual task = 144 |
| Additional abandoned attempts in these runs | 2 |
| Issued requests with control and gaze samples | 324 / 324 |
| Terminal events | 307 matching responses + 17 expiries |
| Session questionnaires | 144 raw NASA-TLX + 144 MRQ |
| Usability forms | 54 |
| Gaze capture reports | 123 OK, 20 warnings, 1 unavailable |
| Sessions meeting the archived spectral rules | 144 / 144 |
| Estimated control rate, median and range | 58.82 Hz, 52.63–58.82 Hz |
| Largest interval jitter ratio | 0.471 |
| Largest observed absolute deviation from nominal issue time | 0.070 s |
| Largest observed absolute deviation from scheduled duration | 0.049 s |

A fresh calculation from running samples found maximum differences from stored summaries of 6.47 × 10⁻¹³° for tracking RMSE and 1.91 × 10⁻¹⁴ for stick RMS. The original thesis reported 6.43 × 10⁻¹³° and 1.91 × 10⁻¹⁴. Both calculations agree within the proposed numerical tolerance. A recheck matched the archived sample counts for all 324 control and gaze windows. The largest difference from archived window RMSE was below 2 × 10⁻¹⁵°.

The gaze warnings occurred in three baseline and 17 dual-task sessions. One baseline lacked a capture report. No retained request had an empty gaze window. These checks establish record coverage and numerical consistency. They cannot establish physical latency, uninterrupted gaze capture or absolute sensor accuracy.

## Study comparison

The reference values below are whole-session tracking errors in degrees. Each cell gives the mean (sample standard deviation) across 18 people with one observation per person. Use all running frames. Keep the baseline separate from the interface sessions.

| Condition | Low load | High load |
|---|---:|---:|
| Tracking only | 3.785 (1.575) | 6.811 (2.629) |
| Touch | 4.057 (1.548) | 7.464 (3.039) |
| Joystick | 5.197 (2.191) | 9.936 (4.629) |
| Voice | 4.368 (2.470) | 6.832 (2.593) |

After removal of the first nine seconds, the tracking-only means were 3.85° and 6.93°. The corresponding whole-session raw TLX means were 39.68 and 49.81. For TLX, average the six ratings without weights, then average across people.

Compare the direction, magnitude and uncertainty of differences. Report the number of independent people and any departures from the apparatus or protocol. A study can pass every instrument check and find different human performance effects.

Source basis includes the FLIDIS MSc thesis, sections 4 and 5 and appendices B, D and E, and a separate read-only audit of the retained records. Individual records are outside this package.
