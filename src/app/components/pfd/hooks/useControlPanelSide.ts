/**
 * Control-panel side (left ↔ right) for the simulator split layout. Persisted in
 * localStorage so it survives reloads and applies across every trial of a
 * participant's run.
 *
 * Why: the control panel occludes part of the PFD on its side. When the
 * non-dominant hand does the data entry (e.g. a right-handed participant flying
 * the stick with the right hand and entering values with the left), the panel
 * should sit on that hand's side so the reaching arm doesn't cross over and hide
 * the attitude indicator. Default 'right' preserves the legacy layout.
 */
import { useCallback, useState } from 'react';

export type ControlPanelSide = 'left' | 'right';

const STORAGE_KEY = 'flidis.controlPanelSide';

export function readControlPanelSide(): ControlPanelSide {
  if (typeof window === 'undefined') return 'right';
  try { return window.localStorage.getItem(STORAGE_KEY) === 'left' ? 'left' : 'right'; } catch { return 'right'; }
}

/** `[side, toggle]`. Defaults to 'right' (legacy layout). */
export function useControlPanelSide(): [ControlPanelSide, () => void] {
  const [side, setSide] = useState<ControlPanelSide>(readControlPanelSide);
  const toggle = useCallback(() => {
    setSide(prev => {
      const next: ControlPanelSide = prev === 'right' ? 'left' : 'right';
      if (typeof window !== 'undefined') {
        try { window.localStorage.setItem(STORAGE_KEY, next); } catch { /* storage off — keep in-memory */ }
      }
      return next;
    });
  }, []);
  return [side, toggle];
}
