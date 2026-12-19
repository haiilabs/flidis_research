# From Keypad Tap to Wickens Attribution

This walkthrough follows one secondary-task interaction through the v2.2 stack. The example session runs the 80 s regulator primary task and shows one IAS callout at `t=20`. The participant responds with `touch.keypad`.

## 1. Scenario opens the task window

The scenario engine owns the session clock and primary-task lifecycle. At `t=0`, it starts the regulator and shows the PFD task. At `t=20`, it sets the current instruction/callout, for example "Set IAS 145". The PFD host has already created a DB session on Start, so every later event shares one `sessionId`.

The regulator is not interpreted as a transaction. Its continuous execution is emitted as a primary-task window: start when the running window opens, commit when the window closes with the tracking summary payload. Tracking samples are logged during the window and later feed time-weighted RMSE, stick RMS, and derive-on-read CCF/DRR spectral metrics (ADR 0023).

## 2. UI action becomes an atom event

The participant taps the IAS mode button. `KeypadControls` does not tell the interpreter "button IAS was clicked" as a UI concept. It asks the keypad strategy for the atom events represented by that click:

```ts
TOUCH_KEYPAD_STRATEGY.modeSelect('IAS')
```

That produces:

```ts
{ modality: 'touch', role: 'target_select', mechanism: 'tap', value: 'IAS' }
```

The same keypad UI can run under `physical.joystick.keypad`; that strategy expands one UI intent into the longer physical sequence of button and hat atoms. This is why the strategy module is keypad-scoped: it maps keypad UI intents, not every possible interaction lifecycle.

## 3. Interpreter advances the pattern

The interpreter receives the atom event through `fireAtom`. It compares the event with the current node in the `touch.keypad` composition tree:

1. `target_select`
2. one to six `value_entry` digit taps
3. `confirmation` or `dismiss`

The IAS atom matches the first node, so the cursor advances and the accumulator writes `target = 'IAS'`. Each digit tap appends to `digits`. When the participant taps ENT, the `confirmation` atom matches the trailing choice, the accumulator reads `target` and `digits`, and the interpreter emits an `execution_commit` lifecycle event with the committed payload.

At every step, the interpreter also appends structured log rows: atom matched, cursor advanced, accumulator write, execution start, execution commit, or execution abort. The participant window does not show this execution log, but the rows still exist as the analysis source.

## 4. `useLogPersistence` persists the execution

`PFDHost` delegates log flushing to `useLogPersistence`, which drains interpreter lifecycle rows through the `DB` boundary into the local SQLite database (`pattern_log_entries`; IndexedDB is used only in Vitest test mode). Transactional executions become grouped rows keyed by `executionId`, `patternId`, `sessionId`, and session-relative time. The committed IAS value also flows to the host target setter so the PFD state updates.

If the participant abandons the run or the host unmounts mid-session, the session finalisation path records that outcome. If the page dies before finalisation resolves, startup orphan recovery marks unfinished sessions later.

## 5. Results reconstruct the run

The `/results` index starts from participant and session context. It reads sessions first, then joins pattern log rows by `sessionId`. The session drilldown shows the chronological execution timeline. Opening an execution detail modal reveals the same interpreter rows that came from the keypad transaction.

For this example, the session contains a continuous regulator window and a transactional `touch.keypad` execution whose time interval overlaps the regulator window.

## 6. Wickens attribution links primary and secondary work

The attribution layer joins continuous primary executions with overlapping secondary transactional executions inside the same session. The regulator window provides the primary interval. The keypad execution provides the secondary interval. Their overlap becomes an attribution link.

The pattern catalog supplies the derived channel-load dimensions (`deriveAtomChannelLoad`, ADR 0027). For `touch.keypad`, input loads tactile response, visual-focal perception, and spatial cognition; feedback loads visual-focal plus spatial-auditory perception for the deliberate tap/commit cues. The regulator contributes its own continuous-control load. Results can therefore compare observed primary-task degradation (`RMSE_Δ`, `DRR`, `CCF`) during overlapping secondary work against the structural resource interference implied by the pattern specs.

That is the core v2.2 loop: scenario instruction, atom-level execution, durable logs, participant/session review, and Wickens-grounded attribution all describe the same interaction from different distances.
