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

const ROUTES = [
  { name: 'cover-zh', url: '/' },
  { name: 'cover-en', url: '/en/' },
  ...SLUGS.map((s) => ({ name: `${s}-zh`, url: `/${s}/` })),
  ...SLUGS.map((s) => ({ name: `${s}-en`, url: `/en/${s}/` })),
  { name: 'references-zh', url: '/references/' },
  { name: 'references-en', url: '/en/references/' },
];

// High-DPI 4x detail closeups of representative labs & Hero Anatomy plates
const CLOSEUPS = [
  { routeName: 'cover-zh', tag: 'cover-hero', selector: '.ptp-hero' },
  { routeName: 'ch02-lens-optics-zh', tag: 'ch2-double-gauss', selector: '[data-lab-id="ch2.raytrace-double-gauss"]' },
  { routeName: 'ch03-aperture-af-is-zh', tag: 'ch3-fig31-iris', selector: '[data-lab-id="ch3.iris-bokeh"]' },
  { routeName: 'ch03-aperture-af-is-zh', tag: 'ch3-fig32-pdaf', selector: '[data-lab-id="ch3.pdaf-cdaf"]' },
  { routeName: 'ch03-aperture-af-is-zh', tag: 'ch3-fig33-ibis', selector: '[data-lab-id="ch3.ibis-stage"]' },
  { routeName: 'ch04-exposure-shutter-zh', tag: 'ch4-fig42-shutter', selector: '[data-lab-id="ch4.focal-plane-shutter"]' },
  { routeName: 'ch05-cmos-sensor-zh', tag: 'ch5-fig51-cmos', selector: '[data-lab-id="ch5.pixel-stack-cds"]' },
  { routeName: 'ch07-color-reconstruction-zh', tag: 'ch7-isp-8pass', selector: '[data-lab-id="ch7.lut-isp-pipeline"]' },
  { routeName: 'ch08-computational-hdr-zh', tag: 'ch8-tmo-agx', selector: '[data-lab-id="ch8.tmo-arena"]' },
  { routeName: 'ch09-codec-display-zh', tag: 'ch9-dct-jpeg', selector: '[data-lab-id="ch9.dct-jpeg"]' },
  { routeName: 'ch09-codec-display-zh', tag: 'ch9-oled-microscope', selector: '[data-lab-id="ch9.display-microscope"]' },
];

const VIEWPORTS = [
  { tag: '1440', width: 1440, height: 900, dpr: 1 },
  { tag: '390', width: 390, height: 844, dpr: 2 },
];

const errors = [];
let total1x = 0;
let total4x = 0;

