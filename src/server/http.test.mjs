import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';

import { openFlidisDatabase } from './database.mjs';
import { createFlidisServer } from './http.mjs';
import { SCHEMA_VERSION } from './schema.mjs';

let cleanup = [];

async function createTestServer() {
  const dir = await mkdtemp(join(tmpdir(), 'flidis-http-'));
  const dbHandle = openFlidisDatabase({ path: join(dir, 'test.sqlite') });
  const server = createFlidisServer(dbHandle);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  cleanup.push(async () => {
    await new Promise(resolve => server.close(resolve));
    dbHandle.db.close();
    await rm(dir, { recursive: true, force: true });
  });
  return { baseUrl };
}

afterEach(async () => {
  for (const dispose of cleanup.reverse()) {
    await dispose();
  }
  cleanup = [];
});

describe('local SQLite HTTP skeleton', () => {
  it('serves health and persistence status endpoints', async () => {
    const { baseUrl } = await createTestServer();

    const health = await fetch(`${baseUrl}/api/health`).then(res => res.json());
    expect(health).toMatchObject({
      ok: true,
      service: 'flidis-local-sqlite',
      schemaVersion: SCHEMA_VERSION,
    });
    expect(health).not.toHaveProperty('databasePath');

    const status = await fetch(`${baseUrl}/api/persistence/status`).then(res => res.json());
    expect(status).toMatchObject({
      available: true,
      disabled: false,
      driver: 'node:sqlite',
      counts: {
        sessions: 0,
        scenarios: 0,
      },
    });
  });

  it('returns JSON 404 payloads for unknown routes', async () => {
    const { baseUrl } = await createTestServer();

    const response = await fetch(`${baseUrl}/api/unknown`);
    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toMatchObject({
      ok: false,
      error: 'not_found',
      path: '/api/unknown',
    });
  });

  it('rejects oversized request bodies with 413 without OOMing', async () => {
    const { baseUrl } = await createTestServer();

    // 17 MB body, 1 MB over the 16 MB cap.
    const oversized = 'x'.repeat(17 * 1024 * 1024);
    const response = await fetch(`${baseUrl}/api/sessions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ params: { sessionType: 'experiment', interactionStyle: 'keypad', filler: oversized } }),
    });
    expect(response.status).toBe(413);
    await expect(response.json()).resolves.toMatchObject({
      ok: false,
      error: 'payload_too_large',
    });
  });
});
