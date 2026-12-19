# ADR 0004 — Adopt the structural-spec language for modalities

**Status:** Accepted — 2026-05-10  
**Builds on:** [ADR 0001](0001-pfd-host-and-modality-registry.md), [ADR 0002](0002-stubbed-backend-boundary.md)  
**External lineage:** v2.1 ADRs 0011 (taxonomy), 0012 (composition grammar), 0013 (co-occurrence + attribution); the ICMI'26 paper *A Composable Specification Language for Structural Description of User Interactions in Multimodal Interaction Research*.
**Refined by:** [ADR 0027](0027-derived-channel-load.md) — the per-atom Wickens "channel-load annotation" is now **derived from structure** by a fixed rule (and validated against the literal), not hand-assigned.

## Context

Sprint 00 ported the v1 PFD frontend with a flat `MODALITY_REGISTRY` whose entries pair a label with a `React.FC<ModalityProps>`. The registry's structural metadata is exhausted by `id`, `label`, `icon`, `accent`, `description`, `interactionStyle`. That's enough to render a sidebar; it isn't enough to make experimental claims about modality differences.

The v2.1 trilogy and the ICMI'26 paper argue that flat modality labels (`voice`, `touch`, `physical`) hide structural variation that drives performance, modulates resource allocation, and shapes interference paths. Two interactions that share a label can differ in activation, mechanism, mapping, encoding, temporal profile, feedback, confirmation strategy, and channel-load — and a study that aggregates over them aggregates over patterns that load resources differently. The trilogy's response is a three-layer spec language (modality channel → atom → pattern) plus a composition grammar (sequence / choice / iteration / parallel / fusion) plus a Wickens 4D channel-load annotation, plus a co-occurrence model for per-pattern interference attribution.

v2.2 needs that vocabulary because:

- The dual-task paradigm the platform exists to support is structurally about channel competition, not about which label was chosen.
- Two new continuous primary tasks (attitude tracking, precision acquisition) are coming alongside the existing regulator. Designing them in spec space first lets us claim structural distinctions before any participant runs a trial.
- The paper is the methodological contribution; the codebase is its operationalisation. The two should agree.

## Decision

Adopt the v2.1 trilogy + paper's spec language, with **four v2.2-specific deviations** recorded explicitly:

1. **`voice.ptt` is the touch-scaffolded variant**. v2.1 reserved bare `voice.ptt` for joystick-button-scaffolded PTT and listed `voice.ptt.touch-scaffold` as a deferred sibling. v2.2 has no joystick-scaffolded PTT in scope, so we collapse the namespace: `voice.ptt` *is* the touch-button-then-speech-then-touch-confirm pattern. Anyone reading the paper alongside this catalog should consult the deviations section of [docs/spec-language.md](../platform/reference/spec-language.md).

2. **Three continuous primary tasks, not one.** v2.1 ADR 0012 §Pattern kinds requires `kind: continuous` patterns to have "a single atom with `role: regulation`". v2.2 extends `role` with `pursuit` and `acquisition` to admit attitude tracking and precision acquisition as continuous-kind patterns. The validator's continuous-kind constraint becomes `role ∈ { regulation, pursuit, acquisition }`. Pattern-level configuration (disturbance preset, condition, target) lives in a `task_config` field — *not* in the operator tree, because parameters aren't structure.

3. **Pattern files in TypeScript, not YAML.** v2.1 ADR 0012 specifies YAML pattern files validated against Zod and Pydantic. v2.2 has only the frontend, no Python; co-locating patterns as TypeScript objects gives free typechecking, no parser dependency, and refactor safety. If/when researchers need to author patterns without touching the codebase, we add a YAML loader without changing the in-memory shape.

4. **ID convention: three-level dotted hierarchy** `<channel>.<mechanism>.<variant>`, with hyphens reserved for multi-word names *within a single level*. Channel and mechanism are both required; variant is optional when there's only one variant of a mechanism. v2.1's catalog used the same dot-between-levels rule (`touch.slider.single`); v2.2 makes it explicit. Examples: `physical.joystick.regulator` (three levels), `physical.joystick.attitude-tracking` (variant is one compound word at the leaf), `touch.keypad` (no variant), `voice.handsfree` (variant treated as one word, no hyphen). Channel taxonomy is `{ touch, voice, physical }` — same as v2.1 / the paper. The Thrustmaster Airbus Edition specificity surfaces at the *mechanism* level (`joystick`), not the channel level — joystick is a mechanism within `physical`, not a separate modality channel.

The ten patterns in scope:

