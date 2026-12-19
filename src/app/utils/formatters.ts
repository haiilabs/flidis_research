/**
 * Shared display formatters used across results pages.
 *
 * `formatPercent` / `formatRate` — both render a [0,1] fraction as "N%".
 * `formatRate` is an alias kept so existing call sites in ResultsPage.tsx
 * compile without renaming.
 * `formatDuration` — canonical (guarded) version that accepts `number | undefined`.
 */

/** Render a [0,1] fraction as "N%" — returns '—' for non-finite inputs. */
export function formatPercent(fraction: number): string {
  if (!Number.isFinite(fraction)) return '—';
  return `${(fraction * 100).toFixed(0)}%`;
}

/**
 * Alias of `formatPercent` used in ResultsPage.tsx under the name `formatRate`.
 * Identical implementation — both map a [0,1] rate to "N%".
 */
export function formatRate(rate: number): string {
  return formatPercent(rate);
}

/**
 * Human-readable duration. Accepts `number | undefined` so callers that
 * read from optional summary fields do not need a pre-guard.
 * Returns '—' for undefined / non-finite values.
 */
export function formatDuration(seconds: number | undefined): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds)) return '—';
  if (seconds < 60) return `${Math.round(seconds)} s`;
  return `${Math.round(seconds / 60)} min`;
}
