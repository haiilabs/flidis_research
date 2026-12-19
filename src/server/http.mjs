import { createServer } from 'node:http';
import { handleApiRequest, PayloadTooLargeError } from './api.mjs';
import { getPersistenceStatus } from './database.mjs';
import { createAccessPolicy } from './security.mjs';

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
};

export function createFlidisServer(dbHandle, { accessPolicy = createAccessPolicy() } = {}) {
  return createServer(async (req, res) => {
    const cors = accessPolicy.corsHeaders(req);
    const sendJson = (statusCode, body) => writeJson(res, statusCode, body, cors);

    // Refuse any browser request from a page that is not the FLIDIS app,
    // before a route can read or change data.
    if (!accessPolicy.originAllowed(req)) {
      sendJson(403, { ok: false, error: 'origin_not_allowed' });
      return;
    }

    if (req.method === 'OPTIONS') {
      res.writeHead(204, cors);
      res.end();
      return;
    }

    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (req.method === 'GET' && url.pathname === '/api/health') {
      sendJson(200, {
        ok: true,
        service: 'flidis-local-sqlite',
        schemaVersion: dbHandle.version,
      });
      return;
    }

    if (!accessPolicy.tokenValid(req)) {
      sendJson(401, { ok: false, error: 'unauthorized' });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/persistence/status') {
      sendJson(200, getPersistenceStatus(dbHandle));
      return;
    }

    try {
      const apiResponse = await handleApiRequest(req, url, dbHandle);
      if (apiResponse) {
        sendJson(apiResponse.status, apiResponse.body);
        return;
      }
      sendJson(404, {
        ok: false,
        error: 'not_found',
        path: url.pathname,
      });
    } catch (err) {
      if (err instanceof PayloadTooLargeError) {
        sendJson(413, {
          ok: false,
          error: 'payload_too_large',
          limit: err.limit,
          message: err.message,
        });
        return;
      }
      sendJson(500, {
        ok: false,
        error: 'server_error',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });
}

export function writeJson(res, statusCode, body, extraHeaders = {}) {
  res.writeHead(statusCode, { ...JSON_HEADERS, ...extraHeaders });
  res.end(JSON.stringify(body));
}
