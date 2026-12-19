# ADR 0005 — Interpreter design for transactional patterns

**Status:** Accepted — 2026-05-12  
**Builds on:** [ADR 0001](0001-pfd-host-and-modality-registry.md), [ADR 0004](0004-adopt-structural-spec-language.md)  
**External lineage:** v2.1 ADR 0012 §"Modality plugin contract" — interpreter as shared infrastructure.

## Context

Sprint 001 shipped the structural spec language: ten patterns with declared atoms, operator-tree composition, accumulator schemas, and channel-load annotations. Every modality in `MODALITY_REGISTRY` now carries its pattern spec. What the spec doesn't yet do: **execute**.

Today's `Controls` components each hand-roll a state machine. `KeypadControls` tracks `activeMode → scratchpad → ENT/CLR` in React state; `SpeechControls` tracks `idle → listening → result → confirm`; `SliderControls` tracks `multi vs single → drag → release`. The states and transitions are implicit in handler functions and ref-based timing dances. Identical structural patterns produce wildly different state-machine code; behaviour drift between modalities is invisible.

The user-facing problem this creates:

1. **Patterns aren't actually executed.** They're documented, validated, and bound — but the modality plugin still owns the behaviour. The spec is metadata. The Wickens-MRT framing only works if behaviour comes from the spec.
2. **`pattern_executions` rows (Sprint 003) need a producer.** The boundary between "in flight" and "committed" lives in the hand-rolled state machine — extracting it for the metrics layer means crawling five Controls files. The interpreter centralises that signal.
3. **Adding the two new continuous primary tasks** doesn't get easier without an interpreter, but adding any new *transactional* pattern (e.g. `voice.ptt.touch-scaffold` variants, gaze + voice fusion later) currently means writing a new state machine from scratch.

## Decision

Build a **single shared interpreter** that consumes any pattern's composition tree and drives execution. Each modality plugin becomes a thin layer that translates user actions into atom-fired events and renders UI for the current interpreter state.

The interpreter is a **pure JavaScript module** (no React) — testable in isolation, with a React adapter (`useInterpreter` hook) that wraps it for use inside `Controls` components.

### What the interpreter owns

- Walking the composition tree (sequence / choice / iteration cursor management)
- Matching incoming atom events against the current expected node
- Accumulator state — reading and writing per the pattern's `write_rules`
- Timing constraints — `timeout` on any node, `interval_max` on sequence/iteration, `dwell` on atoms
- Lifecycle decisions — when to fire `execution_start`, `execution_commit`, `execution_dismiss`, `execution_abort`
- The **structured execution log** — every state transition, atom match, accumulator write, and lifecycle event is recorded

### What the modality plugin owns

- Rendering UI for the current interpreter state (which buttons to highlight, what scratchpad to show, what staged values to render on the PFD)
- Modality-specific input parsing (speech recognition, gesture detection, button-press debouncing)
- Audio feedback (button click sounds, target-reached chimes)
- Translating raw user input into atom-event payloads passed to `interpreter.fireAtom(...)`
- PFD overlay coordination (`host.setStagingMask`, `host.setStagedValues`)

### Scope for Sprint 002

**In scope:** sequence, choice, iteration, atom. The four operators every current transactional pattern uses.

**Out of scope (deferred until used):** parallel, fusion. Stubbed with "not implemented" exceptions; a future pattern that needs them will land the implementation as an additive change. The validator already enforces `fusion_window` etc., so adding the operator implementation later won't trigger schema migrations.

**Continuous patterns** (regulator, attitude-tracking, precision-acquisition) are **out of scope** for the interpreter — they have no transactional state machine. They're driven by the (eventual) simulator, with their own lifecycle (running window open → close). The interpreter is for transactional patterns only.

### Execution log

Every interpreter instance carries a structured log — one entry per discrete event with `t` (sim-time seconds), `kind`, and a typed payload. The log is the single source of truth for what happened during an execution:

