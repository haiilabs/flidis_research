import { describe, expect, it } from 'vitest';
import {
  TOBII_WS_PROTOCOL, TOBII_WS_VERSION, TOBII_WS_DEFAULT_PORT,
  type ServerMsg, type ClientMsg,
} from './tobiiProtocol';

describe('tobiiProtocol constants', () => {
  it('pins the frozen contract values', () => {
    expect(TOBII_WS_PROTOCOL).toBe('flidis-gaze-ws');
    expect(TOBII_WS_VERSION).toBe(1);
    expect(TOBII_WS_DEFAULT_PORT).toBe(8765);
  });
});

describe('tobiiProtocol message shapes', () => {
  // `satisfies` locks each exemplar to its interface at COMPILE time:
  // any field rename / type change in tobiiProtocol.ts fails the build here.
  it('accepts one exemplar of every server message', () => {
    const hello = { v: 1, type: 'hello', protocol: 'flidis-gaze-ws',
      device_id: 'tobii-prp://IS5FF-100201242683', nominal_rate_hz: 33,
      capabilities: { hasHeadPose: false } } satisfies ServerMsg;
    const pong = { v: 1, type: 'sync_pong', id: 3, t_client_ms: 12345.6,
      t_device_us: 215794036960 } satisfies ServerMsg;
    const sampleValid = { v: 1, type: 'sample', t_device_us: 215794067140,
      x: 0.163, y: 0.429, valid: true } satisfies ServerMsg;
    const sampleInvalid = { v: 1, type: 'sample', t_device_us: 215812947094,
      x: null, y: null, valid: false } satisfies ServerMsg;
    const status = { v: 1, type: 'status', present: true,
      t_device_us: 215799142710 } satisfies ServerMsg;
    const err = { v: 1, type: 'error', code: 'device_lost',
      message: 'Device disconnected.' } satisfies ServerMsg;

    // Runtime touch so the exemplars are not dead code and discriminants resolve.
    const msgs: ServerMsg[] = [hello, pong, sampleValid, sampleInvalid, status, err];
    expect(msgs.map(m => m.type)).toEqual(
      ['hello', 'sync_pong', 'sample', 'sample', 'status', 'error']);
  });

  it('accepts one exemplar of every client message', () => {
    const ping = { v: 1, type: 'sync_ping', id: 3, t_client_ms: 12345.6 } satisfies ClientMsg;
    const sub = { v: 1, type: 'subscribe' } satisfies ClientMsg;
    const unsub = { v: 1, type: 'unsubscribe' } satisfies ClientMsg;
    const msgs: ClientMsg[] = [ping, sub, unsub];
    expect(msgs.map(m => m.type)).toEqual(['sync_ping', 'subscribe', 'unsubscribe']);
  });

  it('head_pose is optional on a sample', () => {
    const withPose = { v: 1, type: 'sample', t_device_us: 1, x: 0.5, y: 0.5,
      valid: true, head_pose: { yaw: 0, pitch: 0, roll: 0 } } satisfies ServerMsg;
    expect(withPose.head_pose).toEqual({ yaw: 0, pitch: 0, roll: 0 });
  });
});
