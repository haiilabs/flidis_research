import { request } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';

import { openFlidisDatabase } from './database.mjs';
import { createFlidisServer } from './http.mjs';
import {
  DEFAULT_ALLOWED_ORIGINS,
  assertSafeBinding,
  createAccessPolicy,
  parseAllowedOrigins,
} from './security.mjs';

const APP_ORIGIN = 'http://127.0.0.1:5173';
const HOSTILE_ORIGIN = 'https://evil.example';

let cleanup = [];

afterEach(async () => {
  for (const dispose of cleanup.reverse()) await dispose();
  cleanup = [];
});

async function startServer(policyOptions) {
  const dir = await mkdtemp(join(tmpdir(), 'flidis-sec-'));
  const dbHandle = openFlidisDatabase({ path: join(dir, 'test.sqlite') });
  const server = createFlidisServer(dbHandle, {
    accessPolicy: createAccessPolicy({ allowedOrigins: [APP_ORIGIN], ...policyOptions }),
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  cleanup.push(async () => {
    await new Promise(resolve => server.close(resolve));
    dbHandle.db.close();
    await rm(dir, { recursive: true, force: true });
  });
  return server.address().port;
}

// node:http rather than fetch, so the Origin header is sent exactly as given.
function send(port, { method = 'GET', path, headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, method, path, headers }, res => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { text += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

describe('API origin allowlist', () => {
  it('refuses reads from a page that is not the app and sends no CORS grant', async () => {
    const port = await startServer();
    const res = await send(port, { path: '/api/sessions', headers: { origin: HOSTILE_ORIGIN } });
    expect(res.status).toBe(403);
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('refuses writes and preflights from a hostile origin', async () => {
    const port = await startServer();
    const preflight = await send(port, {
      method: 'OPTIONS',
      path: '/api/scenarios/x',
      headers: { origin: HOSTILE_ORIGIN, 'access-control-request-method': 'DELETE' },
    });
    expect(preflight.status).toBe(403);

    const write = await send(port, {
      method: 'POST',
      path: '/api/sessions',
      headers: { origin: HOSTILE_ORIGIN, 'content-type': 'text/plain' },
      body: JSON.stringify({ params: {} }),
    });
    expect(write.status).toBe(403);

    const list = await send(port, { path: '/api/sessions' });
    expect(JSON.parse(list.text).rows).toHaveLength(0);
  });

  it('echoes only the allowed app origin', async () => {
    const port = await startServer();
    const res = await send(port, { path: '/api/sessions', headers: { origin: APP_ORIGIN } });
    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe(APP_ORIGIN);
    expect(res.headers.vary).toBe('Origin');
  });
});

describe('API bearer token', () => {
  it('requires the token on data routes when configured', async () => {
    const port = await startServer({ token: 'secret-token' });
    expect((await send(port, { path: '/api/sessions' })).status).toBe(401);
    expect((await send(port, {
      path: '/api/sessions',
      headers: { authorization: 'Bearer wrong-token!' },
    })).status).toBe(401);
    expect((await send(port, {
      path: '/api/persistence/status',
      headers: { authorization: 'Bearer secret-token' },
    })).status).toBe(200);
  });

  it('leaves health open so the app can detect the server', async () => {
    const port = await startServer({ token: 'secret-token' });
    expect((await send(port, { path: '/api/health' })).status).toBe(200);
  });
});

describe('startup guards', () => {
  it('refuses a non-loopback bind without a token', () => {
    expect(() => assertSafeBinding('0.0.0.0', null)).toThrow(/FLIDIS_API_TOKEN/);
    expect(() => assertSafeBinding('0.0.0.0', 'tok')).not.toThrow();
    expect(() => assertSafeBinding('127.0.0.1', null)).not.toThrow();
  });

  it('parses the origin list and falls back to the defaults', () => {
    expect(parseAllowedOrigins('')).toEqual([...DEFAULT_ALLOWED_ORIGINS]);
    expect(parseAllowedOrigins(' http://a:1/ , http://b:2 ')).toEqual(['http://a:1', 'http://b:2']);
  });
});
