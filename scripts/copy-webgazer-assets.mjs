/**
 * Vendor WebGazer's MediaPipe FaceMesh assets into public/ so they are served
 * locally (offline) instead of 404-ing under the bundler. WebGazer's default
 * faceMeshSolutionPath is "./mediapipe/face_mesh"; the adapter points it at the
 * absolute "/mediapipe/face_mesh", which Vite serves from public/.
 *
 * Run on install (postinstall) and before dev/build so a fresh clone Just Works
 * without committing ~16 MB of binaries. Idempotent; skips up-to-date files.
 */
import { mkdirSync, readdirSync, copyFileSync, statSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'node_modules', 'webgazer', 'dist', 'mediapipe', 'face_mesh');
const dest = join(root, 'public', 'mediapipe', 'face_mesh');
const SKIP = new Set(['README.md', 'index.d.ts', 'package.json']);

if (!existsSync(src)) {
  console.warn('[webgazer-assets] webgazer not installed yet — skipping asset copy.');
  process.exit(0);
}

mkdirSync(dest, { recursive: true });
let copied = 0;
for (const name of readdirSync(src)) {
  if (SKIP.has(name)) continue;
  const from = join(src, name);
  const to = join(dest, name);
  if (existsSync(to) && statSync(to).size === statSync(from).size) continue; // up to date
  copyFileSync(from, to);
  copied += 1;
}
console.log(`[webgazer-assets] face_mesh assets ready in public/ (${copied} copied/updated).`);
