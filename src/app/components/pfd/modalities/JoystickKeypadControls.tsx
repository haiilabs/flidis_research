/**
 * JoystickKeypadControls — renders the same on-screen keypad as
 * `touch.keypad` but persists executions under
 * `physical.joystick.keypad` and drives the keypad UI from a
 * captured gamepad mapping.
 *
 * Calibration is a portal-mounted dialog (post-2026-05-21):
 *   - First-run (no mapping in storage) → dialog auto-opens over the
 *     keypad panel so the participant can capture the mapping.
 *   - Anytime → "Reconfigure controller" footer button re-opens the
 *     dialog.
 *
 * The navigation hook is disabled while the dialog is open so the
 * wizard's own gamepad polling isn't competing with the nav layer.
 */

import React, { useEffect, useRef, useState } from 'react';
import { Settings2 } from 'lucide-react';
import type { ModalityProps } from '../PFDHost';
import { JOYSTICK_KEYPAD_STRATEGY } from '../../../spec/interpreter';
import { KeypadControls } from './KeypadControls';
import { PHYSICAL_JOYSTICK_KEYPAD } from '../../../spec/patterns';
import { useJoystickMapping } from '../../../hooks/useJoystickMapping';
import { useJoystickKeypadNavigation } from '../../../hooks/useJoystickKeypadNavigation';
import { JoystickCalibrationDialog } from '../../joystick/JoystickCalibrationDialog';

export const JoystickKeypadControls: React.FC<ModalityProps> = ({ host }) => {
  const { mapping } = useJoystickMapping();
  const [dialogOpen, setDialogOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement | null>(null);

  // Auto-open the dialog on first visit if no mapping has been saved.
  useEffect(() => {
    if (!mapping) setDialogOpen(true);
  }, [mapping]);

  // Navigation: gated on mapping present AND dialog closed.
  useJoystickKeypadNavigation({
    mapping,
    containerRef: panelRef,
    enabled: !!mapping && !dialogOpen,
  });

  return (
    <div ref={panelRef} className="contents">
      <KeypadControls
        host={host}
        pattern={PHYSICAL_JOYSTICK_KEYPAD}
        atomStrategy={JOYSTICK_KEYPAD_STRATEGY}
        // Joystick modality: entry must come from the hat + select, never a stray
        // touch tap on the on-screen keys (which silently mis-attributed a
        // joystick trial to touch in a pilot). The nav hook selects via a
        // programmatic click, so hat entry is unaffected.
        pointerInputDisabled
      />

      <div className="px-4 pb-3 border-t border-fds-border-subtle bg-fds-surface-card">
        <button
          type="button"
          onClick={() => setDialogOpen(true)}
          className="mt-2 flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-fds-text-muted hover:text-fds-text transition-colors"
        >
          <Settings2 className="w-3 h-3" />
          {mapping ? 'Reconfigure controller' : 'Configure controller'}
        </button>
      </div>

      <JoystickCalibrationDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
      />
    </div>
  );
};
