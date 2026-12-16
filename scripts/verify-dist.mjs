import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

const ROOT = process.cwd();
const DIST_DIR = path.join(ROOT, 'dist');

// Hard budgets from spec §1.1 & AGENTS.md §2.5
const MAX_SHELL_JS_GZIP = 45 * 1024;          // 45 KB
const MAX_CHAPTER_ENTRY_JS_GZIP = 60 * 1024;  // 60 KB
const MAX_SINGLE_CHUNK_GZIP = 80 * 1024;      // 80 KB
const MAX_FIRST_PAINT_JS_GZIP = 250 * 1024;   // 250 KB
const MAX_FONT_BYTES = 120 * 1024;            // 120 KB

const EXPECTED_FORMAL_PAGES = [
  'index.html',
  'en/index.html',
  'references/index.html',
  'en/references/index.html',
  '404.html',
  'ch01-light-vision/index.html',
  'ch02-lens-optics/index.html',
  'ch03-aperture-af-is/index.html',
  'ch04-exposure-shutter/index.html',
  'ch05-cmos-sensor/index.html',
  'ch06-raw-isp-frontend/index.html',
  'ch07-color-reconstruction/index.html',
  'ch08-computational-hdr/index.html',
  'ch09-codec-display/index.html',
  'en/ch01-light-vision/index.html',
  'en/ch02-lens-optics/index.html',
  'en/ch03-aperture-af-is/index.html',
  'en/ch04-exposure-shutter/index.html',
  'en/ch05-cmos-sensor/index.html',
  'en/ch06-raw-isp-frontend/index.html',
  'en/ch07-color-reconstruction/index.html',
  'en/ch08-computational-hdr/index.html',
  'en/ch09-codec-display/index.html',
];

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

