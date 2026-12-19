# Appendix A. Instrument benchmarks

The thesis used the spectral eligibility rules below. The numerical tolerances, timing tolerances and bench exercises are proposed replication checks. They describe this protocol. They do not certify a device or set cutoffs for human performance.

## Synthetic tests

| Test | Input and expected result | If the test fails |
|---|---|---|
| Time weighting | Two frames last 1 and 3 s. Error pairs are (3,4) and (0,0)°. Stick pairs are (0,0) and (0.6,0.8). Expected RMSE 2.5° and stick RMS √0.75. Absolute error below 10⁻¹². | Inspect units, both axes and frame durations. |
| Window boundary | A sample at onset belongs to the request. A sample at the end does not. The linkage example has two responses and one expiry. Moving the only gaze sample to the end must trigger an error. | Inspect clock units, inequalities and the event key. |
| Frequency | For a 150 s single sinusoid sampled at 60 Hz from t = 9 s, only 0.317 Hz must pass the 1% rule. Rate error and jitter below 10⁻⁸. | Inspect the grid, sampling interval and complex sum. |
| Rejection | Reject empty RMS input, 63 steady frames, zero disturbance power and an RMSE summary shifted by 0.01°. | Review the affected calculation before processing recordings. |

## Local recordings

| Check | Criterion and method | Action on failure |
|---|---|---|
| Stored summaries | `benchmark.py` uses running samples. For each pair of components, compute √[Σ dt × (x² + y²) / Σ dt]. Use displayed errors for RMSE and normalized inputs for stick RMS. Require finite values, nonnegative durations and positive total time. Compare each result with its stored summary. Proposed maximum absolute difference 10⁻⁸ in the corresponding units. | Inspect units, pause handling, missing frames and rounding. Keep full precision until comparison. |
| Frequency analysis | Use running frames from t ≥ 9 s. Require at least 64 frames. Use the reciprocal of the median positive timestamp gap as the rate. Require a positive rate and interquartile range divided by median ≤ 0.5. | Flag the spectral estimate. Review gaps, pauses and clock resolution. |
| Disturbance | At every grid frequency sum the complex contributions of each rate sample using its sample index and estimated rate. Sum squared magnitudes across axes. Require positive peak power and at least one bin ≥1% of peak. Inspect the source separately for recorded control tracking loss. Any such loss fails spectral eligibility. | Review the preset and control log. Retain the reason. A gaze warning concerns a different stream. |
| Run and schedule | `linkage.py` reports abandoned attempts separately. Require one participant, eight completed sessions, both baselines and six distinct interface/load cells. Expect 180 s per session, three scheduled prompts per dual task and zero per baseline. Proposed tolerance ±0.10 s on duration and issue times. | Inspect actual timestamps and scheduling. Log discrepancies even if an estimate remains usable. |
| Terminal events | Require one issue and one matching terminal event per request. Compare prompts with the target table. Require a matching committed value or an explicit expiry. Proposed expiry tolerance ±0.10 s around 45 s. Flag responses later than 45.10 s. | Investigate duplicates and late events. Count each timeout as an outcome. Do not infer success from an attempt flag. |
| Stream links | Require control and gaze records per session and at least one sample from each stream per request. Use elapsed time from issue up to, excluding, the earlier of terminal event and issue + 45 s. Require one TLX and one MRQ per session and three usability forms per run. | Report missing streams. This minimum tests linkage only. Review gaze gaps and form content separately. |

## Manual checks

1. Test both stick axes with the disturbance off in a bench harness, or subtract the known disturbance rate. Expect the configured gains and signs. Compare repeated disturbances at the same input times, seed and build. Investigate differences before using the rig.
2. Test all nine gaze targets. Record per-point counts, residuals in pixels and viewport diagonal. The reviewed code accepts a mean residual up to 12% of the diagonal. It skips empty points. Require all nine points for this bench check. Report gaps, warnings and the fraction of on-screen samples. A pass does not establish accuracy for small display regions.
3. Inspect one correct response and one failed interaction per interface. Trace request, attempt, feedback, confirmation or expiry. Inspect an intentional retry and a cancellation. Preserve missing stages as unavailable. Review every ambiguous entry link.
4. Inspect questionnaire ranges, missing items and form-to-interface mappings. Require six raw TLX scores from 0 to 100, seven MRQ scores from 0 to 4 and one usability form per interface. Record any missing rankings.
5. For claims about physical latency or clock alignment, use an independent timing reference and define tolerances before testing. The application timestamps do not provide that reference.

Report the affected denominators for each failure. Do not discard an entire participant automatically because one measure fails. Document any change to the original cohort rule.
