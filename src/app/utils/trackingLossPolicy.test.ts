import { describe, expect, it } from 'vitest';
import {
  evaluateTrackingLoss,
  TRACKING_LOSS_MIN_ATTEMPTED,
  TRACKING_LOSS_VOID_FRACTION,
  type TrackingLossSummary,
} from './trackingLossPolicy';

const loss = (over: Partial<TrackingLossSummary>): TrackingLossSummary => ({
  attemptedFrames: 0,
  droppedFrames: 0,
  fraction: 0,
  ...over,
});

describe('evaluateTrackingLoss', () => {
  it('is ok with no loss record or zero drops', () => {
    expect(evaluateTrackingLoss(null)).toBe('ok');
    expect(evaluateTrackingLoss(undefined)).toBe('ok');
    expect(evaluateTrackingLoss(loss({ attemptedFrames: 5000 }))).toBe('ok');
  });

  it('voids at exactly the 1% threshold once enough frames were attempted', () => {
    expect(evaluateTrackingLoss(loss({
      attemptedFrames: TRACKING_LOSS_MIN_ATTEMPTED,
      droppedFrames: 6,
      fraction: TRACKING_LOSS_VOID_FRACTION,
    }))).toBe('void');
  });

  it('flags minor below the threshold', () => {
    expect(evaluateTrackingLoss(loss({
      attemptedFrames: 10_000, droppedFrames: 50, fraction: 0.005,
    }))).toBe('minor');
  });

  it('does not void before MIN_ATTEMPTED even at a high fraction (startup noise guard)', () => {
    expect(evaluateTrackingLoss(loss({
      attemptedFrames: 100, droppedFrames: 50, fraction: 0.5,
    }))).toBe('minor');
  });

  it('does not void at MIN_ATTEMPTED - 1 (exact lower boundary)', () => {
    expect(evaluateTrackingLoss(loss({
      attemptedFrames: TRACKING_LOSS_MIN_ATTEMPTED - 1,
      droppedFrames: 60,
      fraction: 0.5,
    }))).toBe('minor');
  });
});
