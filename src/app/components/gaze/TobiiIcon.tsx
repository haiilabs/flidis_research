import React from 'react';

/**
 * A Tobii-Eye-Tracker-5-style glyph: a long rounded bar with three eye-tracking
 * points, matching lucide's stroke style (currentColor, 2px). Used by the gaze
 * pill to denote the Tobii source (vs lucide's Webcam icon for the webcam source).
 */
export const TobiiIcon: React.FC<{ size?: number; className?: string }> = ({ size = 16, className }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={2}
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden="true"
  >
    <rect x="2" y="8" width="20" height="8" rx="4" />
    <circle cx="8" cy="12" r="1" fill="currentColor" stroke="none" />
    <circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" />
    <circle cx="16" cy="12" r="1" fill="currentColor" stroke="none" />
  </svg>
);
