# Interpreter — atom, pattern, and execution

The contract document for the FLIDIS pattern interpreter (introduced in
Sprint 002, [ADR 0005](../../adr/0005-interpreter-design.md)). The interpreter
is what *executes* a pattern: it walks the composition tree, matches
incoming atom events against the expected node, manages the accumulator,
enforces timing constraints, and emits lifecycle events. One shared
engine, all transactional patterns.

This page is detailed on purpose. Anyone implementing or modifying the
interpreter, writing a new modality plugin, or reading an execution log
should be able to find the precise semantic they need without re-deriving
it. Worked examples come from the patterns shipped in Sprint 001 Ticket 02.

---

## 1 — Overview

### 1.1 What the interpreter is

A pure JavaScript module that takes a `Pattern` (validated by Sprint 001's
catalog) and produces an `Execution` — a stateful object that:

> **v2.2 currency note:** In-interpreter timers (`timers.ts`, `timeout`, `interval_max`, and `tickClock()`) were removed on 2026-05-28 — callout window timeouts are owned by the scenario engine, not the pattern interpreter. Per-atom `channel_load` literals were removed in Phase 2 of ADR 0027 (now derived via `deriveAtomChannelLoad`), and a 9th role (`navigation`) was added for joystick-hat navigation. Structured execution logs persist to `pattern_log_entries` in SQLite via `useLogPersistence`.

- Accepts atom events from a modality plugin via `fireAtom(event)`.
- Walks the pattern's composition tree, advancing a cursor across the
  operators (`sequence`, `choice`, `iteration`, `atom`).
- Maintains an accumulator scoped to this execution.
- Decides when to commit, dismiss, abort, or mark incomplete.
- Records every transition in a structured log.

The interpreter is **synchronous from the caller's perspective**. `fireAtom`
returns immediately with a `FireResult` telling the caller what happened
(match / no-match / commit / dismiss / abort). Lifecycle events also reach
subscribers via `execution.on(kind, callback)` — useful for React UIs that
re-render off subscription events.

### 1.2 What the interpreter is NOT

- It is **not** a UI framework. The modality plugin renders the panel.
- It is **not** a speech recogniser, gesture detector, or button-press
  debouncer. The modality plugin parses raw input and dispatches atom
  events with already-validated payloads.
- It is **not** the simulator. Continuous patterns (regulator,
  attitude-tracking, precision-acquisition) don't have transactional
  state machines; they're driven by the simulator with their own
  lifecycle (running-window open → close).
- It is **not** the backend. The execution log lives in memory; Sprint 003
  persists log entries to `pattern_executions` and related tables.

### 1.3 How it fits with the rest of the codebase

```
spec/types.ts            ─── data shape (Atom, Pattern, CompositionNode)
spec/validate.ts         ─── structural invariants (rejects malformed patterns)
spec/deriveAtomLoad.ts   ─── deterministic Wickens 4D atom load derivation (ADR 0027)
spec/derive.ts           ─── deriveModalitySignature / deriveChannelLoadSummary
spec/patterns/*.ts       ─── the 10-pattern catalog
spec/interpreter/        ─── THIS DOC's subject
  ├─ execution.ts          ── createExecution, fireAtom, on/subscribe
  ├─ cursor.ts             ── tree-walking cursor
  ├─ accumulator.ts        ── read/write per pattern's write_rules
  ├─ keypadAtomStrategy.ts ── UI-intent → atom sequence mapper for touch & joystick keypads
  ├─ log.ts                ── structured log entries
  ├─ ExecutionLogPanel.tsx ── dev-mode live log inspector
  └─ react.ts              ── useInterpreter hook (the React adapter)
```

Modalities import `useInterpreter` from `spec/interpreter/react`. PFDHost
imports the `<ExecutionLogPanel />` component from the same module.

---

## 2 — The Atom

### 2.1 Atom slots

Every atom in a pattern's composition tree is a structured record. The
slots are defined in [`src/app/spec/types.ts`](../../../src/app/spec/types.ts);
each slot is summarised here with the interpreter's perspective on what
the slot means at execution time.

| Slot | Type | What the interpreter uses it for |
|---|---|---|
| `modality` | `'touch' \| 'voice' \| 'physical'` | Routing — incoming atom events must declare the same modality, otherwise no match. |
| `role` | `Role` enum (9 values) | The primary matching key. `target_select`, `value_entry`, `navigation`, `confirmation`, `dismiss`, `mode_activation`, `regulation`, `pursuit`, `acquisition`. |
| `signal_structure` | `'discrete' \| 'continuous'` | Discrete atoms fire on a single event; continuous atoms accept a stream of values (slider drag). The interpreter handles them differently when matching. |
| `mechanism` | modality-specific enum | A secondary matching key (a `voice.confirm-utterance` and a `touch.tap` are not interchangeable even though both are role `confirmation`). |
| `mapping` | `'absolute' \| 'relative' \| 'rate'` (opt) | Read by the modality plugin — informs how it interprets a continuous-input value before dispatching. Not used by the interpreter itself. |
| `encoding` | `'numeric' \| 'natural_language' \| ...` (opt) | Same — modality-side hint. |
| `temporal_profile` | `'instant' \| 'sustained' \| 'hold-release' \| 'wake-listen'` | Selects which timing constraint shape applies. `instant` atoms fire-and-forget. `sustained` atoms can carry update events (slider drag mid-flight). |
| `feedback` | `{ channel, timing }` | Modality-side; the interpreter doesn't render feedback. |
| `confirmation_strategy` | 4-value enum | Modality-side. *(Wickens 4D channel load is derived from atom structure via `deriveAtomChannelLoad`, not stored on `Atom`.)* |

The interpreter's atom-matching contract uses **modality + role + mechanism**
as the matching tuple. If a fired atom event matches all three of the
currently-expected atom-node, the match succeeds; the optional fields
(mapping, encoding) inform the modality but never affect matching.

### 2.2 What an atom EVENT looks like at run-time

