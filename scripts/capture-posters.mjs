import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const DIST_DIR = path.join(ROOT, 'dist');
const POSTERS_DIR = path.join(ROOT, 'site/public/posters');
const LABS_DIR = path.join(ROOT, 'site/src/labs');

const CHAPTER_ROUTES = {
  1: '/ch01-light-vision/',
  2: '/ch02-lens-optics/',
  3: '/ch03-aperture-af-is/',
  4: '/ch04-exposure-shutter/',
  5: '/ch05-cmos-sensor/',
  6: '/ch06-raw-isp-frontend/',
  7: '/ch07-color-reconstruction/',
  8: '/ch08-computational-hdr/',
  9: '/ch09-codec-display/',
};

// IsoGlLayer labs composite WebGL2 sandwiched between back/front Anatomy SVGs.
const ISO_GL_LABS = new Set(['ch3.pdaf-cdaf', 'ch5.pixel-stack-cds']);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.png': 'image/png',
  '.avif': 'image/avif',
  '.json': 'application/json',
};

/** Derive the authoritative GL lab target roster directly from site/src/labs/star/manifest.ts */
function discoverGlTargets() {
  const dirs = readdirSync(LABS_DIR)
    .filter((d) => d !== 'shared' && statSync(path.join(LABS_DIR, d)).isDirectory())
    .sort();
  const targets = [];
  for (const dir of dirs) {
    const manifestPath = path.join(LABS_DIR, dir, 'manifest.ts');
    if (!existsSync(manifestPath)) continue;
    const src = readFileSync(manifestPath, 'utf8');
    const idMatch = src.match(/id:\s*'([^']+)'/);
    const chMatch = src.match(/chapter:\s*(\d+)/);
    const engMatch = src.match(/engines:\s*\[([^\]]+)\]/);
    if (!idMatch || !chMatch || !engMatch) {
      throw new Error(`[posters:capture] Could not parse manifest metadata in ${manifestPath}`);
    }
    const labId = idMatch[1];
    const chapter = Number(chMatch[1]);
    const engines = engMatch[1]
      .split(',')
      .map((s) => s.replace(/['"\s]/g, ''))
      .filter(Boolean);
    if (!engines.includes('gl')) continue;
    const route = CHAPTER_ROUTES[chapter];
    if (!route) {
      throw new Error(`[posters:capture] Unknown chapter ${chapter} for ${labId}`);
    }
    const selector = ISO_GL_LABS.has(labId)
      ? `[data-lab-id="${labId}"] .ptp-iso-stage`
      : `[data-lab-id="${labId}"] [data-lab-canvas]`;
    targets.push({ labId, route, selector });
  }
  return targets;
}

/** Verify ISO BMFF AVIF header (`ftyp` box containing `avif` or `avis` brand, never PNG). */
function assertValidAvif(filePath) {
  const buf = readFileSync(filePath);
  if (buf.length < 32) {
    throw new Error(`[posters:capture] AVIF too small (${buf.length} bytes): ${filePath}`);
  }
  // Reject PNG magic explicitly
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    throw new Error(`[posters:capture] Refusing PNG bytes masquerading as AVIF: ${filePath}`);
  }
  const boxType = buf.subarray(4, 8).toString('ascii');
  if (boxType !== 'ftyp') {
    throw new Error(`[posters:capture] Invalid AVIF header (box=${JSON.stringify(boxType)}, expected "ftyp"): ${filePath}`);
  }
  const boxSize = Math.min(buf.length, buf.readUInt32BE(0) || 32);
  const ftypPayload = buf.subarray(8, boxSize).toString('ascii');
  if (!ftypPayload.includes('avif') && !ftypPayload.includes('avis')) {
    throw new Error(`[posters:capture] Missing avif/avis brand in ftyp box (${JSON.stringify(ftypPayload)}): ${filePath}`);
  }
}

