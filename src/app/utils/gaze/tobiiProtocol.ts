/**
 * The frozen Tobii bridge↔frontend WebSocket contract, as code.
 *
 * This is the single source of truth mirrored by the design spec
 * (docs/superpowers/specs/2026-06-04-tobii-ws-contract-design.md §7) and by the
 * bridge fork's wire format. The TobiiWebSocketAdapter (#4) and its tests import
 * it. It carries NO runtime behavior beyond the three constants below — parsing,
 * validation, the clock-offset computation, and the socket lifecycle are all #4.
 *
 * Conventions: `v` (integer protocol version) is on every message. `*_ms` is the
 * browser session clock (float milliseconds); `*_us` is the Tobii device clock
 * (integer microseconds). Coordinates are normalized 0–1, origin top-left, and
 * may fall outside [0,1] for off-screen gaze. When a sample is invalid, x and y
 * are null. See ADR 0025 §4.
 */

export const TOBII_WS_PROTOCOL = 'flidis-gaze-ws';
export const TOBII_WS_VERSION = 1;
export const TOBII_WS_DEFAULT_PORT = 8765;

/** Closed set of fault codes so the adapter branches without parsing prose. */
export type TobiiErrorCode = 'device_lost' | 'device_busy' | 'internal';

// ── Server → client ──────────────────────────────────────────────────────────

/** Sent once on connect, before any other message. */
export interface HelloMsg {
  v: 1;
  type: 'hello';
  protocol: string;            // expected: TOBII_WS_PROTOCOL
  device_id: string;           // e.g. 'tobii-prp://IS5FF-100201242683'
  nominal_rate_hz: number;
  capabilities: { hasHeadPose: boolean };
}

/** One reply per sync_ping; echoes the client time, adds the device clock. */
export interface SyncPong {
  v: 1;
  type: 'sync_pong';
  id: number;
  t_client_ms: number;         // echoed back unchanged from the ping
  t_device_us: number;         // device clock stamped at receipt
}

/** A gaze sample (~33 Hz, only while subscribed). x/y are null when !valid. */
export interface SampleMsg {
  v: 1;
  type: 'sample';
  t_device_us: number;
  x: number | null;
  y: number | null;
  valid: boolean;
  /** Optional, log-only; absent unless hello.capabilities.hasHeadPose is true. */
  head_pose?: { yaw: number; pitch: number; roll: number };
}

/** Heartbeat (~1 Hz) and on any tracking-state change. */
export interface StatusMsg {
  v: 1;
  type: 'status';
  present: boolean;
  t_device_us: number;
}

/** Fault. */
export interface ErrorMsg {
  v: 1;
  type: 'error';
  code: TobiiErrorCode;
  message: string;
}

// Note: a 'resync' message type is reserved (design spec §5) but intentionally unused in v1;
// add it to this union when periodic re-sync is implemented (a later sub-project, not #2).
export type ServerMsg = HelloMsg | SyncPong | SampleMsg | StatusMsg | ErrorMsg;

// ── Client → server ──────────────────────────────────────────────────────────

/** Sent by the client to initiate one clock-sync round; the bridge answers with a SyncPong. */
export interface SyncPing { v: 1; type: 'sync_ping'; id: number; t_client_ms: number }
export interface Subscribe { v: 1; type: 'subscribe' }
export interface Unsubscribe { v: 1; type: 'unsubscribe' }

export type ClientMsg = SyncPing | Subscribe | Unsubscribe;