- **Tests** assert against it (replay an atom sequence, check the log matches expected).
- **Sprint 002 dev panel** renders it in real time (collapsible drawer, dev-only, backtick to toggle).
- **Sprint 003 backend** persists it to `pattern_executions` and a related per-atom event table — no schema invention needed when the backend lands.

The log is in-memory only this sprint. The `<ExecutionLogPanel />` component subscribes to live log changes during local testing; in production builds the panel is gated off via `import.meta.env.DEV`, so it ships but stays hidden.

### Migration strategy

**Staged.** Ticket 02 migrates a single modality (Keypad) as the proof of contract; user manually exercises it through the interpreter + log panel before Ticket 03 opens. Ticket 03 then bulk-migrates the remaining four transactional modalities (Slider × 2, Speech, HandsFree, Direct).

This gates the invasive five-file refactor on a working proof. If the interpreter contract turns out wrong, the cost is one file's worth of throwaway work, not five.

`physical.joystick.keypad` keeps its placeholder `Controls` (UI awaits the Thrustmaster button binding) but gets interpreter-only "scripted-play" tests that exercise the pattern's long composition tree.

## Consequences

**Good.**
- Behaviour comes from the spec. Patterns are no longer documentation that happens to match implementation; they ARE the implementation.
- Adding a new transactional pattern = one TS file + one registry entry + a thin UI surface. No new state machine.
- `pattern_executions` (Sprint 003) has a clear producer — the interpreter's lifecycle events stream into the (eventual) DB layer.
- Behaviour drift between modalities becomes impossible by construction. If two patterns share a role sequence, they share state-machine behaviour.

**Bad / risk.**
- **The contract is load-bearing.** Changes to `Execution` shape or atom-event payload ripple through every modality. Mitigation: the dedicated proof in Ticket 02 + behaviour-parity tests catch contract gaps before bulk migration.
- **Behaviour parity is non-trivial.** The hand-written state machines have edge cases (Keypad's "switching modes mid-entry abandons the entry"; HandsFree's wake-word retry loop; Direct's tape-drag accumulator). Each migration needs scripted-play tests covering these before the refactor, then re-verifying after.
- **Direct modality is structurally special.** Its atoms originate from tape pointer events, not button clicks. The interpreter contract must accept atom events from arbitrary sources, not just the Controls panel.
- **Migration churn.** Existing tests for `KeypadControls.tsx` etc. cover today's hand-rolled logic. Some will move to interpreter tests; some will become Controls-rendering tests. Net test count likely grows.

## Alternatives considered

- **Keep the per-modality state machines; just export each one for testing.** Rejected: that perpetuates behaviour drift and gives Sprint 003 no clean producer for `pattern_executions`. Every new pattern still needs a new state machine.
- **`useReducer`-based interpreter (state lives in React).** Considered. Cleaner React integration but the interpreter's tree-walking logic doesn't benefit from React's reducer abstraction, and the pure-JS module is dramatically easier to test in isolation. We get the React ergonomics via the thin `useInterpreter` adapter.
- **Land all five operators (incl. parallel + fusion) now.** Rejected for Sprint 002 scope. Cuts ~30% of interpreter complexity; the validator already gates malformed patterns so deferring is safe. Parallel + fusion ship when a real pattern needs them.
- **Land the migration in one ticket, no test-gate.** Rejected. The user explicitly requested a test gate after the Keypad proof; the manual exercise + log inspection is what de-risks the contract before five files change.

## References

- v2.1 ADR 0012 §"Modality plugin contract" — the interpreter described as shared infrastructure.
- [ADR 0004](0004-adopt-structural-spec-language.md) — adoption of the spec language; deferral of the interpreter to Sprint 002.
- [docs/interpreter.md](../platform/reference/interpreter.md) — the detailed contract this ADR commits to.
- [docs/retros/0001-modality-definition-mechanism.md](../retros/0001-modality-definition-mechanism.md) §"Pre-look: Sprint 002" — provisional ticket shape that this ADR refines.
