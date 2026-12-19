import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';

const HELP = `
Run the FLIDIS local development stack.

Starts:
  - local SQLite API server on http://127.0.0.1:8787
  - Vite app server on http://127.0.0.1:5173

Environment:
  FLIDIS_DB_PATH              SQLite file path, default data/flidis.sqlite
  FLIDIS_HOST                 API host, default 127.0.0.1
  FLIDIS_PORT                 API port, default 8787
  VITE_FLIDIS_API_BASE_URL    Browser API base URL, default http://127.0.0.1:8787
  FLIDIS_ALLOWED_ORIGINS      Comma-separated browser origins the API accepts,
                              default http://127.0.0.1:5173,http://localhost:5173
                              (plus :4173 for vite preview)
  FLIDIS_API_TOKEN            Bearer token the API requires; a random one is
                              generated per run when unset and passed to the
                              app as VITE_FLIDIS_API_TOKEN
`.trim();

if (process.argv.includes('--help') || process.argv.includes('-h')) {
  console.log(HELP);
  process.exit(0);
}

// One shared secret per run: the API requires it, the app sends it. Reuse a
// token the caller already set so a separately started server still matches.
const apiToken = process.env.FLIDIS_API_TOKEN?.trim() || randomBytes(32).toString('hex');
const childEnv = {
  ...process.env,
  FLIDIS_API_TOKEN: apiToken,
  VITE_FLIDIS_API_TOKEN: apiToken,
};

const isWindows = process.platform === 'win32';
// Node 22.4.1+ refuses to spawn .cmd / .bat files without shell:true
// (CVE-2024-27980 hardening). The follow-up DEP0190 deprecation warns
// against passing an args array under shell:true (args aren't escaped),
// so on Windows we pass the whole command as a single string with no
// user-controlled content. On POSIX npm is a real binary, so shell stays
// off and the args-array form keeps argv handling explicit.
const viteChild = isWindows
  ? spawn('npm.cmd run dev:app -- --host 127.0.0.1', {
      stdio: 'inherit',
      env: childEnv,
      shell: true,
    })
  : spawn('npm', ['run', 'dev:app', '--', '--host', '127.0.0.1'], {
      stdio: 'inherit',
      env: childEnv,
    });
const children = [
  spawn(process.execPath, ['src/server/index.mjs'], {
    stdio: 'inherit',
    env: childEnv,
  }),
  viteChild,
];

let shuttingDown = false;

for (const child of children) {
  child.on('exit', (code, signal) => {
    if (shuttingDown) return;
    if (code === 0 || signal) return;
    shuttingDown = true;
    for (const other of children) {
      if (other !== child && other.exitCode === null) other.kill('SIGTERM');
    }
    process.exit(code ?? 1);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    if (child.exitCode === null) child.kill(signal);
  }
}
