import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const DIST_DIR = path.join(ROOT, 'dist');
const OUT_DIR = path.join(ROOT, 'test-results/screens');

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
  console.error('[test:screens] dist/ missing. Run npm run build first.');
  process.exit(1);
}

mkdirSync(OUT_DIR, { recursive: true });
const { server, port } = await startStaticServer(DIST_DIR);

// Pure headless Metal Chrome (AGENTS.md §6.1: never headless: false!)
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--headless=new', '--use-gl=angle', '--use-angle=metal', '--ignore-gpu-blocklist'],
});

const routes = [
  { name: 'cover-zh', url: '/' },
  { name: 'specimen-zh', url: '/specimen/' },
  { name: 'specimen-en', url: '/en/specimen/' },
];

const viewports = [
  { tag: '1440', width: 1440, height: 900, dpr: 1 },
  { tag: '390', width: 390, height: 844, dpr: 2 },
];

const errors = [];
try {
  // First assert real Metal GPU (not SwiftShader)
  const probeCtx = await browser.newContext();
  const probePage = await probeCtx.newPage();
  const renderer = await probePage.evaluate(() => {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2');
    if (!gl) return 'NO_WEBGL2';
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'masked';
  });
  await probeCtx.close();
  console.log(`[test:screens] GPU renderer: ${renderer}`);
  if (/SwiftShader/i.test(renderer) || !/(Apple|Metal)/i.test(renderer)) {
    throw new Error(`Expected Apple/Metal GPU renderer, got: ${renderer}`);
  }

  for (const theme of ['dark', 'light']) {
    for (const vp of viewports) {
      const context = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
        deviceScaleFactor: vp.dpr,
      });
      await context.addInitScript((t) => {
        localStorage.setItem('ptp:theme', t);
      }, theme);
      const page = await context.newPage();
      const pageErrors = [];
      page.on('pageerror', (e) => pageErrors.push(e.message));
      page.on('console', (msg) => {
        if (msg.type() === 'error') pageErrors.push(msg.text());
      });

      for (const r of routes) {
        await page.goto(`http://127.0.0.1:${port}${r.url}`, { waitUntil: 'networkidle' });
        await page.waitForFunction(() => Boolean(window.__ptp));
        await page.waitForTimeout(300);

        const metrics = await page.evaluate(() => {
          const overflowX = document.documentElement.scrollWidth > window.innerWidth + 1;
          const fitOverflows = [];
          for (const el of document.querySelectorAll('[data-fit]')) {
            if (el.scrollWidth > el.clientWidth + 2) {
              fitOverflows.push(el.textContent?.trim() ?? '');
            }
          }
          const visibleKatex = Array.from(document.querySelectorAll('.katex')).filter((el) => {
            const rect = el.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0;
          }).length;
          return {
            overflowX,
            fitOverflows,
            visibleKatex,
            stats: window.__ptp?.stats(),
            ptpErrors: window.__ptp?.errors().length ?? 0,
          };
        });

        if (metrics.overflowX) errors.push(`${r.name} ${vp.tag} ${theme}: horizontal overflow`);
        if (metrics.visibleKatex > 0) errors.push(`${r.name} ${vp.tag} ${theme}: ${metrics.visibleKatex} visible .katex on default layer`);
        if (metrics.ptpErrors > 0) errors.push(`${r.name} ${vp.tag} ${theme}: ${metrics.ptpErrors} __ptp errors`);
        if (pageErrors.length > 0) errors.push(`${r.name} ${vp.tag} ${theme}: console/page errors: ${pageErrors.join('; ')}`);

        const fullFile = path.join(OUT_DIR, `${r.name}-${vp.tag}-${theme}-1x.png`);
        await page.screenshot({ path: fullFile, fullPage: true });
        console.log(`[test:screens] Saved ${path.relative(ROOT, fullFile)} (overflowX=${metrics.overflowX}, visibleKatex=${metrics.visibleKatex})`);

        // 4x detail closeups on specimen page (1440 only) for lab & Anatomy figure
        if (r.name === 'specimen-zh' && vp.tag === '1440') {
          const labEl = page.locator('[data-lab-id="ch2.airy-mtf"]');
          await labEl.scrollIntoViewIfNeeded();
          await page.waitForTimeout(250);
          await labEl.screenshot({ path: path.join(OUT_DIR, `specimen-lab-${theme}-4x.png`) });

          const figEl = page.locator('#fig-fig00-specimen');
          await figEl.scrollIntoViewIfNeeded();
          await page.waitForTimeout(150);
          await figEl.screenshot({ path: path.join(OUT_DIR, `specimen-fig-${theme}-4x.png`) });
        }
      }
      await context.close();
    }
  }
} finally {
  await browser.close();
  server.close();
}

if (errors.length > 0) {
  for (const e of errors) console.error(`[test:screens] FAIL ${e}`);
  process.exit(1);
}
console.log('[test:screens] PASS — all screenshots captured with 0 errors and 0 overflows.');
