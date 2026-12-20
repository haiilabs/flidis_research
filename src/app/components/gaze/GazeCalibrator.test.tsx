/**
 * GazeCalibrator — Tobii-first + unreachable dialog (Task 4b-6)
 *
 * Mocking mechanics note: vi.spyOn on a namespace import (import * as X from …)
 * does NOT reliably rebind the live ESM exports that the component already holds
 * via its own import. We therefore use vi.mock() factories at the top level so
 * Vitest hoists the mock BEFORE the module graph is resolved, ensuring the
 * component sees the mocked implementations from the very first render.
 * The assertion content is identical to the spec — only the interception
 * mechanism (factory mock vs. spyOn) was adapted.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { GazeCalibrator } from './GazeCalibrator';

// ── Module-level mocks (hoisted before imports are resolved) ──────────────────

vi.mock('../../utils/gaze/gazeAdapter', () => ({
  isGazeSupported: vi.fn(() => true),
  isWebcamGazeSupported: vi.fn(() => true),
  startGaze:       vi.fn(() => Promise.resolve()),
  stopGaze:        vi.fn(),
  setGazeSink:     vi.fn(),
  getGazeSink:     vi.fn(() => null),
  validateGaze:    vi.fn(() => ({ errorPx: 0, errorFrac: 0, rating: 'excellent', pass: true, perPoint: [] })),
  recordCalibrationPoint: vi.fn(),
  getActiveAdapter: vi.fn(() => ({ trains: false })),
}));

vi.mock('../../utils/gaze/dwellValidation', () => ({
  DEFAULT_DWELL_TIMING: { settleMs: 0, collectMs: 0 },
  runDwellValidation: vi.fn(async () => [{ target: { x: 0, y: 0 }, samples: [{ x: 0, y: 0 }] }]),
}));

vi.mock('../../utils/gaze/gazeSource', () => ({
  selectTobii:     vi.fn(() => ({})),
  selectWebcam:    vi.fn(),
  getGazeStatus:   vi.fn(() => ({ source: 'tobii', health: 'connecting' })),
  setGazeHealth:   vi.fn(),
  resetGazeStatus: vi.fn(),
}));

// Pull references AFTER the mock factories are in place so we can configure
// return-value / implementation per test.
import * as facade from '../../utils/gaze/gazeAdapter';
import * as source from '../../utils/gaze/gazeSource';
import * as dwell from '../../utils/gaze/dwellValidation';

// ── Helpers ───────────────────────────────────────────────────────────────────

/** Reset all mocks to their default (passing) implementations before each test. */
function resetMocks() {
  vi.mocked(facade.isGazeSupported).mockReturnValue(true);
  vi.mocked(facade.isWebcamGazeSupported).mockReturnValue(true);
  vi.mocked(facade.startGaze).mockResolvedValue(undefined);
  vi.mocked(facade.setGazeSink).mockImplementation(() => {});
  vi.mocked(facade.getGazeSink).mockReturnValue(null);
  vi.mocked(source.selectTobii).mockReturnValue({} as never);
  vi.mocked(source.selectWebcam).mockImplementation(() => {});
  vi.mocked(source.getGazeStatus).mockReturnValue({ source: 'tobii', health: 'connecting' });
  vi.mocked(source.setGazeHealth).mockImplementation(() => {});
  vi.mocked(source.resetGazeStatus).mockImplementation(() => {});
  vi.mocked(facade.getActiveAdapter).mockReturnValue({ trains: false } as never);
  vi.mocked(dwell.runDwellValidation).mockResolvedValue([{ target: { x: 0, y: 0 }, samples: [{ x: 0, y: 0 }] }]);
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  // Restore module-level mocks so the next test's beforeEach starts clean.
  resetMocks();
});

