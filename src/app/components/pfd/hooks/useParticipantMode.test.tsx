import { afterEach, describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useParticipantMode, readParticipantMode } from './useParticipantMode';

const KEY = 'flidis.participantMode';

afterEach(() => { window.localStorage.clear(); });

describe('useParticipantMode', () => {
  it('defaults to dev mode (false) when nothing is stored', () => {
    const { result } = renderHook(() => useParticipantMode());
    expect(result.current[0]).toBe(false);
  });

  it('toggles to participant mode and persists true', () => {
    const { result } = renderHook(() => useParticipantMode());
    act(() => { result.current[1](); });
    expect(result.current[0]).toBe(true);
    expect(window.localStorage.getItem(KEY)).toBe('true');
  });

  it('initialises from a stored true value', () => {
    window.localStorage.setItem(KEY, 'true');
    const { result } = renderHook(() => useParticipantMode());
    expect(result.current[0]).toBe(true);
    expect(readParticipantMode()).toBe(true);
  });

  it('toggles back to dev mode and persists false', () => {
    window.localStorage.setItem(KEY, 'true');
    const { result } = renderHook(() => useParticipantMode());
    act(() => { result.current[1](); });
    expect(result.current[0]).toBe(false);
    expect(window.localStorage.getItem(KEY)).toBe('false');
  });
});