try {
  // Assert real Apple/Metal GPU (never SwiftShader)
  const probeCtx = await browser.newContext();
  const probePage = await probeCtx.newPage();
  const renderer = await probePage.evaluate(() => {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2');
    if (!gl) return 'NO_WEBGL2';
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const r = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'masked';
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return r;
  });
  await probeCtx.close();
  console.log(`[test:screens] GPU renderer: ${renderer}`);
  if (/SwiftShader/i.test(renderer) || !/(Apple|Metal)/i.test(renderer)) {
    throw new Error(`Expected Apple/Metal GPU renderer, got: ${renderer}`);
  }

  for (const theme of ['dark', 'light']) {
    for (const vp of VIEWPORTS) {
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

      for (const r of ROUTES) {
        pageErrors.length = 0;
        const resp = await page.goto(`http://127.0.0.1:${port}${r.url}`, { waitUntil: 'networkidle' });
        if (resp?.status() !== 200) {
          errors.push(`${r.name} ${vp.tag} ${theme}: HTTP ${resp?.status()}`);
          continue;
        }
        await page.waitForFunction(() => Boolean(window.__ptp));

        // Scroll through labs on desktop 1440 so visible labs mount cleanly before full-page 1x shot
        const labIds = await page.evaluate(() =>
          Array.from(document.querySelectorAll('[data-lab-id]')).map((el) => el.getAttribute('data-lab-id')),
        );
        if (labIds.length > 0 && vp.tag === '1440' && r.name.endsWith('-zh')) {
          for (const lid of labIds) {
            const loc = page.locator(`[data-lab-id="${lid}"]`);
            await loc.scrollIntoViewIfNeeded();
            await page.waitForFunction(
              (id) => {
                const el = document.querySelector(`[data-lab-id="${id}"]`);
                return el && (el.dataset.state === 'active' || el.dataset.state === 'ready');
              },
              lid,
              { timeout: 10000 },
            );
            await page.waitForTimeout(90);
          }
          await page.evaluate(() => window.scrollTo(0, 0));
          await page.waitForTimeout(80);
        } else {
          await page.waitForTimeout(140);
        }

        const metrics = await page.evaluate(() => {
          const overflowX = document.documentElement.scrollWidth > window.innerWidth + 1;
          const fitOverflows = [];
          for (const el of document.querySelectorAll('[data-fit]')) {
            const rect = el.getBoundingClientRect();
            if (rect.width === 0 || rect.height === 0) continue;
            if (el.scrollWidth > el.clientWidth + 2) {
              fitOverflows.push(`${el.textContent?.trim().slice(0, 24)} (${el.scrollWidth}>${el.clientWidth})`);
            }
          }
          const visibleKatex = Array.from(document.querySelectorAll('.katex')).filter((el) => {
            const rect = el.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0;
          }).length;

          // Check sibling heading / readout text box overlaps
          const overlaps = [];
          const checkGroup = (nodes) => {
            const rects = Array.from(nodes)
              .map((n) => ({ label: n.textContent?.trim().slice(0, 18) ?? '', r: n.getBoundingClientRect() }))
              .filter((x) => x.r.width > 2 && x.r.height > 2);
            for (let i = 0; i < rects.length; i++) {
              for (let j = i + 1; j < rects.length; j++) {
                const a = rects[i].r;
                const b = rects[j].r;
                const ix = Math.min(a.right, b.right) - Math.max(a.left, b.left);
                const iy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
                if (ix > 2 && iy > 2) {
                  overlaps.push(`${rects[i].label} <> ${rects[j].label}`);
                }
              }
            }
          };
          checkGroup(document.querySelectorAll('.ptp-topbar-nav > a, .ptp-topbar-nav > button'));
          for (const strip of document.querySelectorAll('.ptp-readouts')) {
            checkGroup(strip.querySelectorAll('.ptp-readout'));
          }

          return {
            overflowX,
            fitOverflows,
            visibleKatex,
            overlaps,
            ptpErrors: window.__ptp?.errors().length ?? 0,
          };
        });

        if (metrics.overflowX) errors.push(`${r.name} ${vp.tag} ${theme}: horizontal overflow`);
        if (metrics.fitOverflows.length > 0) errors.push(`${r.name} ${vp.tag} ${theme}: [data-fit] overflow: ${metrics.fitOverflows.join(', ')}`);
        if (metrics.visibleKatex > 0) errors.push(`${r.name} ${vp.tag} ${theme}: ${metrics.visibleKatex} visible .katex on default layer`);
        if (metrics.overlaps.length > 0) errors.push(`${r.name} ${vp.tag} ${theme}: bounding-box overlap: ${metrics.overlaps.join(', ')}`);
        if (metrics.ptpErrors > 0) errors.push(`${r.name} ${vp.tag} ${theme}: ${metrics.ptpErrors} __ptp errors`);
        if (pageErrors.length > 0) errors.push(`${r.name} ${vp.tag} ${theme}: console/page errors: ${pageErrors.join('; ')}`);

        const fullFile = path.join(OUT_DIR, `${r.name}-${vp.tag}-${theme}-1x.png`);
        await page.screenshot({ path: fullFile, fullPage: true });
        total1x += 1;
      }
      await context.close();
    }

    // Dedicated high-DPI (2x DPR -> 4x pixel area) detail closeups on 1440x900
    const hdCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
    });
    await hdCtx.addInitScript((t) => {
      localStorage.setItem('ptp:theme', t);
    }, theme);
    const hdPage = await hdCtx.newPage();
    let currentRoute = '';
    for (const c of CLOSEUPS) {
      const route = ROUTES.find((r) => r.name === c.routeName);
      if (!route) continue;
      if (currentRoute !== route.url) {
        await hdPage.goto(`http://127.0.0.1:${port}${route.url}`, { waitUntil: 'networkidle' });
        await hdPage.waitForFunction(() => Boolean(window.__ptp));
        currentRoute = route.url;
      }
      const loc = hdPage.locator(c.selector).first();
      await loc.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
      const labId = await loc.getAttribute('data-lab-id');
      if (labId) {
        await hdPage.waitForFunction(
          (id) => {
            const el = document.querySelector(`[data-lab-id="${id}"]`);
            return el && (el.dataset.state === 'active' || el.dataset.state === 'ready');
          },
          labId,
          { timeout: 10000 },
        );
      }
      await hdPage.waitForTimeout(260);
      const outPath = path.join(OUT_DIR, `closeup-${c.tag}-${theme}-4x.png`);
      await loc.screenshot({ path: outPath });
      total4x += 1;
    }
    await hdCtx.close();
  }
} finally {
  await browser.close();
  server.close();
}

console.log(`[test:screens] Captured ${total1x} 1x full-page screenshots (22 pages x 2 viewports x 2 themes) + ${total4x} 4x detail closeups.`);
if (errors.length > 0) {
  for (const e of errors) console.error(`[test:screens] FAIL ${e}`);
  process.exit(1);
}
console.log('[test:screens] PASS — all 22 pages x Dark/Light x 1440/390 verified with 0 errors, 0 overflows, 0 overlaps.');
