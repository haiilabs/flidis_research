/**
 * Public-repository hygiene guard.
 *
 * Scans tracked/workspace files (excluding node_modules, .git, dist, data,
 * public/mediapipe) to catch accidental leakage of:
 *   - real MSc participant identifiers (FLIDIS001..FLIDIS099)
 *   - private notes / memory tokens (e.g. `[[project_...]]`)
 *   - local SQLite databases or participant demography dumps
 *   - local agent state (.claude/) or LaTeX PDF build intermediates
 *
 * Run: node scripts/check-public-hygiene.mjs  (npm run check:hygiene)
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative, sep } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'data', '.vite', 'coverage']);
const TEXT_EXTS = new Set([
  '.ts', '.tsx', '.js', '.mjs', '.cjs', '.json', '.md', '.yml', '.yaml',
  '.css', '.html', '.py', '.csv', '.txt', '.cff', '.sh',
]);

const FORBIDDEN_PATHS = [
  { re: /(^|\/)\.claude(\/|$)/, label: 'local .claude/ tool state' },
  { re: /(^|\/)\.pdf-build(\/|$)/, label: 'LaTeX .pdf-build/ intermediates' },
  { re: /(^|\/)(cohort_report|hypothesis_report)(\/|$)/, label: 'generated MSc cohort/hypothesis report' },
  { re: /\.sqlite(-wal|-shm)?$/i, label: 'SQLite database file' },
  { re: /demography_data\.json$/i, label: 'participant demography file' },
  { re: /raw_participant_data_MSc/i, label: 'raw participant export directory' },
];

const FORBIDDEN_ANYWHERE = [
  { re: /\[\[project_/, label: 'private internal memory link' },
  { re: /\[\[scenario-authoring-audience\]\]|scenario-authoring-audience/, label: 'private memory reference' },
];

const DATA_EXTS = new Set(['.csv', '.tsv', '.json']);
const FORBIDDEN_IN_DATA = [
  { re: /\bFLIDIS0\d{2}\b/, label: 'real MSc participant ID (FLIDIS0xx) in data file' },
];

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const rel = relative(ROOT, full).split(sep).join('/');
    if (rel === 'public/mediapipe') continue;
    const st = statSync(full);
    if (st.isDirectory()) {
      if (SKIP_DIRS.has(name)) continue;
      for (const rule of FORBIDDEN_PATHS) {
        if (rule.re.test(rel)) {
          violations.push(`${rel}  [${rule.label}]`);
        }
      }
      yield* walk(full);
    } else {
      yield { full, rel };
    }
  }
}

const violations = [];

for (const { full, rel } of walk(ROOT)) {
  if (rel === 'scripts/check-public-hygiene.mjs') continue;
  for (const rule of FORBIDDEN_PATHS) {
    if (rule.re.test(rel)) {
      violations.push(`${rel}  [${rule.label}]`);
    }
  }
  const ext = extname(full).toLowerCase();
  if (!TEXT_EXTS.has(ext)) continue;
  const rules = DATA_EXTS.has(ext)
    ? [...FORBIDDEN_ANYWHERE, ...FORBIDDEN_IN_DATA]
    : FORBIDDEN_ANYWHERE;
  const lines = readFileSync(full, 'utf-8').split('\n');
  lines.forEach((line, idx) => {
    for (const rule of rules) {
      if (rule.re.test(line)) {
        violations.push(`${rel}:${idx + 1}  [${rule.label}]  ${line.trim().slice(0, 120)}`);
      }
    }
  });
}

if (violations.length > 0) {
  console.error(`Public hygiene check failed with ${violations.length} finding(s):\n`);
  for (const v of violations) console.error('  ' + v);
  process.exit(1);
}

console.log('check-public-hygiene: clean (no participant IDs, local DBs, or private tokens found).');
