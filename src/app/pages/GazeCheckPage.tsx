/**
 * Standalone webcam-gaze setup & check (WebGazer). Lets a researcher verify the
 * camera, run the 9-point calibration, and see live gaze + a calibration-quality
 * readout — independently of a full session.
 *
 * NOTE (two-screen studies): WebGazer is a per-window singleton, so a calibration
 * done HERE applies to THIS window. When the participant sits at a separate window
 * (the launched participant tab), calibrate inside THAT window — its gaze overlay
 * renders the same calibrator. This page is the single-window / operator-camera
 * harness. The shared flow lives in `components/gaze/GazeCalibrator`.
 *
 * Privacy: the webcam video never leaves the browser; only gaze coordinates used.
 */

import React from 'react';
import { GazeCalibrator } from '../components/gaze/GazeCalibrator';

export const GazeCheckPage: React.FC = () => (
  <div className="p-6 space-y-3">
    <h1 className="text-lg font-bold text-fds-text mb-2">Gaze check (WebGazer)</h1>
    <p className="text-xs text-fds-text-muted max-w-2xl mb-4">
      Calibrate and verify webcam gaze tracking. The webcam video stays in your browser — only gaze
      coordinates are used. Sit ~50–70 cm from the screen in even, front lighting; a 720p webcam is fine.
      For a two-screen study, calibrate inside the participant window instead (it runs the same check).
    </p>
    <GazeCalibrator />
  </div>
);
