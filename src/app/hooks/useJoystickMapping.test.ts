/**
 * Tests for the code-backed joystick mapping hook. The config file is the
 * persistent source of truth; runtime writes are session-scoped overrides.
 */

import { renderHook, act } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { JOYSTICK_MAPPING } from '../config/joystickMapping';
import {
  __resetJoystickMappingForTests,
  useJoystickMapping,
  type JoystickMapping,
} from './useJoystickMapping';

function exampleMapping(overrides: Partial<JoystickMapping> = {}): JoystickMapping {
  return {
    controllerId:  'Test Controller',
    capturedAt:    '2026-05-21T00:00:00.000Z',
    activateIndex: 0,
    focusIndex:    2,
    hat:           { kind: 'buttons', up: 12, down: 13, left: 14, right: 15 },
    ...overrides,
  };
}

describe('useJoystickMapping', () => {
  beforeEach(() => {
    __resetJoystickMappingForTests();
    localStorage.clear();
  });

  it('returns the code-backed config mapping by default', () => {
    const { result } = renderHook(() => useJoystickMapping());
    expect(result.current.mapping).toEqual(JOYSTICK_MAPPING);
  });

  it('applies a saved mapping as a session-scoped override', () => {
    const { result } = renderHook(() => useJoystickMapping());
    const next = exampleMapping({ activateIndex: 7 });

    act(() => result.current.setMapping(next));

    expect(result.current.mapping).toEqual(next);
    expect(localStorage.length).toBe(0);
  });

  it('clears the session override when setMapping(null) is called', () => {
    const { result } = renderHook(() => useJoystickMapping());

    act(() => result.current.setMapping(exampleMapping()));
    expect(result.current.mapping).not.toEqual(JOYSTICK_MAPPING);

    act(() => result.current.setMapping(null));

    expect(result.current.mapping).toEqual(JOYSTICK_MAPPING);
  });

  it('propagates session override writes across hook instances', () => {
    const a = renderHook(() => useJoystickMapping());
    const b = renderHook(() => useJoystickMapping());
    const next = exampleMapping({ controllerId: 'Stick X' });

    expect(a.result.current.mapping).toEqual(JOYSTICK_MAPPING);
    expect(b.result.current.mapping).toEqual(JOYSTICK_MAPPING);

    act(() => a.result.current.setMapping(next));

    expect(a.result.current.mapping).toEqual(next);
    expect(b.result.current.mapping).toEqual(next);
  });

  it('propagates clearing the session override across hook instances', () => {
    const a = renderHook(() => useJoystickMapping());
    const b = renderHook(() => useJoystickMapping());

    act(() => a.result.current.setMapping(exampleMapping({ controllerId: 'Stick X' })));
    act(() => b.result.current.setMapping(null));

    expect(a.result.current.mapping).toEqual(JOYSTICK_MAPPING);
    expect(b.result.current.mapping).toEqual(JOYSTICK_MAPPING);
  });

  it('keeps axis-style hat mappings intact in the session override', () => {
    const axisHat: JoystickMapping = exampleMapping({
      hat: {
        kind:  'axis',
        up:    { axisIndex: 9, value: -1.0 },
        down:  { axisIndex: 9, value: 0.43 },
        left:  { axisIndex: 9, value: -0.43 },
        right: { axisIndex: 9, value: 1.0 },
      },
    });
    const { result } = renderHook(() => useJoystickMapping());

    act(() => result.current.setMapping(axisHat));

    expect(result.current.mapping?.hat.kind).toBe('axis');
    if (result.current.mapping?.hat.kind === 'axis') {
      expect(result.current.mapping.hat.up.value).toBe(-1.0);
      expect(result.current.mapping.hat.right.axisIndex).toBe(9);
    }
  });

  it('restores a session override from the HMR window stash at module init', async () => {
    const next = exampleMapping({ controllerId: 'Hot Reload Stick' });
    window.__flidisJoystickMappingSessionOverride = next;

    vi.resetModules();
    const reloaded = await import('./useJoystickMapping');
    const { result, unmount } = renderHook(() => reloaded.useJoystickMapping());

    expect(result.current.mapping).toEqual(next);

    unmount();
    reloaded.__resetJoystickMappingForTests();
  });
});
