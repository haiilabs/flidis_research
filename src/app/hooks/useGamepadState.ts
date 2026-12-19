/**
 * useGamepadState — poll the active gamepad at ~60Hz and expose the
 * latest snapshot as React state. Used by the calibration wizard's
 * live inspector so the user can see exactly which buttons / axes
 * are changing while they press inputs (the "the wizard isn't
 * capturing — but my Windows joystick properties IS showing input"
 * diagnostic case).
 *
 * Returns `null` while no controller is connected.
 */

import { useEffect, useState } from 'react';
import { readActiveGamepad, type GamepadSnapshot } from '../utils/gamepadCapture';

export function useGamepadState(): GamepadSnapshot | null {
  const [snapshot, setSnapshot] = useState<GamepadSnapshot | null>(null);

  useEffect(() => {
    let raf = 0;
    const tick = (): void => {
      const fresh = readActiveGamepad();
      // Only re-render when the displayed shape changes meaningfully —
      // every rAF call would otherwise re-set state at 60Hz and burn
      // frames on every consumer. Cheap shallow compare on length +
      // each button + each axis value (rounded to 2 decimal places).
      setSnapshot(prev => {
        if (!fresh) return null;
        if (!prev) return fresh;
        if (prev.id !== fresh.id) return fresh;
        if (prev.buttons.length !== fresh.buttons.length) return fresh;
        if (prev.axes.length    !== fresh.axes.length)    return fresh;
        for (let i = 0; i < fresh.buttons.length; i++) {
          if (prev.buttons[i] !== fresh.buttons[i]) return fresh;
        }
        for (let i = 0; i < fresh.axes.length; i++) {
          if (Math.abs((prev.axes[i] ?? 0) - fresh.axes[i]) > 0.005) return fresh;
        }
        return prev;
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  return snapshot;
}