function checkInternalLinks(rootDir, basePrefix, errors) {
  const normalizedBase = basePrefix.endsWith('/') ? basePrefix : `${basePrefix}/`;
  let linksChecked = 0;

  for (const file of walk(rootDir)) {
    if (!file.endsWith('.html')) continue;
    const rel = path.relative(rootDir, file);
    const html = readFileSync(file, 'utf8');

    for (const [, attr, rawUrl] of html.matchAll(/\b(href|src)=["']([^"']+)["']/g)) {
      if (
        !rawUrl
        || rawUrl.startsWith('#')
        || rawUrl.startsWith('http://')
        || rawUrl.startsWith('https://')
        || rawUrl.startsWith('mailto:')
        || rawUrl.startsWith('data:')
      ) {
        continue;
      }

      const cleanUrl = rawUrl.split('#')[0].split('?')[0];
      if (!cleanUrl) continue;

      if (normalizedBase !== '/' && cleanUrl.startsWith('/') && !cleanUrl.startsWith(normalizedBase)) {
        errors.push(`[base=${normalizedBase}] ${rel}: ${attr}="${rawUrl}" is missing base prefix`);
        continue;
      }

      const stripped = cleanUrl.startsWith(normalizedBase)
        ? cleanUrl.slice(normalizedBase.length)
        : cleanUrl.startsWith('/')
          ? cleanUrl.slice(1)
          : path.posix.join(path.posix.dirname(rel), cleanUrl);

      const targetPath = path.join(rootDir, stripped);
      const exists = existsSync(targetPath)
        && (statSync(targetPath).isFile() || existsSync(path.join(targetPath, 'index.html')));

      linksChecked += 1;
      if (!exists) {
        errors.push(`[base=${normalizedBase}] ${rel}: broken internal ${attr}="${rawUrl}" -> ${stripped}`);
      }
    }
  }
  return linksChecked;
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
  if (rel.includes('specimen')) {
    errors.push(`M0 transition leftover found in dist/: ${rel}`);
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

for (const expected of EXPECTED_FORMAL_PAGES) {
  if (!htmlFiles.includes(expected)) {
    errors.push(`Missing formal HTML page in dist/: ${expected}`);
  }
}

let maxShellGz = 0;
let maxChapterEntryGz = 0;
for (const htmlRel of htmlFiles) {
  const html = readFileSync(path.join(DIST_DIR, htmlRel), 'utf8');
  let pageShellGz = 0;
  for (const [, src] of html.matchAll(/<script[^>]+type="module"[^>]+src="([^"]+)"/g)) {
    const clean = src.replace(/^\//, '');
    const match = jsChunks.find((c) => c.rel === clean || src.endsWith(c.rel));
    if (match) pageShellGz += match.gz;
  }
  // Include any static <link rel="modulepreload"> chunks loaded before first paint
  let preFirstPaintGz = pageShellGz;
  for (const [, href] of html.matchAll(/<link[^>]+rel="modulepreload"[^>]+href="([^"]+)"/g)) {
    const clean = href.replace(/^\//, '');
    const match = jsChunks.find((c) => c.rel === clean || href.endsWith(c.rel));
    if (match) preFirstPaintGz += match.gz;
  }
  if (pageShellGz > maxShellGz) maxShellGz = pageShellGz;
  if (/ch0[1-9]-/.test(htmlRel) && preFirstPaintGz > maxChapterEntryGz) {
    maxChapterEntryGz = preFirstPaintGz;
  }
  if (pageShellGz > MAX_SHELL_JS_GZIP) {
    errors.push(`${htmlRel}: entry shell JS ${(pageShellGz / 1024).toFixed(1)} KB > 45 KB gzip budget`);
  }
  if (/ch0[1-9]-/.test(htmlRel) && preFirstPaintGz > MAX_CHAPTER_ENTRY_JS_GZIP) {
    errors.push(`${htmlRel}: chapter pre-first-paint JS ${(preFirstPaintGz / 1024).toFixed(1)} KB > 60 KB gzip budget`);
  }
  if (preFirstPaintGz > MAX_FIRST_PAINT_JS_GZIP) {
    errors.push(`${htmlRel}: first-paint JS ${(preFirstPaintGz / 1024).toFixed(1)} KB > 250 KB gzip budget`);
  }
}

const rootLinks = checkInternalLinks(DIST_DIR, '/', errors);

// Verify subpath compatibility: PTP_BASE=/photon-to-pixel/
const subpathOut = path.join(ROOT, '.cache/dist-subpath');
rmSync(subpathOut, { recursive: true, force: true });
const subBuild = spawnSync('npm', ['run', 'build', '--workspace', '@ptp/site'], {
  cwd: ROOT,
  env: {
    ...process.env,
    PTP_BASE: '/photon-to-pixel/',
    PTP_OUT_DIR: '../.cache/dist-subpath',
  },
  encoding: 'utf8',
});

let subpathLinks = 0;
if (subBuild.status !== 0) {
  errors.push(`PTP_BASE=/photon-to-pixel/ build failed:\n${subBuild.stderr || subBuild.stdout}`);
} else {
  subpathLinks = checkInternalLinks(subpathOut, '/photon-to-pixel/', errors);
  const sampleHtml = readFileSync(path.join(subpathOut, 'index.html'), 'utf8');
  if (!sampleHtml.includes('/photon-to-pixel/ch01-light-vision/')) {
    errors.push('PTP_BASE=/photon-to-pixel/ index.html missing base-prefixed chapter link');
  }
}
rmSync(subpathOut, { recursive: true, force: true });

const totalJsGz = jsChunks.reduce((sum, c) => sum + c.gz, 0);
const largestChunk = jsChunks.slice().sort((a, b) => b.gz - a.gz)[0];
console.log(`[check:budget] HTML pages: ${htmlFiles.length} (22 formal pages + 404.html)`);
console.log(`[check:budget] Internal links verified: ${rootLinks} (base=/) + ${subpathLinks} (base=/photon-to-pixel/)`);
console.log(`[check:budget] Max entry shell JS: ${(maxShellGz / 1024).toFixed(1)} KB gzip (<= 45.0 KB)`);
console.log(`[check:budget] Max chapter pre-first-paint JS: ${(maxChapterEntryGz / 1024).toFixed(1)} KB gzip (<= 60.0 KB)`);
console.log(`[check:budget] Largest JS chunk: ${largestChunk?.rel} ${(largestChunk ? largestChunk.gz / 1024 : 0).toFixed(1)} KB gzip (<= 80.0 KB)`);
console.log(`[check:budget] Total JS chunks: ${jsChunks.length} (${(totalJsGz / 1024).toFixed(1)} KB gzip across all lazy chunks)`);
console.log(`[check:budget] Heading woff2 subsets (${fontFiles.length}):`);
for (const f of fontFiles.sort((a, b) => a.rel.localeCompare(b.rel))) {
  console.log(`  - ${f.rel}: ${(f.size / 1024).toFixed(1)} KB`);
}

if (errors.length > 0) {
  for (const e of errors) console.error(`[check:budget] FAIL ${e}`);
  process.exit(1);
}
console.log('[check:budget] PASS — pure static dist/, root & subpath links valid, all JS & font budgets within limits.');
