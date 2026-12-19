/**
 * Gaze source selection + status seam (4b). Tobii is the primary source; webcam
 * (WebGazer) is reached only by explicit user choice after a Tobii failure.
 * Source-unaware UI talks to this module, never to a concrete adapter.
 *
 * The status store is a tiny module-level pub/sub: `source` is set by selection,
 * `health` by the Tobii adapter's onConnectionChange (and begin()-success for
 * webcam, which has no bridge). logGazeEvent is console-only — a mid-session drop
 * never interrupts the PFD; the 4d checklist reports outcomes from SessionSummary.
 */
import { useSyncExternalStore } from 'react';
import { setActiveAdapter } from './gazeAdapter';
import { webGazerAdapter } from './webgazerAdapter';
import { createTobiiAdapter, type TobiiAdapter } from './tobiiAdapter';
import type { TobiiBridgeClientOptions } from './tobiiBridgeClient';

export type GazeSource = 'tobii' | 'webcam';
export type GazeHealth = 'connecting' | 'connected' | 'reconnecting' | 'lost';
export interface GazeSourceStatus { source: GazeSource | null; health: GazeHealth | null }

/** "Connecting…" allowance before a Tobii failure surfaces the dialog. */
const TOBII_CONNECT_TIMEOUT_MS = 5000;

let status: GazeSourceStatus = { source: null, health: null };
const listeners = new Set<() => void>();

function emit(): void { for (const l of listeners) l(); }
function setStatus(next: GazeSourceStatus): void { status = next; emit(); }
function subscribe(cb: () => void): () => void { listeners.add(cb); return () => { listeners.delete(cb); }; }

export function getGazeStatus(): GazeSourceStatus { return status; }
export function subscribeGazeStatus(fn: (s: GazeSourceStatus) => void): () => void {
  return subscribe(() => fn(status));
}
export function setGazeHealth(health: GazeHealth | null): void {
  if (status.health === health) return;
  setStatus({ ...status, health });
}
export function resetGazeStatus(): void { setStatus({ source: null, health: null }); }

export function logGazeEvent(kind: GazeHealth | 'unreachable', source: GazeSource): void {
  const msg = `[gaze] ${source}: ${kind}`;
  if (kind === 'lost' || kind === 'unreachable') console.warn(msg);
  else console.info(msg);
}

/** Select Tobii (primary). Returns the adapter; its start() is the connectivity check. */
export function selectTobii(opts?: TobiiBridgeClientOptions): TobiiAdapter {
  const adapter = createTobiiAdapter({
    connectTimeoutMs: TOBII_CONNECT_TIMEOUT_MS,
    onConnectionChange: (s) => { setGazeHealth(s); logGazeEvent(s, 'tobii'); },
    ...opts,
  });
  setActiveAdapter(adapter);
  setStatus({ source: 'tobii', health: 'connecting' });
  return adapter;
}

/** Select WebGazer — only via the explicit "Use webcam" dialog choice. */
export function selectWebcam(): void {
  setActiveAdapter(webGazerAdapter);
  setStatus({ source: 'webcam', health: 'connecting' });
}

export function useGazeSourceStatus(): GazeSourceStatus {
  return useSyncExternalStore(subscribe, getGazeStatus, getGazeStatus);
}
