import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useBenchTelemetry } from './useBenchTelemetry';

const KEY = 'flidis.benchTelemetry';

afterEach(() => { window.localStorage.clear(); });

describe('useBenchTelemetry', () => {
  it('is off by default when nothing is stored', () => {
    const { result } = renderHook(() => useBenchTelemetry());
    expect(result.current.benchTelemetryOn).toBe(false);
  });

  it('is on when localStorage holds "on"', () => {
    window.localStorage.setItem(KEY, 'on');
    const { result } = renderHook(() => useBenchTelemetry());
    expect(result.current.benchTelemetryOn).toBe(true);
  });

  it('is off for any other stored value', () => {
    window.localStorage.setItem(KEY, 'true');
    const { result } = renderHook(() => useBenchTelemetry());
    expect(result.current.benchTelemetryOn).toBe(false);
  });

  it('is off (not throwing) when localStorage access throws', () => {
    const spy = vi.spyOn(window.localStorage.__proto__, 'getItem').mockImplementation(() => {
      throw new Error('storage disabled');
    });
    const { result } = renderHook(() => useBenchTelemetry());
    expect(result.current.benchTelemetryOn).toBe(false);
    spy.mockRestore();
  });
});
