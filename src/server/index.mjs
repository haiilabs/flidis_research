const [nodeMajor, nodeMinor] = process.versions.node.split('.').map(Number);
if (nodeMajor < 22 || (nodeMajor === 22 && nodeMinor < 13)) {
  console.error(
    `[flidis] Node.js >= 22.13.0 is required for built-in node:sqlite (found v${process.versions.node}).`,
  );
  process.exit(1);
}

const { openFlidisDatabase } = await import('./database.mjs');
const { createFlidisServer } = await import('./http.mjs');
const { assertSafeBinding, createAccessPolicy, parseAllowedOrigins, readApiToken } = await import('./security.mjs');

const DEFAULT_PORT = 8787;
const host = process.env.FLIDIS_HOST || '127.0.0.1';
const port = Number(process.env.FLIDIS_PORT || DEFAULT_PORT);

const token = readApiToken();
const allowedOrigins = parseAllowedOrigins();
assertSafeBinding(host, token);

const dbHandle = openFlidisDatabase();
const server = createFlidisServer(dbHandle, {
  accessPolicy: createAccessPolicy({ allowedOrigins, token }),
});

server.listen(port, host, () => {
  console.log(`[flidis] local SQLite server listening at http://${host}:${port}`);
  console.log(`[flidis] database: ${dbHandle.path}`);
  console.log(`[flidis] allowed origins: ${allowedOrigins.join(', ')}`);
  console.log(`[flidis] API token: ${token ? 'required' : 'not set (origin check only)'}`);
});

function shutdown(signal) {
  console.log(`[flidis] ${signal} received; closing local SQLite server`);
  server.close(() => {
    dbHandle.db.close();
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