| Continuous (kind: continuous) | Transactional (kind: transactional) |
|---|---|
| `physical.joystick.regulator`            | `touch.keypad`              |
| `physical.joystick.attitude-tracking`    | `touch.slider.multi`        |
| `physical.joystick.precision-acquisition`| `touch.slider.single`       |
|                                          | `touch.gesture.tape`        |
|                                          | `voice.ptt`                 |
|                                          | `voice.handsfree`           |
|                                          | `physical.joystick.keypad`  |

## What this sprint ships (Sprint 001)

- Spec types + validator (Ticket 01).
- Catalog of 10 patterns as TypeScript files (Ticket 02).
- Modality registry rewired to attach `spec: Pattern` to each `ModalityDef`; IDs renamed to namespaced form; the existing slider toggle becomes two distinct registry entries (Ticket 03).

`physical.joystick.keypad` ships as spec only — Controls component is a placeholder until the Thrustmaster button mapping arrives in a later sprint.  
`physical.joystick.regulator`, `physical.joystick.attitude-tracking`, `physical.joystick.precision-acquisition` ship as spec only — implementation depends on the (rewritten) simulator. Both attitude-tracking and precision-acquisition are *new* to v2.2; their UI surfaces ship when their continuous physics does.

## What this sprint defers

| Capability | Where | Why deferred |
|---|---|---|
| Pattern interpreter (replaces hand-written Controls state machines with declarative pattern execution) | Sprint 002 | Significant refactor of every modality; better to land after the spec catalog has settled and before the simulator returns |
| `pattern_executions` table + per-pattern interference metrics | Sprint 003 | Requires the rewritten backend (per ADR 0002) |
| Hardware bindings (Thrustmaster button → mechanism map) | Separate sprint | User to provide the mapping |
| YAML pattern loader | Future, only if needed | Nothing today reads patterns from outside the codebase |

## Consequences

**Good.**
- Every modality carries a structural spec that downstream metrics can attribute against. The paper's contribution becomes citable from the codebase.
- Adding a new pattern or a new continuous task type is additive: one TS file in `src/app/spec/patterns/`, one registry entry. No interpreter change, no schema migration.
- Specs are statically validated (typecheck + a runtime validator covering kind/role/mechanism invariants). Malformed patterns can't slip into the catalog.

**Bad / risk.**
- **The trilogy is not lifted verbatim.** The four deviations above mean anyone moving between v2.1, the paper, and v2.2 needs to consult the deviations section of [docs/spec-language.md](../platform/reference/spec-language.md). Mitigation: the doc is short and the deviations are flagged.
- **Spec and impl are still separate.** Until Sprint 002's interpreter, the catalog describes what a pattern *should be*; the Controls component implements what it *actually is*. Drift is possible; mitigation is a registry-level test that asserts each modality's `interactionStyle` (the existing v1-shaped DB field) is consistent with its spec's modality_signature.

**Schema impact.**
- No persisted-data schema impact this sprint. The DB stub (per ADR 0002) writes to memory.
- `interactionStyle` on `ModalityDef` is kept for backwards-compat with the DB stub's `interaction_style` column. Once Sprint 003 lands the rewritten backend, that column may move to `pattern_id` for direct pattern references; that migration is its own ADR.

## Alternatives considered

- **Adopt the trilogy verbatim with no deviations.** Rejected: the joystick-scaffolded `voice.ptt` doesn't exist in v2.2's surface, the trilogy's continuous-kind validator forbids the two new primary tasks the paper has since added, and TypeScript-resident patterns are strictly cheaper than YAML for a no-Python codebase.
- **Promote `joystick` to a top-level channel** (the rejected revision in Sprint 001 review). The Thrustmaster Edition is one specific physical device, not a separate sensory/motor channel. Channels are categories that can grow new mechanisms; mechanisms are not their own categories. Joystick stays as a mechanism within `physical`.
- **Skip the spec language entirely; keep the flat registry.** Rejected: that abandons the methodological contribution the paper makes and forecloses per-pattern interference attribution. The whole reason the platform exists is to make those comparisons.
- **Land the interpreter in Sprint 001.** Rejected: too much refactor risk in a single sprint. Schema first, behaviour second.

## References

- v2.1 ADR 0011 (interaction taxonomy)
- v2.1 ADR 0012 (composition grammar)
- v2.1 ADR 0013 (primary–secondary co-occurrence)
- ICMI'26 paper — *A Composable Specification Language for Structural Description of User Interactions in Multimodal Interaction Research*
- ADR 0001 (PFDHost + modality registry — the surface this ADR extends)
- ADR 0002 (stubbed backend boundary — explains why pattern_executions persistence is deferred)
