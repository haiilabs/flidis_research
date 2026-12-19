/**
 * Runtime environment helpers shared across IDB and server-DB clients.
 *
 * `isDev()` uses the stricter MODE !== 'test' guard so that dev-logging is
 * silenced in the Vitest environment — preventing test-run console noise
 * while still enabling it in the real development server.
 */
export function isDev(): boolean {
  try {
    return import.meta.env?.DEV === true && import.meta.env?.MODE !== 'test';
  } catch {
    return false;
  }
}
