/**
 * JoystickCalibrationDialog — portal-mounted modal wrapper around the
 * calibration wizard. Used by:
 *
 *   - JoystickKeypadControls' first-run path (no mapping yet)
 *   - The "Reconfigure controller" button in the joystick modality
 *
 * Implemented as a React portal to `document.body` so the dialog sits
 * above the modality panel + the PFD viewport instead of getting
 * clipped by the panel's overflow. Backdrop dim + click-outside-to-
 * close. Escape closes too.
 */

import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { type JoystickMapping } from '../../hooks/useJoystickMapping';
import { JoystickCalibrationWizard } from './JoystickCalibrationWizard';

interface Props {
  open:    boolean;
  onClose: () => void;
  onSaved?: (mapping: JoystickMapping) => void;
}

export const JoystickCalibrationDialog: React.FC<Props> = ({ open, onClose, onSaved }) => {
  // Escape closes the dialog regardless of focus.
  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [open, onClose]);

  if (!open) return null;
  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Joystick calibration"
    >
      <div
        className="max-w-xl w-full max-h-[90vh] overflow-y-auto"
        onClick={e => e.stopPropagation()}
      >
        <JoystickCalibrationWizard
          onClose={onClose}
          onSaved={mapping => {
            onSaved?.(mapping);
            // Stay open on the "saved" step so the user sees the
            // confirmation; the explicit Close button (or click-outside)
            // dismisses.
          }}
        />
      </div>
    </div>,
    document.body,
  );
};
