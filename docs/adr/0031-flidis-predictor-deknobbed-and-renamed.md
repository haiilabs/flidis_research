# ADR 0031 — FLIDIS predictor: de-knobbed (drop Wickens-2002 + aggregation), unified inapplicable-axis averaging, renamed to `flidisPredictor`

**Status:** Accepted — 2026-06-17.
**Supersedes:** the matrix-knob of [ADR 0030 §4](0030-mrt-parameterisation-owned-cognition-reinstated.md) (the `WICKENS_2002_ADDITIVE` additive matrix) and the knob-table of [ADR 0028 §2](0028-demand-weighted-predictor-and-robustness.md) (the *Aggregation* and *Matrix* rows, and the standalone *visual_processing* row).
**Amends:** [ADR 0027](0027-derived-channel-load.md) / [ADR 0030](0030-mrt-parameterisation-owned-cognition-reinstated.md) — the amodal sensory rule (ADR 0030 §2) generalises to *all* inapplicable axes, including `visual_processing`.

## Context

ADR 0030 honestly re-owned the conflict matrix as `FLIDIS_CONFLICT` and reinstated cognition on both task sides. In doing so it carried forward three construction knobs that, on closer inspection, are not the principled sensitivity dimensions they were presented as. This ADR removes all three.

1. **The `WICKENS_2002_ADDITIVE` matrix is a *fake* theory-comparison.** It was offered as a "genuine Wickens (2002) additive scheme" expressed as a uniform **0.25 / 0.05** on every axis, inside FLIDIS's mean-over-pairs architecture. But substituting uniform coefficients into FLIDIS's averaging architecture is **not** a real computational-MRT (cMRT) comparison. A genuine cMRT comparison requires the full demand-vector plus the **additive demand + conflict** computation per task pair (Schieber 2019; Wickens 2002) — not a coefficient swap inside a mean over channel pairs. Carrying `WICKENS_2002_ADDITIVE` therefore *implies a benchmark against canonical theory that the code never actually computes*. Benchmarking FLIDIS against canonical cMRT is, in any case, explicitly **not a goal** of the instrument: FLIDIS owns *one* parameterisation that encodes MRT's ordinal commitments, and tests an *ordering*, not a magnitude. The second matrix added the appearance of rigour while computing nothing of the kind.

2. **The aggregation knob (mean / sum / max) was never load-bearing.** The model aggregates pairwise conflict by **mean over channel pairs** — that *is* the scoring rule, not one option among three. Enumerating mean / sum / max as a robustness variant suggested a degree of freedom the instrument never actually exercises (sum would merely reward dimension *count*; max would collapse to the single worst collision). Keeping it as a "knob" inflated the apparent construction-space and invited a sceptic attack on a dimension that is in fact fixed by the definition of the score.

3. **The `visual_processing` n/a-handling was inconsistent with the amodal-cognition treatment.** ADR 0030 §2 established that the `sensory` axis is **undefined for an amodal cognition dimension** and so contributes the **average** of its same/cross coefficients. But `visual_processing` is the symmetric case — it is `n/a` for any non-visual atom (focal/ambient is a nested sub-channel of the **visual** modality only) — and was still handled by a separate "n/a-as-same vs n/a-as-zero" knob. The old default ("n/a = n/a" scores the **0.7 SAME** coefficient) spuriously charges a same-pole collision for a channel **neither task occupies**: two tasks "agreeing about not being visual" is priced like a genuine focal–focal clash. That is exactly the inconsistency ADR 0030 fixed for cognition, left unfixed for `visual_processing`.

The fix is to treat the two inapplicable axes identically and to stop advertising two knobs the instrument does not genuinely use.

## Decision

### 1. Remove the `WICKENS_2002_ADDITIVE` additive matrix