An atom *spec* is a static description (Sprint 001's deliverable). An atom
*event* is a runtime payload the modality plugin dispatches to
`fireAtom`. The two have overlapping but distinct shapes:

```ts
interface AtomEvent {
  // Required — matches against the spec
  modality: Modality;
  role:     Role;
  mechanism: Mechanism;

  // Payload — the actual data the atom carries
  value?:   number | string | null;   // numeric value (digit, parsed speech, slider position)
  meta?:    Record<string, unknown>;  // modality-specific extra fields

  // Optional — overrides for the interpreter's clock (tests inject this)
  t?:       number;   // sim-time seconds; defaults to Date.now() at receipt
}
```

A few concrete examples:

```ts
// User taps the "5" key on the touch keypad:
fireAtom({ modality: 'touch', role: 'value_entry', mechanism: 'tap', value: 5 });

// User taps the ALT setpoint to select it:
fireAtom({ modality: 'touch', role: 'target_select', mechanism: 'tap', value: 'ALT' });

// Speech recogniser delivers a parsed command:
fireAtom({ modality: 'voice', role: 'value_entry', mechanism: 'command-utterance',
           value: 10000, meta: { raw: 'set altitude to ten thousand', target: 'ALT' } });

// User drags the IAS slider to 250:
fireAtom({ modality: 'touch', role: 'value_entry', mechanism: 'drag', value: 250 });
```

### 2.3 When does an atom "fire"

The modality plugin decides. The interpreter doesn't care whether the
atom event came from a click, a parsed utterance, a tape-drag release, or
a scripted test. The plugin's job is to wait for a real user action that
unambiguously corresponds to an atom in the spec, then dispatch it.

In practice:

- **touch tap**: dispatched on `pointerUp` (after passing a 5px move threshold
  to distinguish from a tape-drag).
- **touch drag**: dispatched as a sequence of `update` events during the drag,
  then a final `commit` event on `pointerUp` (sustained atom semantics).
- **voice utterance**: dispatched once on `recognition.onresult` when the parser
  successfully extracts a numeric value or a confirm/cancel word.
- **physical button-press**: dispatched on key-up after a `dwell` timing
  threshold (per the atom node's `timing.dwell`).
- **physical hat-direction**: dispatched once the joystick adapter detects
  a held direction past the `dwell` threshold.

### 2.4 Modality × mechanism compatibility

The static check from Sprint 001's validator still applies — the spec
validator rejects malformed pattern atoms (e.g. `{ modality: 'voice',
mechanism: 'tap' }`) at module load. At run-time the interpreter trusts
the spec to be well-formed; the modality plugin is responsible for
dispatching atom events whose (modality, role, mechanism) matches an
atom node somewhere in the composition. An event that doesn't match
the current cursor's expected node simply returns `{ kind: 'no_match' }`
and is recorded as an `atom_no_match` log entry — there is no separate
"bad event for mod×mech mismatch" path. (The `bad_event` `FireResult`
kind is reserved for events fired *after* the execution has already
ended; see §4.3.)

The compatibility matrix from
[`spec/types.ts`](../../../src/app/spec/types.ts) `MECHANISMS_BY_MODALITY`:

| Modality | Discrete mechanisms | Continuous mechanisms |
|---|---|---|
| `touch` | `tap`, `double-tap`, `long-press` | `drag`, `scroll-gesture`, `pinch` |
| `voice` | `wake-word`, `command-utterance`, `digit-utterance`, `confirm-utterance` | — |
| `physical` | `button-press`, `hat-direction` | `axis-displacement` |

---

## 3 — The Pattern

A pattern is the static spec the interpreter executes against. Sprint 001's
catalog has 10. Here we cover only what the interpreter needs to know at
execution time.

### 3.1 Pattern kind

| Kind | Interpreter behaviour |
|---|---|
| `transactional` | The interpreter creates a fresh `Execution` for each invocation (e.g. each callout). Execution ends on commit, dismiss, abort, or session-end. |
| `continuous` | **Not executed by the interpreter.** The simulator's running window IS the execution. Sprint 003 emits `pattern_executions` rows for these from the scenario engine, not from the interpreter. |

The interpreter accepts any `Pattern` but throws `UnsupportedPatternKindError`
if you call `createExecution(p)` with `p.kind === 'continuous'`.

### 3.2 Composition operators

The interpreter walks the tree by maintaining a **cursor** — a path
through the composition. Each operator advances the cursor differently
when a matching atom event arrives.

#### 3.2.1 `atom`

The leaf. A single expected atom event. Match by `(modality, role, mechanism)`.

- **On match**: write to the accumulator per the pattern's `write_rules`,
  cursor advances (which means: pop back up to the parent operator and
  ask it where to go next).
- **On no-match**: depends on the parent operator. Inside a `sequence`,
  no-match makes the interpreter wait (the user just hasn't fired the right
  atom yet); inside a `choice`, no-match means try the next alternative;
  inside an `iteration`, no-match might mean "iteration is over, try the
  terminator." All decisions live in the parent.

#### 3.2.2 `sequence`

Ordered list of children. The cursor visits each child in turn. Each
child must complete (or abort the pattern) before the next begins.

- **Cursor state for a sequence node**: `{ kind: 'sequence', index: number }`.
- **On a child completing**: increment `index`. If `index === children.length`,
  pop the sequence node off the cursor stack (the sequence itself is done).
- **Timing**: `timing.interval_max` enforces a max gap between consecutive
  children — if it elapses, the pattern aborts (per `abort.on_timeout`).

#### 3.2.3 `choice`

Unordered set ≥ 2. Exactly one child fires. The non-firing children are
discarded.

- **Cursor state for a choice node**: `{ kind: 'choice' }`. No index —
  any child can fire first.
- **On a child match**: the matched child advances; siblings are skipped.
  Pop the choice node when the matched child completes.
- **On a fired atom not matching any child**: stays awaiting. (No
  backtracking from choice — once a sibling has started consuming events,
  you stay with it.) Reality check: choice nodes in the current catalog
  hold leaf atoms only, so "started consuming" reduces to "matched on the
  first atom event."

#### 3.2.4 `iteration`

Exactly one `child` sub-tree, an explicit `terminator` sub-tree, and bounds
`{ min, max }`. The child is repeated; the terminator signals end of loop.

This is the subtlest operator. The full algorithm:

- **Cursor state**: `{ kind: 'iteration', completed: number, phase: 'child' | 'terminator', node: IterationNode }`.
- **At each iteration boundary** (after each child completes):
  1. If `completed < min`, the interpreter only matches `child` against the
     next event. A terminator-shaped event is **rejected** (interpreter logs
     `iteration_below_min`, no state change).
  2. If `completed ≥ min`, the interpreter tries `terminator` first.
     If it matches, the iteration is over — pop the iteration node.
     If it doesn't, try `child`; if it matches, increment `completed`,
     continue iterating.
  3. If `completed === max`, hard cap — iteration is over regardless of
     the next event. The matched event (if any) is fed to the parent
     sequence's NEXT child.
  4. If `timing.interval_max` elapses between successive child completions,
     the *entire pattern* aborts per `abort.on_timeout` (consistent with
     §3.3.1's user-visible behaviour). Iteration is NOT softly terminated
     — a pause longer than `interval_max` is research signal that the
     participant lost their place, and the analysis layer treats it as
     a censored upper-tail entry.

**The terminator-routing subtlety**: when `terminator` matches an event,
and the parent sequence's next atom would *also* match the same event
(same modality + role + mechanism), the interpreter routes the event to
**both**: the iteration node consumes it to end the loop, and the parent
sequence sees it as the input to its next child. Concretely: in
`touch.keypad`, the iteration's terminator is a `choice` between
`confirmation` and `dismiss` taps; the parent sequence's NEXT child is
*also* a `choice` between `confirmation` and `dismiss` taps. One real tap
fires both. The log records this as a single `atom_received` plus two
`atom_match` entries (one for the iteration's terminator, one for the
parent sequence's child) each carrying `routedToBoth: true`. Write-rule
application happens **only on the second match** — the first is
structural (it ends the iteration); the second is what actually
triggers `commit` or `discard`.

This routing is what lets patterns avoid forcing the user to "press
confirm twice."

#### 3.2.5 `parallel` and `fusion`

**Not implemented in Sprint 002.** The interpreter throws
`UnsupportedOperatorError` if it encounters either operator while walking.
The validator already rejects patterns missing `fusion_window` etc., so
the surface is well-defined when implementation lands.

### 3.3 Timing constraints

| Constraint | Scope | Interpreter behaviour |
|---|---|---|
| `timeout: ms` | any composition node | Start a timer when the cursor enters the node. Fire `abort` event when it elapses (per `abort.on_timeout`). Cancel the timer when the cursor exits cleanly. |
| `interval_max: ms` | sequence, iteration | Reset on every child completion. Fire `abort` if it elapses before the next child fires. |
| `dwell: ms` | atom (leaf) | The atom event is *only accepted* if the modality plugin held the input for at least `dwell` ms before dispatching. The plugin is responsible — the interpreter trusts the plugin. (Worth a brief note: this means `dwell` is a plugin-side filter, not an interpreter-side timer. Documented here for clarity.) |
| `fusion_window: ms` | fusion only | Deferred with the fusion operator. |

Timers are managed by the `timers.ts` submodule. The interpreter uses
abstract clock injection so tests can drive sim-time deterministically.

#### 3.3.1 What the user sees on timeout

When a `timeout` or `interval_max` fires mid-execution, the interpreter
aborts **silently** — no warning, no in-place message. The Controls
component (via `useInterpreter`'s `onAbort` subscription) clears its own
UI: scratchpad empties, active-mode highlight drops, the panel returns
to the same idle state it held before the user started the entry.

To continue, the participant re-selects a target (re-taps a mode
button) and starts over from the first atom of the pattern.

**Worked example.** `touch.keypad` with iteration `interval_max: 3000`
and `abort.on_timeout: 'discard'`. The participant taps ALT, enters one
digit, then pauses 10 seconds:

```text
t=0.0s    tap ALT       cursor enters iteration; interval_max timer armed (3000 ms)
t=0.5s    tap "1"       accumulator.digits = [1]; timer resets
t=3.5s    (idle)        timer_fire { which: 'interval_max' }
                        → execution_abort
                        → Controls onAbort handler clears scratchpad +
                          ALT highlight; panel back to "select a mode"
t=10.5s   tap "2"       keypad is disabled (no active execution); the
                        button click drops on the floor — no atom event
                        dispatched
t=10.8s   tap ALT       fresh execution begins; participant starts over
```

The interpreter **does not** carry the accumulator across an abort.
There is no resume. The half-entered "1" is gone.

##### Why the design is this way

The platform is a research instrument. A pause longer than the
configured `interval_max` is **signal**, not noise — it indicates
attention slipped, the participant lost their place, the secondary
task competed with the primary, or something else worth knowing.
Letting the participant silently resume would pollute the data-entry
latency metric the platform exists to capture.

The catalog's `interval_max` values are calibrated against typical
focused entry timings: touch-keypad digits at ≤ 3 s, joystick-keypad
digits at ≤ 4 s (slower because hat-nav + button is more steps),
voice utterances at ≤ 5–8 s (enough for a full ATC phrase). A study
that needs different thresholds edits the spec file and re-runs.

##### Timeouts are findings, not bugs

A trial where the participant times out and starts over is a
*successful measurement*: the response-latency distribution gains a
censored upper tail, the `execution_abort` log entry pins the moment
the participant lost the thread, and the analysis can correlate
timeout frequency with secondary-task channel-load (the central
Wickens-MRT question the dual-task design is shaped for).

When timeout rates spike in a condition, that's a question worth
asking — channel competition, cognitive overload, unfamiliar pattern?
The metric exists to expose those questions.

##### Implications for participant onboarding

Practice trials should make the timeout visible to the participant
once or twice before measurement so the contract isn't a surprise.
A practice scenario can include a deliberately-paced step that
triggers a timeout, with the instruction sheet calling out: *"If you
pause mid-entry, the panel resets and you'll need to start that entry
again. This is expected."*

Sprint 003's scenario builder can include such a practice scenario
once the backend ships; until then the practice cue lives in the
operator's pre-trial briefing.

### 3.4 The accumulator

Each transactional execution carries an accumulator — a state object
that atoms read and write per the pattern's `write_rules`.

```ts
interface AccumulatorState {
  // Field name → current value (or list, for fields with op: 'append')
  [field: string]: unknown;
}
```

#### 3.4.1 Write rules

Each `write_rule` declares what an atom's match does to the accumulator:

```ts
interface AccumulatorWriteRule {
  role:    Role;        // matches atom.role
  writes?: string;      // 'fieldName' or 'fieldName.append' for list-append
  reads?:  string[];    // for confirmation/dismiss — fields it inspects
  action?: 'commit' | 'discard';  // only meaningful on confirmation/dismiss
}
```

On atom match:

1. If `writes: 'target'` and the atom carries `value`: `accumulator.target = atom.value`.
2. If `writes: 'digits.append'` and the atom carries `value`: `accumulator.digits.push(atom.value)`.
3. If `action: 'commit'`: record a `commit_intent` carrying the rule's
   `reads`. The actual commit is deferred until the cursor empties after
   the match (see §4.3 step 11) — only then does the interpreter validate
   `reads` against the accumulator. Missing required fields fire a
   `validation_error` log entry and the execution aborts; otherwise an
   `execution_commit` fires with the payload built from `reads`. This
   deferral is what allows a role like 'confirmation' to appear at
   multiple structural positions and only the terminal one to actually
   commit (e.g. `physical.joystick.keypad`'s "commit mode / commit each
   digit / final commit").
4. If `action: 'discard'`: fire `execution_dismiss` immediately. Accumulator
   is dropped. (Dismiss atoms are always at terminal positions in the
   current catalog, so no deferral is needed.)

#### 3.4.2 What gets committed

The committed payload is built from the accumulator's fields named in
the matching `confirmation` rule's `reads` array. For `touch.keypad`:

```ts
write_rules: [
  { role: 'target_select', writes: 'target' },
  { role: 'value_entry',   writes: 'digits.append' },
  { role: 'confirmation',  reads: ['target', 'digits'], action: 'commit' },
  { role: 'dismiss',       action: 'discard' },
]

// On commit, the payload is:
{ target: 'ALT', digits: [1, 0, 0, 0, 0] }
```

The modality plugin (via the `useInterpreter` adapter) receives this
payload through the `onCommit` callback and turns it into a
`host.setTarget(...)` + `host.logDataEntry(...)` call.

### 3.5 Abort policies

```ts
abort: {
  on_timeout:            'discard' | 'commit_partial';
  on_validation_failure: 'discard';
  on_dismiss:            'discard';
}
```

The three moments the policy is *defined* for:

- A `timeout`/`interval_max` timer fires → `on_timeout`.
- A `commit_intent` lands at a terminal position but `reads` fields are
  missing → `on_validation_failure`.
- A `dismiss`-role atom matches → `on_dismiss`.

**Sprint 002 implementation note.** Every pattern in the current catalog
declares `discard` for all three outcomes, so the interpreter hardcodes
the `discard` behaviour and does not yet *consult* the policy at
runtime. `commit_partial` is in scope for the spec language (the
validator accepts it) but its runtime path is deferred — see §8 — until
a pattern that uses it ships. The validator rejects transactional
patterns missing an exit path, so a missing or under-specified policy
won't slip through.

---

## 4 — The Execution

### 4.1 State shape

```ts
interface Execution {
  // Identity
  readonly id:      string;    // generated; appears on every log entry
  readonly pattern: Pattern;

  // Current state
  readonly state: ExecutionState;

  // Methods
  fireAtom(event: AtomEvent): FireResult;
  reset(): void;
  on(kind: LifecycleKind, callback: (event: LifecycleEvent) => void): Unsubscribe;

  // Diagnostic
  readonly log: readonly LogEntry[];
}

interface ExecutionState {
  phase: 'awaiting' | 'committed' | 'dismissed' | 'aborted';
  cursor: CursorFrame[];         // stack — bottom-to-top
  accumulator: AccumulatorState;
  startedAt: number;             // sim-time seconds
  endedAt?: number;
  /** Monotonic counter bumped on every state mutation. */
  version: number;
}

type CursorFrame =
  | { kind: 'sequence'; index: number; node: SequenceNode }
  | { kind: 'choice'; node: ChoiceNode }
  | { kind: 'iteration'; completed: number; phase: 'child' | 'terminator'; node: IterationNode }
  | { kind: 'atom'; node: AtomNode };
```

The `version` field lets the React adapter (Ticket 02) subscribe via
`useSyncExternalStore` and re-render consumers when any part of the
state mutates — `phase`, `cursor`, or `accumulator`. It's bumped exactly
once per mutation site inside the interpreter.

### 4.2 The cursor

The cursor is a **stack** of frames. The top of the stack is the node
currently awaiting input; the frames beneath are parents we'll return to
once the top completes.

**Example walk** through `touch.keypad` after the user has tapped `ALT`
and one digit (`5`):

```
Initial:
  [ { kind: 'sequence', index: 0, node: <root sequence> },
    { kind: 'atom',                 node: <target_select tap> } ]    ← top, awaiting

After user taps ALT:
  [ { kind: 'sequence', index: 0 → 1 } ]
  → advance: index reaches 1, push the next child:
  [ { kind: 'sequence', index: 1, node: <root> },
    { kind: 'iteration', completed: 0, phase: 'child', node: <iter> },
    { kind: 'atom',                                    node: <value_entry tap> } ]    ← top

After user taps "5":
  [ { kind: 'sequence', index: 1 },
    { kind: 'iteration', completed: 0 → 1, phase: 'child' } ]
  → iteration continues, push child again:
  [ { kind: 'sequence', index: 1 },
    { kind: 'iteration', completed: 1, phase: 'child' },
    { kind: 'atom', node: <value_entry tap> } ]    ← top, awaiting next digit
```

The interpreter never "looks ahead" beyond the top of the stack.

### 4.3 The `fireAtom` algorithm

```text
1. If state.phase !== 'awaiting', return { kind: 'bad_event' } with the
   current phase as reason. The event is NOT logged — the execution has
   ended and the buffer is sealed against further atom_received entries.
2. Append `atom_received` to the log. Enter processEvent(event, t, isRouted=false).

processEvent:
3. maybeTransitionToTerminator:
   - Look for the nearest iteration frame in 'child' phase.
   - If the current top atom (or choice) would already match the event,
     skip (the child loop hasn't ended yet).
   - Otherwise, if the event matches the iteration's terminator subtree:
     - If completed < min, log iteration_below_min and return (the event
       will fall through to atom_no_match below).
     - Otherwise pop frames above the iteration, flip phase to 'terminator',
       descend into the terminator subtree, cancel the iteration's
       interval_max timer, log cursor_advance.
4. resolveChoiceAtTop: if the new top is a choice and the event matches
   one of its children, descend into the matched child and log cursor_advance.
5. Match the top atom against the event by (modality, role, mechanism).
   - If top is not an atom, or the atom doesn't match, log atom_no_match
     and return { kind: 'no_match' }.
6. Detect terminator routing (only if isRouted is false): if this matched
   atom sits inside an iteration in 'terminator' phase AND the parent
   sequence's NEXT child would also match the same event, this is the
   first half of a routed pair.
7. Log atom_match with routedToBoth: true on both halves of a routed pair
   (this entry, and the second one when processEvent re-enters).
8. If routing: pop the matched atom, advance the cursor (this pops the
   iteration as well, since terminator completion ends the loop), bump
   version, recurse into processEvent(event, t, isRouted=true). Write-rule
   application is SKIPPED on this first half — it's structural.
9. Otherwise, apply the write_rule for the atom's role:
   - 'writes' produces accumulator_write log entries (set or append).
   - 'discard' action: dismiss the execution immediately (dismiss atoms
     are always at terminal positions in the current catalog).
   - 'commit' action: don't fire yet — record the intent and continue.
10. Pop the matched atom, cancel any timers on its node, advance the cursor.
    advanceAfterAtomMatch returns one of:
    - 'awaiting' — new top atom is ready; log cursor_advance; start any
      timers on the new top.
    - 'iteration_continued' — loop body completed; log iteration_continue
      and cursor_advance; reset the iteration's interval_max.
    - 'iteration_complete' — loop hit terminator or max; log iteration_complete
      and cursor_advance; start timers on the new top.
    - 'sequence_done' — cursor stack is now empty.
11. Deferred-commit check: if step 9 recorded a commit_intent AND the
    cursor is now empty (this match was at the terminal position of the
    pattern), validate the rule's `reads` against the current accumulator.
    Missing required fields → validation_error log entry + abort. Otherwise
    fire execution_commit with the payload built from `reads`.
12. If the cursor emptied without a commit/discard, abort with reason
    'sequence_done_without_commit'.
13. Otherwise return { kind: 'match' }.
```

The two-phase commit handling (step 9 vs step 11) is what lets a role like
'confirmation' appear at multiple structural positions — `physical.joystick.keypad`
fires confirmation atoms three times (commit mode, commit each digit,
final commit) and only the last one — where the cursor actually empties —
triggers the execution_commit.

### 4.4 Lifecycle events

The interpreter fires these events; subscribers register via `execution.on(kind, cb)`:

| Kind | Payload | Fires when |
|---|---|---|
| `execution_start` | `{ executionId, patternId, startedAt }` | Immediately on `createExecution()`. |
| `execution_commit` | `{ executionId, payload, startedAt, endedAt }` | Accumulator action `commit` runs. |
| `execution_dismiss` | `{ executionId, startedAt, endedAt }` | Accumulator action `discard` runs (dismiss atom matched). |
| `execution_abort` | `{ executionId, reason, startedAt, endedAt }` | A timer expired (`timeout: <path>` or `interval_max: <path>`); a commit_intent landed at the terminal position with required `reads` fields missing (`validation_error: missing [...]`); or the cursor reached an empty state without a commit/discard (`sequence_done_without_commit`). |

Each lifecycle event is also recorded in the log (§5).

### 4.5 Reset

`execution.reset()` ends the current execution (firing `execution_dismiss`
if currently awaiting), mints a fresh `executionId` (unless the caller
pinned one via `options.executionId`), and **clears the log**, resetting
state to "before the first atom event." Each transaction is therefore a
distinct, self-contained execution in `pattern_log_entries`. This replaced
the earlier reuse-the-id / append-to-log behavior, which merged every
keypad/slider/voice response in a session into one execution header and
made `deriveExecutionHeader` over-run windows and undercount executions
(2026-05-23).

Two consequences follow from the synchronous log clear:

- A caller that wants a marker on the **new** execution (e.g. a
  `modality_rejection` after a mid-entry cancel) must emit it *after*
  `reset()`; a pre-reset note is wiped with the log.
- The `execution_dismiss` emitted for the **prior** execution during reset
  is cleared before the persistence flush can run, so an abandoned
  mid-entry transaction persists its `execution_start` + atoms but not its
  terminal dismiss (its header reads `terminalKind: null`). The abandonment
  itself is still captured in the `data_entries` table (`isConfirmed:
  false`), so primary analysis is unaffected; only the `pattern_log`
  execution-header view loses the explicit terminal. Reworking this without
  reintroducing the cross-execution flush merge is tracked as a follow-up.

---

## 5 — The Log

### 5.1 Log entry shape

```ts
type LogEntry =
  | { t: number; kind: 'execution_start';      executionId: string; patternId: string }
  | { t: number; kind: 'execution_commit';     executionId: string; payload: Record<string, unknown>; durationMs: number }
  | { t: number; kind: 'execution_dismiss';    executionId: string; durationMs: number }
  | { t: number; kind: 'execution_abort';      executionId: string; reason: string; durationMs: number }
  | { t: number; kind: 'atom_received';        atom: AtomEvent }
  | { t: number; kind: 'atom_match';           path: string; routedToBoth?: boolean }
  | { t: number; kind: 'atom_no_match';        atom: AtomEvent; expected: string }
  | { t: number; kind: 'accumulator_write';    field: string; op: 'set' | 'append'; value: unknown }
  | { t: number; kind: 'accumulator_action';   action: 'commit' | 'discard'; payload?: Record<string, unknown> }
  | { t: number; kind: 'cursor_advance';       from: string; to: string }
  | { t: number; kind: 'iteration_continue';   completed: number }
  | { t: number; kind: 'iteration_complete';   iterations: number }
  | { t: number; kind: 'iteration_below_min';  completed: number; min: number }
  | { t: number; kind: 'timer_start';          which: 'timeout' | 'interval_max'; durationMs: number; nodePath: string }
  | { t: number; kind: 'timer_fire';           which: 'timeout' | 'interval_max'; nodePath: string }
  | { t: number; kind: 'timer_cancel';         which: 'timeout' | 'interval_max'; nodePath: string }
  | { t: number; kind: 'validation_error';     missing: string[] }
  | { t: number; kind: 'bad_event';            atom: AtomEvent; reason: string }
  | { t: number; kind: 'modality_rejection';   reason: string; details?: Record<string, unknown> }
  | { t: number; kind: 'modality_event';       name:   string; details?: Record<string, unknown> };
```

`path` strings use the `composition/children[N]/...` form established in
the validator's error paths — consistent across tooling.

`modality_rejection` is emitted via `execution.noteRejection(reason, details)`
from a modality plugin when it enforces a UI-layer rule the spec doesn't
model — e.g. a numeric range check on a keypad's ENTER. It records the
rejection in the structural log but does NOT change execution state; the
modality decides the follow-up (typically: `reset()` + re-fire
`target_select` to let the participant retry). Without this, a reset+re-target
chain leaves only `execution_dismiss` plus a downstream `interval_max`
abort visible — and the causal chain back to the rejected input is lost.

`modality_event` is the neutral counterpart, emitted via
`execution.noteEvent(name, details)` for user actions that don't have an
atom counterpart in the pattern but still matter for analysis — e.g.
`voice.ptt` has no `target_select` atom, but the participant still picks
an IAS/ALT/HDG/VS mode at the UI level; the choice is recorded here.
Unlike `modality_rejection`, this is informational, not an error.

### 5.2 Reading a log — `touch.keypad` worked example

User enters ALT 12000 and confirms:

```
[t=0.000s] execution_start    { executionId: 'exec-7f3a', patternId: 'touch.keypad' }
[t=0.000s] cursor_advance     { from: '<start>', to: 'composition/children[0]' }

[t=0.420s] atom_received      { atom: { modality: 'touch', role: 'target_select', mechanism: 'tap', value: 'ALT' } }
[t=0.420s] atom_match         { path: 'composition/children[0]' }
[t=0.420s] accumulator_write  { field: 'target', op: 'set', value: 'ALT' }
[t=0.421s] cursor_advance     { from: 'composition/children[0]', to: 'composition/children[1]' }
[t=0.421s] cursor_advance     { from: 'composition/children[1]', to: 'composition/children[1]/child' }
[t=0.421s] timer_start        { which: 'interval_max', durationMs: 3000, nodePath: 'composition/children[1]' }

[t=0.733s] atom_received      { atom: { modality: 'touch', role: 'value_entry', mechanism: 'tap', value: 1 } }
[t=0.733s] atom_match         { path: 'composition/children[1]/child' }
[t=0.733s] accumulator_write  { field: 'digits', op: 'append', value: 1 }
[t=0.734s] iteration_continue { completed: 1 }
[t=0.734s] timer_cancel       { which: 'interval_max', nodePath: 'composition/children[1]' }
[t=0.734s] timer_start        { which: 'interval_max', durationMs: 3000, nodePath: 'composition/children[1]' }

[t=0.951s] atom_received      { atom: { modality: 'touch', role: 'value_entry', mechanism: 'tap', value: 2 } }
[t=0.951s] atom_match         { path: 'composition/children[1]/child' }
[t=0.951s] accumulator_write  { field: 'digits', op: 'append', value: 2 }
[t=0.952s] iteration_continue { completed: 2 }
... (digits 0, 0, 0 similar entries) ...

[t=2.180s] atom_received      { atom: { modality: 'touch', role: 'confirmation', mechanism: 'tap' } }
[t=2.180s] atom_match         { path: 'composition/children[1]/terminator/children[0]', routedToBoth: true }
[t=2.180s] atom_match         { path: 'composition/children[2]/children[0]', routedToBoth: true }
[t=2.181s] iteration_complete { iterations: 5 }
[t=2.181s] timer_cancel       { which: 'interval_max', nodePath: 'composition/children[1]' }
[t=2.182s] accumulator_action { action: 'commit', payload: { target: 'ALT', digits: [1, 2, 0, 0, 0] } }
[t=2.183s] execution_commit   { executionId: 'exec-7f3a', payload: { target: 'ALT', digits: [1, 2, 0, 0, 0] }, durationMs: 2183 }
```

A reviewer reading this log can verify: the right target was picked, five
digits were entered in the expected order, the iteration terminator
correctly routed to both nodes, the final payload matches what the user
intended, and the whole flow took under 3 s.

### 5.3 Reading a log — `voice.handsfree` worked example

```
[t=0.000s] execution_start    { executionId: 'exec-b922', patternId: 'voice.handsfree' }
[t=0.000s] cursor_advance     { from: '<start>', to: 'composition/children[0]' }

[t=1.230s] atom_received      { atom: { modality: 'voice', role: 'mode_activation', mechanism: 'wake-word' } }
[t=1.230s] atom_match         { path: 'composition/children[0]' }
[t=1.231s] cursor_advance     { from: 'composition/children[0]', to: 'composition/children[1]' }
[t=1.231s] timer_start        { which: 'timeout', durationMs: 8000, nodePath: 'composition/children[1]' }

[t=4.560s] atom_received      { atom: { modality: 'voice', role: 'value_entry', mechanism: 'command-utterance',
                                        value: 10000, meta: { raw: 'set altitude to ten thousand', target: 'ALT' } } }
[t=4.560s] atom_match         { path: 'composition/children[1]' }
[t=4.561s] accumulator_write  { field: 'value', op: 'set', value: 10000 }
[t=4.561s] cursor_advance     { from: 'composition/children[1]', to: 'composition/children[2]' }
[t=4.561s] timer_cancel       { which: 'timeout', nodePath: 'composition/children[1]' }

[t=6.420s] atom_received      { atom: { modality: 'voice', role: 'confirmation', mechanism: 'confirm-utterance' } }
[t=6.420s] atom_match         { path: 'composition/children[2]/children[0]' }
[t=6.421s] accumulator_action { action: 'commit', payload: { value: 10000 } }
[t=6.422s] execution_commit   { executionId: 'exec-b922', payload: { value: 10000 }, durationMs: 6422 }
```

Voice executions are typically *longer* in wall-clock (multi-second
utterances + parser delays) but *fewer events* than touch.keypad's
multi-digit flow. The log captures both equally well.

### 5.4 Reading a log — `physical.joystick.keypad` worked example

The longest pattern in the catalog. Interpreter-only test (no UI in Sprint 002):

```
[t=0.000s] execution_start    { executionId: 'exec-c4d1', patternId: 'physical.joystick.keypad' }

# Open mode selector
[t=0.220s] atom_received      { atom: { modality: 'physical', role: 'mode_activation', mechanism: 'button-press' } }
[t=0.220s] atom_match         { path: 'composition/children[0]' }

# Hat-direction → ALT (dwell 200ms enforced by plugin before dispatch)
[t=0.480s] atom_received      { atom: { modality: 'physical', role: 'target_select', mechanism: 'hat-direction', value: 'ALT' } }
[t=0.480s] atom_match         { path: 'composition/children[1]' }
[t=0.481s] accumulator_write  { field: 'target', op: 'set', value: 'ALT' }

# Button-1 commits mode
[t=0.700s] atom_received      { atom: { modality: 'physical', role: 'confirmation', mechanism: 'button-press' } }
[t=0.700s] atom_match         { path: 'composition/children[2]' }

# Iteration: hat → digit → button-1 × N
[t=0.701s] timer_start        { which: 'interval_max', durationMs: 4000, nodePath: 'composition/children[3]' }
[t=0.940s] atom_received      { atom: { modality: 'physical', role: 'value_entry', mechanism: 'hat-direction', value: 1 } }
[t=0.940s] atom_match         { path: 'composition/children[3]/child/children[0]' }
[t=1.160s] atom_received      { atom: { modality: 'physical', role: 'confirmation', mechanism: 'button-press' } }
[t=1.160s] atom_match         { path: 'composition/children[3]/child/children[1]' }
[t=1.161s] accumulator_write  { field: 'digits', op: 'append', value: 1 }
[t=1.161s] iteration_continue { completed: 1 }
... (digit 2, 0, 0, 0 — three atoms each: hat, button-1, accumulator write) ...

# Hat into confirm/cancel zone — routes to both iteration's terminator AND parent sequence
[t=5.220s] atom_received      { atom: { modality: 'physical', role: 'target_select', mechanism: 'hat-direction', value: 'confirm_zone' } }
[t=5.220s] atom_match         { path: 'composition/children[3]/terminator', routedToBoth: true }
[t=5.220s] atom_match         { path: 'composition/children[4]', routedToBoth: true }
[t=5.221s] iteration_complete { iterations: 5 }

# Button-1 commits
[t=5.460s] atom_received      { atom: { modality: 'physical', role: 'confirmation', mechanism: 'button-press' } }
[t=5.460s] atom_match         { path: 'composition/children[5]/children[0]' }
[t=5.461s] accumulator_action { action: 'commit', payload: { target: 'ALT', digits: [1, 2, 0, 0, 0] } }
[t=5.462s] execution_commit   { executionId: 'exec-c4d1', payload: { target: 'ALT', digits: [1, 2, 0, 0, 0] }, durationMs: 5462 }
```

The atom-count claim from ADR 0011 — `4 + 3·N + 2` for physical-keypad
vs `1 + N + 1` for touch.keypad — is verifiable from the log
(`atom_received` count: 2 + 3·5 + 2 = 19 here, vs touch.keypad's 7).

### 5.5 Where the log lives

- **In memory**, on every `Execution` instance. `execution.log` returns the
  full ordered array.
- **Across executions**, in a session-scoped buffer (Sprint 002 in-memory only).
  The `<ExecutionLogPanel />` component displays the rolling buffer of the
  most recent N entries (default 200, configurable).
- **Persisted** by Sprint 003 to `pattern_executions` (one row per execution
  lifecycle) and a related `pattern_atom_events` table (one row per
  `atom_received`/`atom_match` pair) using exactly this schema.

---

## 6 — The React adapter

### 6.1 `useInterpreter`

```ts
function useInterpreter(pattern: Pattern): {
  state: ExecutionState;
  fireAtom: (event: AtomEvent) => FireResult;
  reset: () => void;
  log: readonly LogEntry[];
  onCommit:  (cb: (payload: unknown) => void) => void;
  onDismiss: (cb: () => void) => void;
  onAbort:   (cb: (reason: string) => void) => void;
};
```

The hook owns a single `Execution` instance for the component's lifetime,
created **lazily on the first interaction** — i.e. the first call to
`fireAtom`, `noteRejection`, or `noteEvent`. Before that first call:

- `state` is a stable stub: `{ phase: 'awaiting', cursor: [], accumulator: {}, startedAt: 0, version: 0 }`.
- `log` is `[]`.
- `executionId` is `''`.
- `reset()` and `clearLog()` are no-ops.
- The wall-clock `tickClock` driver is running but ticks a non-existent
  execution, so no timers can fire.
- Lifecycle subscriptions (`on(kind, cb)`) are queued and wired up to
  the real execution once it's created.

This means a pattern like `touch.slider.multi` (which has a 30 s
sequence-level timeout) won't arm that timeout just because the
participant navigated to the slider page. The timeout arms when the
participant touches the slider — which is the moment the "interaction"
actually starts. Switching modalities mid-session produces a genuinely
fresh log for the new modality; nothing carries over.

After the first interaction, the hook re-renders the consumer when:

- `state.phase` changes
- `state.cursor` changes (top frame in particular — the consumer renders
  different UI depending on what's expected next)
- The log gains an entry (consumers that render the log subscribe; others
  ignore via the React `useSyncExternalStore` selector)

Re-renders are coalesced — a `fireAtom` that triggers cursor +
accumulator + log updates fires once.

#### Mount-relative clock

PFDHost passes `now: host.getTimeElapsed` to `useInterpreter`. The
returned value is **seconds elapsed since PFDHost mounted** — a
wall-clock-derived monotonic timeline independent of the scenario
engine's `engine.timeElapsed`. Two consequences:

- `LogEntry.t` values are small, readable numbers (e.g. `t=2.453s`)
  starting at `0` when the page loads, not Unix epoch seconds.
- `execution_commit.durationMs` measures real wall-clock time, so it
  works the same in sandbox mode (no scenario picked) and during a
  live scenario. The scenario engine's own timeline is still
  available via `host.timeElapsed` and is used unchanged by
  `host.logDataEntry`'s `tConfirm` field.

The clock is **not** scenario-paused-aware — a paused scenario does
not freeze interpreter timers. This was a conscious trade: tying the
interpreter clock to `engine.timeElapsed` makes every sandbox test
collapse to `t=0.000s` (the engine clock only advances while a
scenario is playing), which made the dev panel unusable in the most
common test-gate workflow.

#### Slider drag-start anchoring (multi-slider only)

`touch.slider.multi` has no `target_select` atom and originally fired
`value_entry + confirmation` as a pair on release; both atoms land
within ~1 ms, so `execution_commit.durationMs` measured the gap
between them, not the actual drag duration. The Slider Controls
component now fires `noteEvent('drag_started', { mode, initialValue })`
on the first `onChange` tick — the lazy adapter creates the execution
at that moment, anchoring `startedAt` to first-motion-time. Subsequent
`value_entry + confirmation` on release then yield a `durationMs`
spanning first-drag → release. The `modality_event` entry is visible
in the log as the first row of every multi-slider execution.

### 6.2 Calling `fireAtom` from event handlers

The Controls component dispatches atom events from its existing event
handlers — what changes is the *body* of the handler. Before:

```tsx
const handleKeyPress = (key: string) => {
  if (!activeMode) return;
  if (key === 'ENT') {
    /* ... lots of state-machine bookkeeping ... */
    host.setTarget(...);
    host.logDataEntry(...);
    return;
  }
  /* ... digit accumulation ... */
};
```

After:

```tsx
const interp = useInterpreter(modality.spec);

const handleKeyPress = (key: string) => {
  if (key === 'ENT') {
    interp.fireAtom({ modality: 'touch', role: 'confirmation', mechanism: 'tap' });
  } else if (key === 'CLR') {
    interp.fireAtom({ modality: 'touch', role: 'dismiss', mechanism: 'tap' });
  } else {
    interp.fireAtom({ modality: 'touch', role: 'value_entry', mechanism: 'tap', value: Number(key) });
  }
};

// onCommit wires the interpreter's lifecycle event to the side effects
useEffect(() => interp.onCommit(payload => {
  host.setTarget(payload.target, valueFromDigits(payload.digits));
  host.logDataEntry({ /* derive from interpreter state */ });
}), [interp, host]);
```

The state machine moves into the interpreter. The Controls component
becomes UI + dispatch + side-effects-on-commit.

### 6.3 Direct modality — special case

`touch.gesture.tape` uses tape pointer events instead of buttons. The
contract doesn't change — the modality plugin still calls `fireAtom` —
but the calls happen inside the tape handlers wired through
`host.registerTapeHandlers`, not inside a panel click handler.

The interpreter doesn't care about source. The DirectControls migration
in Ticket 03 will register a tape handler that translates pointer-up on
the target tape into a `target_select` atom event, and pointer-up after
a meaningful drag into a `value_entry` atom event.

---

## 7 — Testing patterns

### 7.1 Scripted-play tests

The canonical interpreter test: replay a sequence of `fireAtom` calls,
assert against the final state + log.

```ts
import { createExecution } from '@/spec/interpreter/execution';
import { TOUCH_KEYPAD } from '@/spec/patterns';

it('touch.keypad commits ALT 12000 after 5 digit taps + confirm', () => {
  const exec = createExecution(TOUCH_KEYPAD, { now: () => 0 });
  const commits: unknown[] = [];
  exec.on('execution_commit', e => commits.push(e.payload));

  exec.fireAtom({ modality: 'touch', role: 'target_select', mechanism: 'tap', value: 'ALT' });
  for (const d of [1, 2, 0, 0, 0]) {
    exec.fireAtom({ modality: 'touch', role: 'value_entry', mechanism: 'tap', value: d });
  }
  exec.fireAtom({ modality: 'touch', role: 'confirmation', mechanism: 'tap' });

  expect(commits).toEqual([{ target: 'ALT', digits: [1, 2, 0, 0, 0] }]);
  expect(exec.state.phase).toBe('committed');
});
```

### 7.2 Behaviour-parity tests

Before migrating a `Controls` component to the interpreter, write tests
that capture the existing hand-written behaviour through the same
interface. After the migration, the tests still pass:

```ts
it('switching mode mid-entry abandons the in-progress entry', () => {
  // Before-migration: this exercises KeypadControls' handleModeSelect
  // After-migration: this exercises the interpreter's handling of a
  // target_select atom inside an iteration.
  // The test code is identical; only the implementation differs.
});
```

This is the de-risking mechanism for the bulk Ticket 03 migration.

### 7.3 Timing tests

Sim-time is injected via the `now` callback at execution creation. Tests
advance time explicitly:

```ts
let t = 0;
const exec = createExecution(TOUCH_KEYPAD, { now: () => t });

exec.fireAtom({ modality: 'touch', role: 'target_select', mechanism: 'tap', value: 'ALT' });
t = 4.0;   // exceed interval_max of 3 s
exec.tickClock();   // explicit re-evaluation; in production a timer fires this

expect(exec.state.phase).toBe('aborted');
```

---

## 8 — What's deferred

| Item | Where | When |
|---|---|---|
| `parallel`, `fusion` operators | This module | When a real pattern uses them. Validator + spec already accept them; only the interpreter stubs need implementing. |
| Abort-policy consultation (`commit_partial`) | `execution.ts` | All ten patterns in the current catalog declare `discard` for every abort outcome, so the runtime hardcodes `discard` at every abort site. |
| Continuous-pattern interpreter | Out of scope | Continuous patterns are simulator-driven; `useLogPersistence` emits 2-row execution windows into `pattern_log_entries` (ADR 0008). |
| *Shipped since Sprint 002:* persistence & joystick keypad | `useLogPersistence.ts`, `JoystickKeypadControls.tsx` | Structured logs persist to SQLite `pattern_log_entries` (ADR 0022), and `physical.joystick.keypad` has full hat-switch/button UI + calibration. |

---

## 9 — References

- [ADR 0005 — Interpreter design](../../adr/0005-interpreter-design.md) — the
  architectural decision this contract operationalises.
- [docs/spec-language.md](spec-language.md) — Sprint 001's spec-language
  summary. The structural vocabulary the interpreter consumes.
- v2.1 ADR 0012 §"Modality plugin contract" — the description this
  module implements.
- v2.1 ADR 0013 §"Concurrency contract" — relevant for Sprint 003's
  per-pattern interference metrics, which consume the log defined here.
