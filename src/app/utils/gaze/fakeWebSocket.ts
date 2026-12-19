/**
 * Test-only in-memory transport implementing the bridge client's WebSocketLike
 * surface. A test drives the "server" side via open()/emit()/serverClose()/fail()
 * and inspects what the client sent via `sent`/`sentParsed`. NOT imported by
 * production code (tree-shaken out of the bundle).
 *
 * close() only marks the socket closed — it does NOT fire onclose. Tests trigger
 * onclose explicitly with serverClose(), which keeps reconnection tests
 * deterministic and avoids re-entrant teardown.
 */
import type { WebSocketLike } from './tobiiBridgeClient';
import type { ServerMsg } from './tobiiProtocol';

export interface FakeWebSocket extends WebSocketLike {
  readonly sent: string[];
  readonly sentParsed: unknown[];
  closed: boolean;
  open(): void;
  emit(msg: ServerMsg | string): void;
  serverClose(): void;
  fail(): void;
}

export function createFakeWebSocket(): FakeWebSocket {
  const sent: string[] = [];
  const sentParsed: unknown[] = [];
  const fake: FakeWebSocket = {
    onopen: null,
    onmessage: null,
    onerror: null,
    onclose: null,
    sent,
    sentParsed,
    closed: false,
    send(data: string) {
      sent.push(data);
      try { sentParsed.push(JSON.parse(data)); } catch { sentParsed.push(data); }
    },
    close() { this.closed = true; },
    open() { this.onopen?.(); },
    emit(msg) {
      const data = typeof msg === 'string' ? msg : JSON.stringify(msg);
      this.onmessage?.({ data });
    },
    serverClose() { this.onclose?.(); },
    fail() { this.onerror?.(); },
  };
  return fake;
}