`WICKENS_2002_ADDITIVE` is deleted from `flidisPredictor.ts`. FLIDIS owns **one** parameterisation, `FLIDIS_CONFLICT` (values unchanged: stage 0.7/0.2, code 0.7/0.1, sensory 0.9/0.5, visual_processing 0.7/0.2). The `matrix` argument is no longer a sensitivity dimension. A genuine cMRT comparison — full demand-vector + additive demand+conflict per Schieber (2019) / Wickens (2002) — is out of scope for this instrument, which tests an ordinal prediction, not a calibrated benchmark against canonical theory.

### 2. Remove aggregation as a sensitivity knob

The model still aggregates by **mean over channel pairs** — that is the scoring rule. `mean / sum / max` is no longer enumerated as a robustness variant. Removing it does not change any score; it removes a degree of freedom the instrument never exercised.

### 3. Unify the inapplicable-axis rule (averaging), retiring the `visual_processing` n/a knob

There are exactly **two** axes that can be undefined for an atom:

- `sensory` — undefined for an amodal cognition dimension (ADR 0030 §2);
- `visual_processing` — `n/a` for any non-visual atom (focal/ambient is a nested sub-channel of the visual modality only).

Both now contribute the **average of their same/cross coefficients**. The explicit rule, as implemented in `axisTerm`:

> An inapplicable axis (`sensory` for cognition, `visual_processing` for `n/a`) contributes the **average** of its same/cross coefficients; `stage` and `code` are always compared **literally** (same / cross).

Worked argument against the old "n/a-as-same" rule: charging the **0.7 SAME** coefficient when both atoms are `n/a` on `visual_processing` prices "agreeing about not being a visual-focal task" as if it were a real focal–focal collision — a channel neither task occupies. Averaging (`(0.7 + 0.2) / 2 = 0.45`) is the neutral, occupancy-honest treatment, and it is exactly the treatment already committed for the amodal `sensory` axis in ADR 0030. The former `visual_processing` "n/a-as-same vs n/a-as-zero" knob is therefore retired: it is no longer a degree of freedom but a consequence of one consistent rule.

### 4. Rename `wickensPredictor` → `flidisPredictor`

The module `src/app/utils/wickensPredictor.ts` is renamed `flidisPredictor.ts`; the exported type `WickensConflictMatrix` → `FlidisConflictMatrix`; the reference doc `docs/platform/reference/wickens-predictor.md` → `flidis-predictor.md`. The "Wickens" name overstated provenance (continuing the correction begun in ADR 0030); the predictor is an *owned* FLIDIS operationalisation and is now named as such. Associated test files (`flidisPredictor.test.ts`, `flidisPredictor.fixture.test.ts`, `flidisPredictor.ordering.test.ts`) follow the new name.

### 5. Re-frozen scores (regulator `physical.joystick.regulator` × secondary)

Recomputed from the live predictor under the unified inapplicable-axis rule (single `FLIDIS_CONFLICT` matrix):

| Pair (secondary × regulator) | `FLIDIS_CONFLICT` |
|---|--:|
| `physical.joystick.keypad` | **2.0875** |
| `touch.keypad` | **2.0** |
| `voice.handsfree` | **1.6166666666666667** (≈ 1.6167) |

The ordering **joystick > touch > voice** is preserved. The robust partial order pre-registered in ADR 0028 — **{joystick, touch} > voice** — is preserved. This is a **pre-data re-freeze**: no secondary-task interference has been collected, so changing the frozen prediction does not compromise pre-registration (the falsifiable anchor — the ordering — is unchanged). These scores supersede the ADR 0030 `FLIDIS_CONFLICT` values 2.108 / 2.000 / 1.700 (which were computed under the old n/a-as-same `visual_processing` rule).

### 6. The remaining sensitivity space — exactly two FLIDIS-internal knobs

After de-knobbing, the predictor exposes exactly **two** sensitivity dimensions, both **internal to FLIDIS** (not theory-comparisons) and both **unimplemented here**:

| Knob | Variants | Status |
|---|---|---|
| **Demand side** | input-only (current) vs input + feedback dimensions | unimplemented (input-only is the standing documented deviation) |
| **Weighting** | Set 1 (time-collapsed union, current) vs Set 2 (cell-exposure) | unimplemented — Set 2 gated on bench-capture per [ADR 0028](0028-demand-weighted-predictor-and-robustness.md) |

