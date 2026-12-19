/**
 * `useInterpreter` — the React adapter — needs only a light test layer.
 * The interpreter's behaviour is covered exhaustively by execution.test.ts;
 * here we check the adapter's contract:
 *
 *   1. Snapshot updates trigger re-renders (state.version + log.length).
 *   2. Lifecycle subscription (`on`) reaches the consumer's useEffect.
 *   3. `markIncomplete` closes the live execution (task-boundary janitor).
 *
 * The Keypad migration behaviour-parity tests live in KeypadControls.test.tsx.
 */

import React from 'react';
import { describe, expect, it } from 'vitest';
import { act, renderHook, render } from '@testing-library/react';

import { useInterpreter } from './react';
import { TOUCH_KEYPAD } from '../patterns';

describe('useInterpreter', () => {
  it('starts in a stub state and re-renders on the first fireAtom (lazy creation)', () => {
    const { result } = renderHook(() => useInterpreter(TOUCH_KEYPAD));

    // Pre-interaction: the hook returns a stub. No execution exists yet,
    // so there's no cursor, no execution_start log entry, no executionId.
    expect(result.current.state.phase).toBe('awaiting');
    expect(result.current.state.cursor.length).toBe(0);
    expect(result.current.log.length).toBe(0);
    expect(result.current.executionId).toBe('');

    act(() => {
      result.current.fireAtom({
        modality: 'touch', role: 'target_select', mechanism: 'tap', value: 'ALT',
      });
    });

    // First fireAtom creates the execution. The log now has
    // execution_start + cursor_advance + the atom's entries.
    expect(result.current.state.version).toBeGreaterThan(0);
    expect(result.current.log.length).toBeGreaterThan(0);
    expect(result.current.executionId).not.toBe('');
  });

  it('drives the full keypad sequence end-to-end with a synchronous onCommit', () => {
    const { result } = renderHook(() => useInterpreter(TOUCH_KEYPAD));

    const committed: Record<string, unknown>[] = [];
    act(() => {
      result.current.on('execution_commit', e => {
        if (e.kind === 'execution_commit') committed.push(e.payload);
      });
    });

    act(() => {
      result.current.fireAtom({ modality: 'touch', role: 'target_select', mechanism: 'tap', value: 'ALT' });
      for (const d of [1, 2, 0, 0, 0]) {
        result.current.fireAtom({ modality: 'touch', role: 'value_entry', mechanism: 'tap', value: d });
      }
      result.current.fireAtom({ modality: 'touch', role: 'confirmation', mechanism: 'tap' });
    });

    expect(result.current.state.phase).toBe('committed');
    expect(committed).toEqual([{ target: 'ALT', digits: [1, 2, 0, 0, 0] }]);
  });

  it('reset() returns the execution to awaiting and re-runs descend', () => {
    const { result } = renderHook(() => useInterpreter(TOUCH_KEYPAD));

    act(() => {
      result.current.fireAtom({ modality: 'touch', role: 'target_select', mechanism: 'tap', value: 'ALT' });
      result.current.fireAtom({ modality: 'touch', role: 'value_entry', mechanism: 'tap', value: 7 });
    });
    expect(result.current.state.accumulator.digits).toEqual([7]);

    act(() => result.current.reset());
    expect(result.current.state.phase).toBe('awaiting');
    expect(result.current.state.accumulator).toEqual({});
  });

  it('exposes markIncomplete that closes the live execution', () => {
    const { result } = renderHook(() => useInterpreter(TOUCH_KEYPAD, { now: () => 0 }));
    act(() => { result.current.fireAtom({ modality: 'touch', role: 'target_select', mechanism: 'tap', t: 0 }); });
    act(() => { result.current.markIncomplete(3); });
    expect(result.current.state.phase).toBe('incomplete');
  });

  it('markIncomplete is a no-op before the first interaction', () => {
    const { result } = renderHook(() => useInterpreter(TOUCH_KEYPAD, { now: () => 0 }));
    act(() => { result.current.markIncomplete(1); });
    expect(result.current.state.phase).toBe('awaiting'); // still the stub
  });

  it('re-renders consumers via useSyncExternalStore on every mutation', () => {
    let renderCount = 0;

    const Probe: React.FC = () => {
      renderCount += 1;
      const interp = useInterpreter(TOUCH_KEYPAD);
      return (
        <div>
          <span data-testid="phase">{interp.state.phase}</span>
          <button
            data-testid="fire"
            onClick={() =>
              interp.fireAtom({
                modality: 'touch', role: 'target_select', mechanism: 'tap', value: 'ALT',
              })
            }
          >fire</button>
        </div>
      );
    };

    const { getByTestId } = render(<Probe />);
    const initialRenders = renderCount;

    act(() => {
      getByTestId('fire').click();
    });

    expect(renderCount).toBeGreaterThan(initialRenders);
    expect(getByTestId('phase').textContent).toBe('awaiting');
  });
});
