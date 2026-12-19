import { timingSafeEqual } from 'node:crypto';

/**
 * Access control for the local SQLite API.
 *
 * Binding to 127.0.0.1 keeps other machines out, but not other web pages open
 * in the same browser. Two checks close that gap:
 *
 * 1. Origin allowlist. Browsers always attach `Origin` to cross-origin fetches
 *    (the app on :5173 calling the API on :8787 is cross-origin), and a page
 *    cannot forge it. A request whose Origin is not on the list is refused
 *    before any route runs, and CORS headers are only ever echoed for an
 *    allowed origin, so a hostile page can neither read nor write data.
 *    Requests with no Origin (curl, Node scripts, tests) are not browser
 *    cross-origin requests and pass this check.
 * 2. Optional bearer token (FLIDIS_API_TOKEN). When set, every route except
 *    /api/health must carry `authorization: Bearer <token>`. `npm run dev`
 *    generates one per run and hands it to both the API and Vite.
 */

export const DEFAULT_ALLOWED_ORIGINS = Object.freeze([
  'http://127.0.0.1:5173',
  'http://localhost:5173',
  'http://127.0.0.1:4173',
  'http://localhost:4173',
]);

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

export function parseAllowedOrigins(input = process.env.FLIDIS_ALLOWED_ORIGINS) {
  const list = (input ?? '')
    .split(',')
    .map(origin => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  return list.length > 0 ? list : [...DEFAULT_ALLOWED_ORIGINS];
}

export function readApiToken(input = process.env.FLIDIS_API_TOKEN) {
  const token = input?.trim();
  return token ? token : null;
}

export function isLoopbackHost(host) {
  return LOOPBACK_HOSTS.has(String(host ?? '').trim().toLowerCase());
}

/**
 * Throws when the server would listen beyond loopback without a token: on a
 * lab network every machine could otherwise read and change study data.
 */
export function assertSafeBinding(host, token) {
  if (!isLoopbackHost(host) && !token) {
    throw new Error(
      `Refusing to listen on non-loopback host "${host}" without FLIDIS_API_TOKEN. ` +
        'Set FLIDIS_API_TOKEN (and VITE_FLIDIS_API_TOKEN for the app) or bind to 127.0.0.1.',
    );
  }
}

export function createAccessPolicy({
  allowedOrigins = parseAllowedOrigins(),
  token = readApiToken(),
} = {}) {
  const origins = new Set(allowedOrigins);
  const expected = token ? Buffer.from(token, 'utf8') : null;

  function corsHeaders(req) {
    const origin = req.headers.origin;
    if (!origin || !origins.has(origin)) return { vary: 'Origin' };
    return {
      'access-control-allow-origin': origin,
      'access-control-allow-methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
      'access-control-allow-headers': 'content-type,authorization',
      vary: 'Origin',
    };
  }

  function originAllowed(req) {
    const origin = req.headers.origin;
    return origin === undefined || origins.has(origin);
  }

  function tokenValid(req) {
    if (!expected) return true;
    const header = req.headers.authorization ?? '';
    const match = /^Bearer\s+(.+)$/i.exec(header);
    if (!match) return false;
    const presented = Buffer.from(match[1].trim(), 'utf8');
    return presented.length === expected.length && timingSafeEqual(presented, expected);
  }

  return { corsHeaders, originAllowed, tokenValid, tokenRequired: Boolean(expected) };
}