function startStaticServer(rootDir) {
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      let filePath = path.join(rootDir, decodeURIComponent(urlPath));
      if (existsSync(filePath) && statSync(filePath).isDirectory()) {
        filePath = path.join(filePath, 'index.html');
      }
      if (!existsSync(filePath)) {
        res.writeHead(404);
        res.end('Not Found');
        return;
      }
      const ext = path.extname(filePath);
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      res.end(readFileSync(filePath));
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

if (!existsSync(DIST_DIR)) {
  console.error('[posters:capture] dist/ missing. Run npm run build first.');
  process.exit(1);
}

// Fail fast if ffmpeg is missing
try {
  execFileSync('ffmpeg', ['-version'], { stdio: 'pipe' });
} catch (err) {
  console.error('[posters:capture] ffmpeg is required to encode genuine AVIF posters:', err instanceof Error ? err.message : String(err));
  process.exit(1);
}

const ALL_TARGETS = discoverGlTargets();
if (ALL_TARGETS.length === 0) {
  console.error('[posters:capture] No WebGL2 labs discovered from manifests.');
  process.exit(1);
}

const missingRoutes = ALL_TARGETS.filter(
  (t) => !existsSync(path.join(DIST_DIR, t.route.replace(/^\//, ''), 'index.html')),
);
if (missingRoutes.length > 0) {
  console.error(
    `[posters:capture] Missing built chapter routes in dist/: ${missingRoutes.map((t) => `${t.labId} (${t.route})`).join(', ')}`,
  );
  process.exit(1);
}

mkdirSync(POSTERS_DIR, { recursive: true });
const { server, port } = await startStaticServer(DIST_DIR);

// Pure headless Metal Chrome (AGENTS.md §6.1: never headless: false!)
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--headless=new', '--use-gl=angle', '--use-angle=metal', '--ignore-gpu-blocklist'],
});

try {
  for (const theme of ['dark', 'light']) {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
    });
    await context.addInitScript((t) => {
      localStorage.setItem('ptp:theme', t);
    }, theme);
    const page = await context.newPage();

    let currentRoute = '';
    for (const target of ALL_TARGETS) {
      if (currentRoute !== target.route) {
        await page.goto(`http://127.0.0.1:${port}${target.route}`, { waitUntil: 'networkidle' });
        await page.waitForFunction(() => Boolean(window.__ptp));
        currentRoute = target.route;
      }

      const loc = page.locator(target.selector).first();
      await loc.scrollIntoViewIfNeeded();
      await page.waitForFunction(
        (id) => {
          const el = document.querySelector(`[data-lab-id="${id}"]`);
          return el && (el.dataset.state === 'active' || el.dataset.state === 'ready');
        },
        target.labId,
        { timeout: 10000 },
      );
      await page.waitForTimeout(420);

      // Capture PNG then transcode to genuine compact AVIF via ffmpeg.
      // Write to a temp AVIF first so a failed encode never corrupts or replaces a valid existing poster.
      const tmpPng = path.join(POSTERS_DIR, `.${target.labId}-${theme}.tmp.png`);
      const tmpAvif = path.join(POSTERS_DIR, `.${target.labId}-${theme}.tmp.avif`);
      const outPath = path.join(POSTERS_DIR, `${target.labId}-${theme}.avif`);
      const pngBuf = await loc.screenshot({ type: 'png' });
      writeFileSync(tmpPng, pngBuf);
      try {
        execFileSync(
          'ffmpeg',
          [
            '-y', '-i', tmpPng,
            '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
            '-frames:v', '1',
            '-c:v', 'libsvtav1',
            '-pix_fmt', 'yuv420p',
            '-crf', '30',
            '-f', 'avif',
            tmpAvif,
          ],
          { stdio: 'pipe' },
        );
        assertValidAvif(tmpAvif);
        renameSync(tmpAvif, outPath);
      } catch (err) {
        rmSync(tmpAvif, { force: true });
        throw new Error(
          `[posters:capture] AVIF encode failed for ${target.labId} (${theme}): ${err instanceof Error ? err.message : String(err)}`,
        );
      } finally {
        rmSync(tmpPng, { force: true });
      }
      const bytes = statSync(outPath).size;
      console.log(`[posters:capture] Wrote genuine AVIF ${path.relative(ROOT, outPath)} (${(bytes / 1024).toFixed(1)} KB)`);
    }
    await context.close();
  }
  console.log(`[posters:capture] Completed ${ALL_TARGETS.length * 2} AVIF posters for ${ALL_TARGETS.length} WebGL2 labs.`);
} finally {
  await browser.close();
  server.close();
}
