/**
 * Docs consistency check for retired session-timing constants
 * (2026-06-11 review, P2). The 2026-06-10 PI decision moved the measurement
 * design from 240 s / callouts 30,100,170 / 60 s windows to
 * 180 s / 30,80,130 / contiguous 50 s windows. The 2026-06-15 PI decision
 * then shrank the windows to 45 s with a 5 s rest gap between each window's
 * expiry and the next onset (onsets unchanged at 30/80/130; windows close at
 * 75/125/175; final window closes 5 s before the 180 s trial end). Live,
 * protocol-facing docs must not mention the retired values; historical records
 * (audits, retros, sprint reviews, dated methodological reviews, conference
 * figure archives, superpowers specs/plans) are exempt as point-in-time
 * documents.
 *
 * Run: node scripts/check-doc-timing.mjs   (npm run check:docs)
 * Exits 1 listing file:line for every live-doc match.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const DOCS = join(ROOT, 'docs');

// Directories whose contents are historical records, not live protocol docs.
const EXEMPT_DIRS = new Set(['reports']);
// Dated point-in-time files exempt by name.
const EXEMPT_FILE_PATTERNS = [/methodological-review/i];

const RETIRED = [
  { re: /\b240 s\b|\b240 seconds\b|\(240 s\)/, label: '240 s session length' },
  { re: /\bfour minutes\b/i, label: '"four minutes" session length' },
  { re: /60 s response window|60 s window|onset \+ 60 s/, label: '60 s response window' },
  { re: /30, ?100, ?170/, label: 'retired callout onsets 30/100/170' },
  { re: /@ ?t? ?= ?100\b|ALT @ 100|@ ?t? ?= ?170\b|HDG @ 170/, label: 'retired ALT/HDG slot times' },
  { re: /50 ?s (response )?window|50[- ]second|contiguous 50|onset \+ 50 ?s/i, label: 'retired 50 s callout window (now 45 s + 5 s gap)' },
];

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      if (EXEMPT_DIRS.has(name)) continue;
      yield* walk(full);
    } else if (name.endsWith('.md')) {
      if (EXEMPT_FILE_PATTERNS.some(p => p.test(name))) continue;
      yield full;
    }
  }
}

const hits = [];
const filesToScan = [join(ROOT, 'README.md'), ...walk(DOCS)];
for (const file of filesToScan) {
  const lines = readFileSync(file, 'utf-8').split('\n');
  lines.forEach((line, i) => {
    // Lines that explicitly mark the old values as revised/superseded are
    // allowed to mention them (forward notes, revision banners).
    if (/revis|superseded|was 240|from 240|preserved in git history|retired/i.test(line)) return;
    for (const { re, label } of RETIRED) {
      if (re.test(line)) {
        hits.push(`${relative(ROOT, file).split(sep).join('/')}:${i + 1}  [${label}]  ${line.trim().slice(0, 120)}`);
      }
    }
  });
}

if (hits.length > 0) {
  console.error(`Retired timing constants found in ${hits.length} live-doc line(s):\n`);
  for (const h of hits) console.error('  ' + h);
  console.error('\nCurrent design: 180 s sessions, callouts t = 30/80/130 s, 45 s windows with a 5 s rest gap (windows close at 75/125/175; src/app/scenarios/defaults.ts).');
  process.exit(1);
}
console.log('check-doc-timing: no retired timing constants in live docs.');
