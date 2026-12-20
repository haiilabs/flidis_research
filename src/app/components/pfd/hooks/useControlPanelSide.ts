/**
 * Control-panel side (left ↔ right) for the simulator split layout. Persisted in
 * localStorage so it survives reloads and applies across every trial of a
 * participant's run.
 *
 * Why: the control panel sits beside the PFD. Most participants fly the stick
 * with their right hand and enter data with their left hand; placing the panel
 * on the left by default keeps the reaching arm from crossing over the attitude
 * indicator and the screen-mounted eye tracker, while remaining one-click
 * switchable to the right for left-handed operators.
 */
import { useCallback, useState } from 'react';

export type ControlPanelSide = 'left' | 'right';

const STORAGE_KEY = 'flidis.controlPanelSide';

export function readControlPanelSide(): ControlPanelSide {
  if (typeof window === 'undefined') return 'left';
  try { return window.localStorage.getItem(STORAGE_KEY) === 'right' ? 'right' : 'left'; } catch { return 'left'; }
}

/** `[side, toggle]`. Defaults to 'left' (right-handed stick / left-hand data entry). */
export function useControlPanelSide(): [ControlPanelSide, () => void] {
  const [side, setSide] = useState<ControlPanelSide>(readControlPanelSide);
  const toggle = useCallback(() => {
    setSide(prev => {
      const next: ControlPanelSide = prev === 'left' ? 'right' : 'left';
      if (typeof window !== 'undefined') {
        try { window.localStorage.setItem(STORAGE_KEY, next); } catch { /* storage off — keep in-memory */ }
      }
      return next;
    });
  }, []);
  return [side, toggle];
}
