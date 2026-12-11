import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { chromium } from 'playwright';
import lighthouse from 'lighthouse';

const ROOT = process.cwd();
const DIST_DIR = path.join(ROOT, 'dist');
const OUT_DIR = path.join(ROOT, 'test-results/perf');

const SLUGS = [
  'ch01-light-vision',
  'ch02-lens-optics',
  'ch03-aperture-af-is',
  'ch04-exposure-shutter',
  'ch05-cmos-sensor',
  'ch06-raw-isp-frontend',
  'ch07-color-reconstruction',
  'ch08-computational-hdr',
  'ch09-codec-display',
];

const ALL_22_ROUTES = [
  '/',
  '/en/',
  ...SLUGS.map((s) => `/${s}/`),
  ...SLUGS.map((s) => `/en/${s}/`),
  '/references/',
  '/en/references/',
];

const LH_ROUTES = [
  '/',
  '/ch01-light-vision/',
  '/ch02-lens-optics/',
  '/ch03-aperture-af-is/',
  '/ch04-exposure-shutter/',
  '/ch05-cmos-sensor/',
  '/ch06-raw-isp-frontend/',
  '/ch07-color-reconstruction/',
  '/ch08-computational-hdr/',
  '/ch09-codec-display/',
  '/references/',
];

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

const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.svg', '.json']);

function startStaticServer(rootDir) {
  return new Promise((resolve) => {
    const gzCache = new Map();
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
      const acceptEnc = String(req.headers['accept-encoding'] || '');
      const headers = {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Cache-Control': 'no-store',
      };
      if (COMPRESSIBLE.has(ext) && acceptEnc.includes('gzip')) {
        let buf = gzCache.get(filePath);
        if (!buf) {
          buf = gzipSync(readFileSync(filePath));
          gzCache.set(filePath, buf);
        }
        headers['Content-Encoding'] = 'gzip';
        res.writeHead(200, headers);
        res.end(buf);
        return;
      }
      res.writeHead(200, headers);
      res.end(readFileSync(filePath));
    });
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, port: server.address().port });
    });
  });
}

function median(values) {
  const s = values.slice().sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

if (!existsSync(DIST_DIR)) {
  console.error('[bench:perf:load] dist/ missing. Run npm run build first.');
  process.exit(1);
}

mkdirSync(OUT_DIR, { recursive: true });
const { server, port } = await startStaticServer(DIST_DIR);
const baseUrl = `http://127.0.0.1:${port}`;

// Pick a dedicated CDP remote debugging port for async Lighthouse 13
const dbgPort = 9300 + Math.floor(Math.random() * 500);

// Pure headless Metal Chrome (AGENTS.md §6.1: never headless: false!)
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: [
    '--headless=new',
    '--use-gl=angle',
    '--use-angle=metal',
    '--ignore-gpu-blocklist',
    `--remote-debugging-port=${dbgPort}`,
  ],
});

const failures = [];
const pageReports = [];
const lhReports = [];
let gpuRenderer = 'unknown';

