import { describe, expect, it } from 'vitest';
import { createFakeWebSocket } from './fakeWebSocket';

describe('createFakeWebSocket', () => {
  it('captures sent payloads raw and parsed', () => {
    const fake = createFakeWebSocket();
    fake.send(JSON.stringify({ v: 1, type: 'subscribe' }));
    expect(fake.sent).toEqual(['{"v":1,"type":"subscribe"}']);
    expect(fake.sentParsed).toEqual([{ v: 1, type: 'subscribe' }]);
  });

  it('emit() delivers a JSON-stringified server message to onmessage', () => {
    const fake = createFakeWebSocket();
    let received: unknown = null;
    fake.onmessage = (ev) => { received = ev.data; };
    fake.emit({ v: 1, type: 'status', present: true, t_device_us: 5 });
    expect(received).toBe('{"v":1,"type":"status","present":true,"t_device_us":5}');
  });

  it('open/serverClose/fail fire the matching handlers; close() only marks closed', () => {
    const fake = createFakeWebSocket();
    const calls: string[] = [];
    fake.onopen = () => calls.push('open');
    fake.onclose = () => calls.push('close');
    fake.onerror = () => calls.push('error');
    fake.open();
    fake.fail();
    fake.serverClose();
    expect(calls).toEqual(['open', 'error', 'close']);

    fake.close();
    expect(fake.closed).toBe(true);
    expect(calls).toEqual(['open', 'error', 'close']); // close() did NOT fire onclose
  });
});