The matrix, aggregation, cognition-filter, and `visual_processing` n/a knobs are gone — removed outright (matrix, aggregation) or folded into a single rule (inapplicable-axis averaging; cognition is now always scored).

## Consequences

- **The frozen matrix moves** 2.108 / 2.000 / 1.700 → **2.0875 / 2.0 / 1.6167** (joystick / touch / voice). Only the `visual_processing` n/a-handling changed; the ordering and the robust partial order are unchanged. Pre-data re-freeze.
- **The sensitivity test is reduced to the headline ordering guard.** `flidisPredictor.ordering.test.ts` now pins the single-matrix ordering (joystick > touch > voice) and the robust partial order ({joystick, touch} > voice), rather than a multi-matrix / multi-aggregation golden table.
- **Docs propagated.** `docs/thesis/methods.md` §2.4, the PhD methods briefing, and the reference doc `docs/platform/reference/flidis-predictor.md` are updated to the single parameterisation, the new scores, the unified inapplicable-axis rule, and the two-knob sensitivity space.
- **Module + type + reference-doc renamed.** `wickensPredictor.ts` → `flidisPredictor.ts`; `WickensConflictMatrix` → `FlidisConflictMatrix`; `wickens-predictor.md` → `flidis-predictor.md`. Figure 2's caption link (`docs/thesis/figures/wickens-4d-flidis.svg`) is repointed to the renamed reference doc.

## Alternatives considered

### Keep `WICKENS_2002_ADDITIVE` as a "courtesy comparison"

Rejected as **misleading**. A uniform-coefficient swap inside FLIDIS's mean-over-pairs architecture is not a cMRT computation, so presenting it as the "Wickens 2002 scheme" implies a theory benchmark the code does not actually compute (a real one needs the additive demand+conflict per task pair, Schieber 2019 / Wickens 2002). A courtesy comparison that computes the wrong thing is worse than no comparison: it invites a reviewer to read robustness into a number that is an artefact of FLIDIS's own architecture, not of canonical theory. FLIDIS owns one parameterisation and says so.

### Commit to n/a-as-zero on `visual_processing` instead of averaging

Rejected as **inconsistent with the amodal-cognition treatment already adopted in ADR 0030**. n/a-as-zero would make an inapplicable `visual_processing` axis contribute nothing, but the symmetric inapplicable axis (`sensory` for cognition) contributes the *average*, not zero. Two inapplicable axes should be treated by one rule; averaging is that rule, and it matches the committed amodal-cognition choice. (Zero is also more aggressive than the evidence warrants — it asserts the axis is *irrelevant* rather than merely *undefined* for these atoms.)

## Related

- [ADR 0027](0027-derived-channel-load.md) — derived channel-load (P1–P6); the inapplicable-axis averaging generalises the amodal treatment over its derived dimensions.
- [ADR 0028](0028-demand-weighted-predictor-and-robustness.md) — knob-robustness pre-registration; its §2 knob table is reduced to two rows by this ADR (demand side, weighting).
- [ADR 0030](0030-mrt-parameterisation-owned-cognition-reinstated.md) — owned `FLIDIS_CONFLICT` + cognition reinstated; its §4 matrix-knob is removed and its §2 amodal rule is generalised by this ADR.
- [docs/platform/reference/flidis-predictor.md](../platform/reference/flidis-predictor.md) — reference doc, updated with this ADR.
- Wickens, C. D. (2002). *Multiple resources and performance prediction.* Theoretical Issues in Ergonomics Science 3(2), 159–177. *(the additive demand+conflict scheme a genuine cMRT comparison would require.)*
- Schieber, F. (2019). *Computational Modeling using Multiple Resource Theory (cMRT).* *(the full task-level cMRT computation FLIDIS deliberately does not reproduce.)*
