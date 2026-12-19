/**
 * Spatial-navigation helper for joystick-driven focus movement across
 * the keypad. Given a currently-focused element and a hat direction,
 * picks the best neighbour to move focus to.
 *
 * Algorithm (per direction):
 *  1. Collect all focusable candidates inside the container that aren't
 *     the current element and aren't disabled.
 *  2. For each candidate, compute the (dx, dy) offset from the current
 *     element's centre to the candidate's centre.
 *  3. Reject candidates that aren't "in the requested direction" — for
 *     right, dx must be positive; the orthogonal component (|dy|) must
 *     not dominate (otherwise the candidate is more "above/below" than
 *     "to the right").
 *  4. Score remaining candidates by `primary + perpendicular * PENALTY`;
 *     lower is better. Primary = distance along the navigation axis;
 *     perpendicular = distance orthogonal to it.
 *  5. Return the best-scoring candidate, or `null` if none qualified
 *     (focus stays put — the user is at an edge).
 *
 * Pure: takes element refs + container, computes via
 * `getBoundingClientRect`. DOM-side only; no React state. Lets us unit-
 * test with synthetic rect builders.
 */

export type Direction = 'up' | 'down' | 'left' | 'right';

/** When measuring "is this candidate in the requested direction at all," how much off-axis is too much. */
const ORTHOGONAL_TOLERANCE_RATIO = 1.0;

/** Score weight for off-axis distance. < 1 keeps tightly-aligned candidates preferred. */
const PERPENDICULAR_PENALTY = 0.3;

/** A rectangle as `getBoundingClientRect` returns; we use the centre. */
export interface Rect {
  left:   number;
  top:    number;
  width:  number;
  height: number;
}

function centre(r: Rect): { x: number; y: number } {
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

/**
 * Pure direction-scored picker. Exposed for unit tests; the React side
 * uses `findNeighbourInContainer` which collects candidates from the DOM
 * and calls this.
 */
export function findNeighbour<T>(
  current:    { rect: Rect; ref: T },
  candidates: Array<{ rect: Rect; ref: T }>,
  direction:  Direction,
): T | null {
  const src = centre(current.rect);
  let best: { ref: T; score: number } | null = null;

  for (const c of candidates) {
    const dst = centre(c.rect);
    const dx  = dst.x - src.x;
    const dy  = dst.y - src.y;

    let primary: number;
    let perpendicular: number;
    switch (direction) {
      case 'right':
        if (dx <= 0) continue;
        primary       = dx;
        perpendicular = Math.abs(dy);
        break;
      case 'left':
        if (dx >= 0) continue;
        primary       = -dx;
        perpendicular = Math.abs(dy);
        break;
      case 'down':
        if (dy <= 0) continue;
        primary       = dy;
        perpendicular = Math.abs(dx);
        break;
      case 'up':
        if (dy >= 0) continue;
        primary       = -dy;
        perpendicular = Math.abs(dx);
        break;
    }
    // Reject candidates whose orthogonal offset dominates — they're more
    // sideways than in the requested direction.
    if (perpendicular > primary * ORTHOGONAL_TOLERANCE_RATIO) continue;

    const score = primary + perpendicular * PERPENDICULAR_PENALTY;
    if (!best || score < best.score) best = { ref: c.ref, score };
  }
  return best?.ref ?? null;
}

/**
 * DOM-flavoured wrapper: collects focusable candidates inside `container`
 * and returns the next element in `direction`, or `null` if focus
 * should stay put. Disabled buttons are filtered out because browsers
 * silently no-op `.focus()` on them — including them as candidates
 * would make navigation appear stuck.
 */
export function findNeighbourInContainer(
  container:   HTMLElement,
  current:     HTMLElement,
  direction:   Direction,
): HTMLElement | null {
  const all = Array.from(
    container.querySelectorAll<HTMLElement>('button, [tabindex="0"]'),
  ).filter(el => el !== current && !isDisabled(el));
  if (all.length === 0) return null;

  const currentRect = current.getBoundingClientRect();
  const candidates  = all.map(el => ({ rect: el.getBoundingClientRect(), ref: el }));
  return findNeighbour({ rect: currentRect, ref: current }, candidates, direction);
}

function isDisabled(el: HTMLElement): boolean {
  if ((el as HTMLButtonElement).disabled) return true;
  if (el.getAttribute('aria-disabled') === 'true') return true;
  return false;
}

/**
 * Returns the first focusable element inside `container`. Prefers
 * enabled buttons; falls back to any button (or `[tabindex="0"]`) so
 * the panel is reachable even when its currently-default element is
 * disabled.
 */
export function firstFocusableInContainer(container: HTMLElement): HTMLElement | null {
  const enabled = container.querySelector<HTMLElement>(
    'button:not([disabled]):not([aria-hidden="true"]), [tabindex="0"]',
  );
  if (enabled) return enabled;
  return container.querySelector<HTMLElement>('button, [tabindex="0"]');
}
