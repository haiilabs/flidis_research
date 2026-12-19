/**
 * The Tobii bridge WebSocket client: one logical connection to the localhost
 * bridge, speaking the frozen contract (tobiiProtocol.ts). It runs the
 * connect → hello → clock-sync → subscribe handshake, dispatches sample/status/
 * error messages, and reconnects (capped exponential backoff) after an
 * unexpected drop. The initial connect rejects on failure with no retry.
 *
 * Knows nothing about pixels or GazeAdapter — that is tobiiAdapter.ts. The
 * socket is injectable (createSocket) so it is tested headlessly against an
 * in-memory fake (fakeWebSocket.ts) with no real network. See the 4a design
 * spec and ADR 0025 §4.
 */
import {
  TOBII_WS_DEFAULT_PORT, TOBII_WS_PROTOCOL, TOBII_WS_VERSION,
  type ServerMsg, type SampleMsg, type StatusMsg, type ErrorMsg, type HelloMsg,
} from './tobiiProtocol';
import { computeClockOffset, type ClockOffsetResult, type SyncPair } from './computeClockOffset';

/** Minimal injectable socket surface — the browser WebSocket satisfies it;
 *  tests pass an in-memory fake (see fakeWebSocket.ts). */
export interface WebSocketLike {
  send(data: string): void;
  close(): void;
  onopen:    (() => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onerror:   (() => void) | null;
  onclose:   (() => void) | null;
}

export type BridgeClientError =
  | ErrorMsg
  | { code: 'connect_failed' | 'protocol_mismatch' | 'timeout'; message: string };

export interface TobiiBridgeClientEvents {
  onSample:  (s: SampleMsg) => void;
  onStatus?: (s: StatusMsg) => void;
  onError?:  (e: BridgeClientError) => void;
  onReady?:  (info: { device: HelloMsg; clock: ClockOffsetResult }) => void;
  onClosed?: (info: { willReconnect: boolean }) => void;
}

export interface TobiiBridgeClientOptions {
  url?: string;
  createSocket?: (url: string) => WebSocketLike;
  syncPings?: number;
  connectTimeoutMs?: number;
  reconnect?: { baseDelayMs?: number; maxDelayMs?: number; maxRetries?: number } | false;
  setTimeoutFn?: (fn: () => void, ms: number) => unknown;
  clearTimeoutFn?: (h: unknown) => void;
  nowFn?: () => number;
}

export interface TobiiBridgeClient {
  start(): Promise<void>;
  stop(): void;
  isConnected(): boolean;
  lastClock(): ClockOffsetResult | null;
}

type Phase = 'idle' | 'connecting' | 'ready';

export function createTobiiBridgeClient(
  events: TobiiBridgeClientEvents,
  options: TobiiBridgeClientOptions = {},
): TobiiBridgeClient {
  const url = options.url ?? `ws://127.0.0.1:${TOBII_WS_DEFAULT_PORT}`;
  const createSocket = options.createSocket ?? ((u: string) => new WebSocket(u) as unknown as WebSocketLike);
  const syncPings = options.syncPings ?? 10;
  const connectTimeoutMs = options.connectTimeoutMs ?? 3000;
  const now = options.nowFn ?? (() => performance.now());
  const setT = options.setTimeoutFn ?? ((fn, ms) => setTimeout(fn, ms) as unknown);
  const clearT = options.clearTimeoutFn ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  const reconnectCfg = options.reconnect === false ? null : {
    baseDelayMs: options.reconnect?.baseDelayMs ?? 500,
    maxDelayMs:  options.reconnect?.maxDelayMs  ?? 5000,
    maxRetries:  options.reconnect?.maxRetries  ?? 6,
  };

  let socket: WebSocketLike | null = null;
  let phase: Phase = 'idle';
  let suppressReconnect = false;
  let hasBeenReady = false;
  let retryCount = 0;
  let lastClock: ClockOffsetResult | null = null;

  let connectTimer: unknown = null;
  let reconnectTimer: unknown = null;

  // Per-connection handshake state.
  let pingSendMs = new Map<number, number>();
  let pairs: SyncPair[] = [];
  let device: HelloMsg | null = null;

  // Initial start() promise settlers (only for the first, pre-ready connect).
  let startResolve: (() => void) | null = null;
  let startReject: ((e: BridgeClientError) => void) | null = null;

  function clearConnectTimer() { if (connectTimer != null) { clearT(connectTimer); connectTimer = null; } }

  function cleanupSocket() {
    if (socket) {
      socket.onopen = null; socket.onmessage = null; socket.onerror = null; socket.onclose = null;
      try { socket.close(); } catch { /* ignore */ }
    }
    socket = null;
  }

  function scheduleRetryOrGiveUp(cause?: BridgeClientError): void {
    if (suppressReconnect || reconnectCfg == null) {
      events.onClosed?.({ willReconnect: false });
      return;
    }
    if (retryCount >= reconnectCfg.maxRetries) {
      if (cause) events.onError?.(cause);
      events.onError?.({ code: 'connect_failed', message: `bridge unreachable after ${retryCount} reconnect attempts` });
      console.error(`[tobii] bridge unreachable after ${retryCount} reconnect attempts; giving up`);
      events.onClosed?.({ willReconnect: false });
      return;
    }
    if (cause) events.onError?.(cause);
    events.onClosed?.({ willReconnect: true });
    const delay = Math.min(reconnectCfg.maxDelayMs, reconnectCfg.baseDelayMs * 2 ** retryCount);
    retryCount += 1;
    reconnectTimer = setT(attemptConnect, delay);
  }

  /** A connection was lost (drop after ready, or a reconnect handshake failed). */
  function onConnectionLost(cause?: BridgeClientError): void {
    clearConnectTimer();
    cleanupSocket();
    phase = 'idle';
    scheduleRetryOrGiveUp(cause);
  }

  /** The CURRENT attempt failed before reaching ready. */
  function failCurrent(err: BridgeClientError): void {
    clearConnectTimer();
    cleanupSocket();
    phase = 'idle';
    if (!hasBeenReady && startReject) {
      const reject = startReject;
      startReject = null; startResolve = null;
      reject(err);
      return;
    }
    onConnectionLost(err);  // a reconnect attempt failed → consume a retry
  }

  function finishReady(clock: ClockOffsetResult): void {
    clearConnectTimer();
    phase = 'ready';
    hasBeenReady = true;
    retryCount = 0;
    lastClock = clock;
    events.onReady?.({ device: device as HelloMsg, clock });
    if (startResolve) {
      const resolve = startResolve;
      startResolve = null; startReject = null;
      resolve();
    }
  }

  function handleHello(msg: HelloMsg): void {
    if (phase !== 'connecting' || device != null) return;
    if (msg.v !== TOBII_WS_VERSION || msg.protocol !== TOBII_WS_PROTOCOL) {
      failCurrent({ code: 'protocol_mismatch', message: `expected ${TOBII_WS_PROTOCOL} v${TOBII_WS_VERSION}, got ${msg.protocol} v${msg.v}` });
      return;
    }
    device = msg;
    for (let id = 0; id < syncPings; id += 1) {
      const t = now();
      pingSendMs.set(id, t);
      socket?.send(JSON.stringify({ v: 1, type: 'sync_ping', id, t_client_ms: t }));
    }
  }

  function handleSyncPong(msg: { id: number; t_device_us: number }): void {
    if (phase !== 'connecting' || device == null) return;
    const t1 = pingSendMs.get(msg.id);
    if (t1 === undefined) return;
    pingSendMs.delete(msg.id);  // single-use: ignore a duplicate/replayed pong for the same id
    pairs.push({ t1Ms: t1, t4Ms: now(), tDeviceUs: msg.t_device_us });
    if (pairs.length >= syncPings) {
      const clock = computeClockOffset(pairs);
      socket?.send(JSON.stringify({ v: 1, type: 'subscribe' }));
      finishReady(clock);
    }
  }

  function handleMessage(data: unknown): void {
    let msg: ServerMsg;
    try { msg = JSON.parse(String(data)) as ServerMsg; }
    catch { events.onError?.({ v: 1, type: 'error', code: 'internal', message: 'malformed message from bridge' }); return; }
    if (!msg || typeof msg !== 'object' || typeof (msg as { type?: unknown }).type !== 'string') return;
    switch (msg.type) {
      case 'hello':     handleHello(msg); break;
      case 'sync_pong': handleSyncPong(msg); break;
      case 'sample':    if (phase === 'ready') events.onSample(msg); break;
      case 'status':    if (phase === 'ready') events.onStatus?.(msg); break;
      case 'error':     events.onError?.(msg); break;
      default:          break;  // unknown type → ignore (forward-compat)
    }
  }

  function attemptConnect(): void {
    phase = 'connecting';
    pingSendMs = new Map();
    pairs = [];
    device = null;
    let s: WebSocketLike;
    try { s = createSocket(url); }
    catch { failCurrent({ code: 'connect_failed', message: 'failed to open socket' }); return; }
    socket = s;
    connectTimer = setT(() => { if (phase !== 'ready') failCurrent({ code: 'timeout', message: 'handshake did not complete in time' }); }, connectTimeoutMs);
    const onLost = () => {
      if (phase === 'ready') onConnectionLost();
      else if (phase === 'connecting') failCurrent({ code: 'connect_failed', message: 'socket closed or errored during handshake' });
    };
    s.onopen = () => { /* wait for hello */ };
    s.onmessage = (ev) => handleMessage(ev.data);
    s.onerror = onLost;
    s.onclose = onLost;
  }

  return {
    start(): Promise<void> {
      suppressReconnect = false;
      hasBeenReady = false;
      retryCount = 0;
      return new Promise<void>((resolve, reject) => {
        startResolve = resolve;
        startReject = reject;
        attemptConnect();
      });
    },
    stop(): void {
      suppressReconnect = true;
      clearConnectTimer();
      if (reconnectTimer != null) { clearT(reconnectTimer); reconnectTimer = null; }
      const s = socket;
      if (s && phase === 'ready') { try { s.send(JSON.stringify({ v: 1, type: 'unsubscribe' })); } catch { /* best effort */ } }
      cleanupSocket();  // nulls handlers and closes the socket
      phase = 'idle';
      // If start() is still awaiting a first connection, settle it — a stop during
      // the handshake means it will never become ready (otherwise the promise leaks).
      if (startReject) {
        const reject = startReject;
        startReject = null; startResolve = null;
        reject({ code: 'connect_failed', message: 'stopped before ready' });
      }
      events.onClosed?.({ willReconnect: false });
    },
    isConnected(): boolean { return phase === 'ready'; },
    lastClock(): ClockOffsetResult | null { return lastClock; },
  };
}