beforeEach(() => {
  resetMocks();
});

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('GazeCalibrator Tobii-first flow', () => {
  it('shows the device-unreachable dialog when the Tobii start fails', async () => {
    vi.mocked(source.getGazeStatus).mockReturnValue({ source: 'tobii', health: 'connecting' });
    vi.mocked(facade.startGaze).mockRejectedValue({ code: 'connect_failed', message: 'x' });

    render(<GazeCalibrator />);
    fireEvent.click(screen.getByRole('button', { name: /start eye tracking/i }));

    await waitFor(() => expect(screen.getByText(/unreachable or not connected/i)).toBeTruthy());
    expect(screen.getByRole('button', { name: /retry/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /use webcam/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /cancel/i })).toBeTruthy();
  });

  it('Use webcam switches the source and retries', async () => {
    vi.mocked(source.getGazeStatus).mockReturnValue({ source: 'tobii', health: 'connecting' });
    const startGaze = vi.mocked(facade.startGaze).mockRejectedValue({ code: 'connect_failed', message: 'x' });

    render(<GazeCalibrator />);
    fireEvent.click(screen.getByRole('button', { name: /start eye tracking/i }));
    await waitFor(() => screen.getByText(/unreachable/i));
    fireEvent.click(screen.getByRole('button', { name: /use webcam/i }));

    expect(vi.mocked(source.selectWebcam)).toHaveBeenCalled();
    await waitFor(() => expect(startGaze).toHaveBeenCalledTimes(2));
  });

  it('attempts Tobii (not a webcam dead-end) when webgazer/getUserMedia is unsupported', () => {
    // Insecure-origin LAN: navigator.mediaDevices undefined → webcam unsupported.
    // A Tobii-primary instrument must still reach Tobii, not show a dead-end.
    vi.mocked(facade.isWebcamGazeSupported).mockReturnValue(false);

    render(<GazeCalibrator />);

    // The old behaviour returned a "no webcam access" message and never tried Tobii.
    expect(screen.queryByText(/no webcam access/i)).toBeNull();
    // Tobii is selected on mount; the idle "Start eye tracking" entry is reachable.
    expect(vi.mocked(source.selectTobii)).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /start eye tracking/i })).toBeTruthy();
  });

  it('hides the "Use webcam instead" fallback when webcam is unsupported', async () => {
    vi.mocked(facade.isWebcamGazeSupported).mockReturnValue(false);
    vi.mocked(source.getGazeStatus).mockReturnValue({ source: 'tobii', health: 'connecting' });
    vi.mocked(facade.startGaze).mockRejectedValue({ code: 'connect_failed', message: 'x' });

    render(<GazeCalibrator />);
    fireEvent.click(screen.getByRole('button', { name: /start eye tracking/i }));

    await waitFor(() => expect(screen.getByText(/unreachable or not connected/i)).toBeTruthy());
    // No impossible fallback offered, but Retry/Cancel remain.
    expect(screen.queryByRole('button', { name: /use webcam/i })).toBeNull();
    expect(screen.getByRole('button', { name: /retry/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /cancel/i })).toBeTruthy();
  });

  it('Tobii path: validates hands-free (no clickable dot) and reaches the ready/quality state', async () => {
    vi.mocked(facade.getActiveAdapter).mockReturnValue({ trains: false } as never);
    vi.mocked(facade.startGaze).mockResolvedValue(undefined);
    vi.mocked(dwell.runDwellValidation).mockResolvedValue([{ target: { x: 0, y: 0 }, samples: [{ x: 0, y: 0 }] }]);
    vi.mocked(facade.validateGaze).mockReturnValue({ errorPx: 10, errorFrac: 0.01, rating: 'excellent', pass: true, perPoint: [] });

    render(<GazeCalibrator />);
    fireEvent.click(screen.getByRole('button', { name: /start eye tracking/i }));

    await waitFor(() => expect(vi.mocked(dwell.runDwellValidation)).toHaveBeenCalled());
    // No click-to-calibrate dot is ever shown on the Tobii path.
    expect(screen.queryByRole('button', { name: /calibration point/i })).toBeNull();
    // Lands on the ready state showing the quality rating. (The rating renders as
    // uppercase "EXCELLENT"; the static help line also contains "(excellent)", so
    // the case-insensitive match is non-unique — assert the rating span exists.)
    await waitFor(() => expect(screen.getByText(/EXCELLENT/)).toBeTruthy());
  });

  it('WebGazer path: still shows the clickable calibration dot (clicks are training data)', async () => {
    vi.mocked(facade.getActiveAdapter).mockReturnValue({ trains: true } as never);
    vi.mocked(facade.startGaze).mockResolvedValue(undefined);

    render(<GazeCalibrator />);
    fireEvent.click(screen.getByRole('button', { name: /start eye tracking/i }));

    await waitFor(() => expect(screen.getByRole('button', { name: /calibration point 1/i })).toBeTruthy());
    expect(vi.mocked(dwell.runDwellValidation)).not.toHaveBeenCalled();
  });
});
