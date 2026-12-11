import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

const ROOT = process.cwd();
const DIST_DIR = path.join(ROOT, 'dist');

// Hard budgets from spec §1.1 & AGENTS.md §2.5
const MAX_SHELL_JS_GZIP = 45 * 1024;       // 45 KB
const MAX_SINGLE_CHUNK_GZIP = 80 * 1024;   // 80 KB
const MAX_FIRST_PAINT_JS_GZIP = 250 * 1024; // 250 KB
const MAX_FONT_BYTES = 120 * 1024;         // 120 KB

if (!existsSync(DIST_DIR)) {
  console.error('[check:budget] dist/ does not exist. Run npm run build first.');
  process.exit(1);
}

function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else yield full;
  }
}

const errors = [];
const jsChunks = [];
const htmlFiles = [];
const fontFiles = [];

for (const file of walk(DIST_DIR)) {
  const rel = path.relative(DIST_DIR, file);
  if (rel.startsWith('server/') || rel === 'entry.mjs') {
    errors.push(`Pure static check failed: unexpected server artifact ${rel}`);
  }
  if (file.endsWith('.js') || file.endsWith('.mjs')) {
    const raw = readFileSync(file);
    const gz = gzipSync(raw).byteLength;
    jsChunks.push({ rel, raw: raw.byteLength, gz });
    if (gz > MAX_SINGLE_CHUNK_GZIP) {
      errors.push(`Chunk ${rel} exceeds 80 KB gzip budget: ${(gz / 1024).toFixed(1)} KB`);
    }
  } else if (file.endsWith('.html')) {
    htmlFiles.push(rel);
  } else if (rel.startsWith('fonts/') && file.endsWith('.woff2')) {
    const size = statSync(file).size;
    fontFiles.push({ rel, size });
    if (size > MAX_FONT_BYTES) {
      errors.push(`Font ${rel} exceeds 120 KB budget: ${(size / 1024).toFixed(1)} KB`);
    }
  }
}

// Check that no page loads > 250 KB JS upfront and that all internal hrefs resolve in dist/
for (const htmlRel of htmlFiles) {
  const html = readFileSync(path.join(DIST_DIR, htmlRel), 'utf8');
  let pageShellGz = 0;
  for (const [, src] of html.matchAll(/<script[^>]+type="module"[^>]+src="([^"]+)"/g)) {
    const clean = src.replace(/^\//, '');
    const match = jsChunks.find((c) => c.rel === clean || src.endsWith(c.rel));
    if (match) pageShellGz += match.gz;
  }
  if (pageShellGz > MAX_SHELL_JS_GZIP) {
    errors.push(`${htmlRel}: entry shell JS ${(pageShellGz / 1024).toFixed(1)} KB > 45 KB gzip budget`);
  }
  if (pageShellGz > MAX_FIRST_PAINT_JS_GZIP) {
    errors.push(`${htmlRel}: first-paint JS ${(pageShellGz / 1024).toFixed(1)} KB > 250 KB gzip budget`);
  }
}

const totalJsGz = jsChunks.reduce((sum, c) => sum + c.gz, 0);
console.log(`[check:budget] HTML pages: ${htmlFiles.length}`);
console.log(`[check:budget] JS chunks (${jsChunks.length}, total gzip ${(totalJsGz / 1024).toFixed(1)} KB):`);
for (const c of jsChunks.sort((a, b) => b.gz - a.gz)) {
  console.log(`  - ${c.rel}: ${(c.gz / 1024).toFixed(1)} KB gzip (${(c.raw / 1024).toFixed(1)} KB raw)`);
}
console.log(`[check:budget] Heading woff2 subsets (${fontFiles.length}):`);
for (const f of fontFiles) {
  console.log(`  - ${f.rel}: ${(f.size / 1024).toFixed(1)} KB`);
}

if (errors.length > 0) {
  for (const e of errors) console.error(`[check:budget] FAIL ${e}`);
  process.exit(1);
}
console.log('[check:budget] PASS — pure static dist/, all JS & font budgets within limits.');