try {
  // 1. Assert real Apple/Metal GPU (never SwiftShader)
  const probeCtx = await browser.newContext();
  const probePage = await probeCtx.newPage();
  gpuRenderer = await probePage.evaluate(() => {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2');
    if (!gl) return 'NO_WEBGL2';
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const r = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'masked';
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return r;
  });
  await probeCtx.close();
  console.log(`[bench:perf:load] GPU renderer: ${gpuRenderer}`);
  if (/SwiftShader/i.test(gpuRenderer) || !/(Apple|Metal)/i.test(gpuRenderer)) {
    throw new Error(`Expected Apple/Metal GPU renderer, got: ${gpuRenderer}`);
  }

  // 2. Cold-cache 22-page first-paint interactive (1 warmup discarded + 5 runs P50, 10 Mbps / 40 ms RTT)
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 40,
    downloadThroughput: (10 * 1024 * 1024) / 8, // 10 Mbps
    uploadThroughput: (5 * 1024 * 1024) / 8,
  });

  await page.addInitScript(() => {
    window.__perfMetrics = { lcp: 0, cls: 0, longTasks: [] };
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          window.__perfMetrics.lcp = Math.max(window.__perfMetrics.lcp, e.startTime);
        }
      }).observe({ type: 'largest-contentful-paint', buffered: true });
    } catch {}
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          if (!e.hadRecentInput) window.__perfMetrics.cls += e.value;
        }
      }).observe({ type: 'layout-shift', buffered: true });
    } catch {}
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          window.__perfMetrics.longTasks.push({ start: e.startTime, end: e.startTime + e.duration });
        }
      }).observe({ type: 'longtask', buffered: true });
    } catch {}
  });

  for (const route of ALL_22_ROUTES) {
    const runInteractives = [];
    let bestCls = 0;
    let jsBytes = 0;
    let fontBytes = 0;
    let katexFontBytes = 0;

    // 1 warmup (i=0, discarded) + 5 measured cold runs (i=1..5)
    for (let i = 0; i < 6; i += 1) {
      const resources = [];
      const onResp = async (res) => {
        const type = res.request().resourceType();
        if (type !== 'script' && type !== 'font') return;
        const url = res.url();
        let bytes = 0;
        try {
          const buf = await res.body();
          bytes = type === 'script' ? gzipSync(buf).byteLength : buf.byteLength;
        } catch {
          bytes = 0;
        }
        resources.push({ type, url, bytes, ts: Date.now() });
      };
      page.on('response', onResp);

      await page.goto(`${baseUrl}${route}`, { waitUntil: 'load' });
      await page.waitForFunction(() => performance.getEntriesByName('ptp:interactive').length > 0, { timeout: 10000 });
      // Wait quiet window for LCP & any longtask observation
      await page.waitForTimeout(350);
      page.off('response', onResp);

      const m = await page.evaluate(() => {
        const mark = performance.getEntriesByName('ptp:interactive')[0]?.startTime ?? 0;
        const fcp = performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0;
        const lcp = Math.max(window.__perfMetrics.lcp, fcp);
        const cls = window.__perfMetrics.cls;
        let interactive = Math.max(mark, lcp);
        for (const lt of window.__perfMetrics.longTasks) {
          if (lt.start < interactive + 1000 && lt.end > interactive) {
            interactive = lt.end;
          }
        }
        return { interactive, lcp, mark, cls };
      });

      if (i > 0) {
        runInteractives.push(m.interactive);
        bestCls = Math.max(bestCls, m.cls);
        if (i === 5) {
          jsBytes = resources.filter((r) => r.type === 'script').reduce((s, r) => s + r.bytes, 0);
          fontBytes = resources.filter((r) => r.type === 'font').reduce((s, r) => s + r.bytes, 0);
          katexFontBytes = resources
            .filter((r) => r.type === 'font' && /KaTeX/i.test(r.url))
            .reduce((s, r) => s + r.bytes, 0);
        }
      }
    }

    const p50Ms = Number(median(runInteractives).toFixed(1));
    const clsVal = Number(bestCls.toFixed(5));
    const jsKb = Number((jsBytes / 1024).toFixed(1));
    const fontKb = Number((fontBytes / 1024).toFixed(1));

    pageReports.push({ route, p50Ms, cls: clsVal, jsKb, fontKb, katexFontBytes });
    console.log(
      `[bench:perf:load] ${route.padEnd(32)} P50=${String(p50Ms).padStart(6)}ms  CLS=${clsVal.toFixed(4)}  JS=${String(jsKb).padStart(5)}KB  Font=${String(fontKb).padStart(5)}KB  KaTeXFont=${katexFontBytes}B`,
    );

    if (p50Ms > 1500) failures.push(`${route}: P50 interactive ${p50Ms}ms > 1500ms`);
    if (clsVal > 0.02) failures.push(`${route}: CLS ${clsVal} > 0.02`);
    if (jsBytes > 250 * 1024) failures.push(`${route}: first-paint JS ${jsKb}KB > 250KB`);
    if (fontBytes > 120 * 1024) failures.push(`${route}: heading font ${fontKb}KB > 120KB`);
    if (katexFontBytes > 0) failures.push(`${route}: collapsed KaTeX font downloaded ${katexFontBytes}B > 0`);
  }
  await context.close();

  // 3. Async Lighthouse 13 desktop audit (AGENTS.md §6.2: async API, never execFileSync!)
  for (const route of LH_ROUTES) {
    const result = await lighthouse(`${baseUrl}${route}`, {
      port: dbgPort,
      output: 'json',
      logLevel: 'error',
      onlyCategories: ['performance'],
      formFactor: 'desktop',
      screenEmulation: { disabled: true },
      throttling: {
        rttMs: 40,
        throughputKbps: 10240,
        cpuSlowdownMultiplier: 1,
        requestLatencyMs: 0,
        downloadThroughputKbps: 0,
        uploadThroughputKbps: 0,
      },
    });
    const lhr = result?.lhr;
    const perfScore = Math.round((lhr?.categories?.performance?.score ?? 0) * 100);
    const tbtMs = Number((lhr?.audits?.['total-blocking-time']?.numericValue ?? 999).toFixed(1));
    const cls = Number((lhr?.audits?.['cumulative-layout-shift']?.numericValue ?? 9).toFixed(4));
    lhReports.push({ route, perfScore, tbtMs, cls });
    console.log(`[bench:perf:lh13] ${route.padEnd(32)} Score=${perfScore}  TBT=${tbtMs}ms  CLS=${cls}`);
    if (tbtMs > 150) failures.push(`LH13 ${route}: TBT ${tbtMs}ms > 150ms`);
    if (cls > 0.02) failures.push(`LH13 ${route}: CLS ${cls} > 0.02`);
  }
} finally {
  await browser.close();
  server.close();
}

const report = {
  timestamp: new Date().toISOString(),
  gpuRenderer,
  pages: pageReports,
  lighthouse13: lhReports,
  failures,
};
writeFileSync(path.join(OUT_DIR, 'load-report.json'), `${JSON.stringify(report, null, 2)}\n`);

if (failures.length > 0) {
  for (const f of failures) console.error(`[bench:perf:load] FAIL ${f}`);
  process.exit(1);
}
console.log('[bench:perf:load] PASS — all 22 pages <= 1.5s P50, CLS <= 0.02, JS <= 250KB, Font <= 120KB, LH13 TBT <= 150ms.');
