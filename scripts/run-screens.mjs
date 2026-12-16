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

// Additional 4x detail closeups of representative Hero Anatomy & heavy GPU plates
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
  { tag: '1440', width: 1440, height: 900 },
  { tag: '390', width: 390, height: 844 },
];

const errors = [];
let total1x = 0;
let total4xMatrix = 0;
let total4xCloseups = 0;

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

  // Full 22 pages x 2 viewports (1440/390) x 2 themes (Dark/Light) x BOTH 1x (DPR 1) AND 4x pixel-area (DPR 2) with guard-band checks
  for (const theme of ['dark', 'light']) {
    for (const vp of VIEWPORTS) {
      // 1x full-page sweep
      const ctx1x = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
        deviceScaleFactor: 1,
      });
      await ctx1x.addInitScript((t) => { localStorage.setItem('ptp:theme', t); }, theme);
      const page1x = await ctx1x.newPage();
      const pageErrors = [];
      page1x.on('pageerror', (e) => pageErrors.push(e.message));
      page1x.on('console', (msg) => {
        if (msg.type() === 'error') pageErrors.push(msg.text());
      });

      for (const r of ROUTES) {
        pageErrors.length = 0;
        const resp = await page1x.goto(`http://127.0.0.1:${port}${r.url}`, { waitUntil: 'networkidle' });
        if (resp?.status() !== 200) {
          errors.push(`${r.name} ${vp.tag} ${theme} 1x: HTTP ${resp?.status()}`);
          continue;
        }
        await page1x.waitForFunction(() => Boolean(window.__ptp));

        const labIds = await page1x.evaluate(() =>
          Array.from(document.querySelectorAll('[data-lab-id]')).map((el) => el.getAttribute('data-lab-id')),
        );
        if (labIds.length > 0 && vp.tag === '1440' && r.name.endsWith('-zh')) {
          for (const lid of labIds) {
            const loc = page1x.locator(`[data-lab-id="${lid}"]`);
            await loc.scrollIntoViewIfNeeded();
            await page1x.waitForFunction(
              (id) => {
                const el = document.querySelector(`[data-lab-id="${id}"]`);
                return el && (el.dataset.state === 'active' || el.dataset.state === 'ready');
              },
              lid,
              { timeout: 10000 },
            );
            await page1x.waitForTimeout(70);
          }
          await page1x.evaluate(() => window.scrollTo(0, 0));
          await page1x.waitForTimeout(60);
        } else {
          await page1x.waitForTimeout(100);
        }

        const metrics = await page1x.evaluate(() => {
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

        if (metrics.overflowX) errors.push(`${r.name} ${vp.tag} ${theme} 1x: horizontal overflow`);
        if (metrics.fitOverflows.length > 0) errors.push(`${r.name} ${vp.tag} ${theme} 1x: [data-fit] overflow: ${metrics.fitOverflows.join(', ')}`);
        if (metrics.visibleKatex > 0) errors.push(`${r.name} ${vp.tag} ${theme} 1x: ${metrics.visibleKatex} visible .katex on default layer`);
        if (metrics.overlaps.length > 0) errors.push(`${r.name} ${vp.tag} ${theme} 1x: bounding-box overlap: ${metrics.overlaps.join(', ')}`);
        if (metrics.ptpErrors > 0) errors.push(`${r.name} ${vp.tag} ${theme} 1x: ${metrics.ptpErrors} __ptp errors`);
        if (pageErrors.length > 0) errors.push(`${r.name} ${vp.tag} ${theme} 1x: console/page errors: ${pageErrors.join('; ')}`);

        const fullFile = path.join(OUT_DIR, `${r.name}-${vp.tag}-${theme}-1x.png`);
        await page1x.screenshot({ path: fullFile, fullPage: true });
        total1x += 1;
      }
      await ctx1x.close();

      // 4x (2x DPR = 4x pixel area) first-lab viewport matrix (22 pages x 2 viewports x 2 themes = 88 captures)
      // with real canvas edge guard-band pixel alpha/bleed checks, text/corner overlap checks & 4x error assertions
      const ctx4x = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
        deviceScaleFactor: 2,
      });
      await ctx4x.addInitScript((t) => { localStorage.setItem('ptp:theme', t); }, theme);
      const page4x = await ctx4x.newPage();
      const page4xErrors = [];
      page4x.on('pageerror', (e) => page4xErrors.push(`pageerror: ${e.message}`));
      page4x.on('console', (msg) => {
        if (msg.type() === 'error') page4xErrors.push(`console.error: ${msg.text()}`);
      });

      for (const r of ROUTES) {
        page4xErrors.length = 0;
        const resp4x = await page4x.goto(`http://127.0.0.1:${port}${r.url}`, { waitUntil: 'networkidle' });
        if (resp4x?.status() !== 200) {
          errors.push(`${r.name} ${vp.tag} ${theme} 4x: HTTP ${resp4x?.status()}`);
          continue;
        }
        await page4x.waitForFunction(() => Boolean(window.__ptp));

        // Scroll to the first lab if present so 4x viewport checks rendered controls, readouts & canvas guard band
        const firstLab = page4x.locator('[data-lab-id]').first();
        if ((await firstLab.count()) > 0) {
          await firstLab.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
          const lid = await firstLab.getAttribute('data-lab-id');
          if (lid) {
            await page4x.waitForFunction(
              (id) => {
                const el = document.querySelector(`[data-lab-id="${id}"]`);
                return el && (el.dataset.state === 'active' || el.dataset.state === 'ready');
              },
              lid,
              { timeout: 10000 },
            );
          }
          await page4x.waitForTimeout(140);
        } else {
          await page4x.waitForTimeout(80);
        }

        // Guard-band checks at 4x: viewport containment, canvas perimeter alpha/bleed, card text & corner overlaps, zero clip
        const guard = await page4x.evaluate((curTheme) => {
          const vw = window.innerWidth;
          const overflowX = document.documentElement.scrollWidth > vw + 1;
          const guardViolations = [];
          for (const el of document.querySelectorAll('.ptp-lab, .ptp-hero, .ptp-topbar-inner')) {
            const rect = el.getBoundingClientRect();
            if (rect.width <= 0 || rect.height <= 0) continue;
            if (rect.left < -1 || rect.right > vw + 1) {
              guardViolations.push(`${el.className.split(' ')[0]} clipped (${rect.left.toFixed(0)}..${rect.right.toFixed(0)} vs ${vw})`);
            }
          }

          // Real pixel alpha/bleed & stage containment inspection on active 4x canvases
          const bleedViolations = [];
          for (const lab of document.querySelectorAll('[data-lab-id]')) {
            const state = lab.dataset.state;
            if (state !== 'active' && state !== 'ready') continue;
            const stage = lab.querySelector('.ptp-lab-stage');
            const stageRect = stage?.getBoundingClientRect();
            const isPaper = lab.dataset.surfaceKind === 'paper';

            for (const c of lab.querySelectorAll('canvas[data-lab-canvas], canvas[data-lab-c2d]')) {
              const rect = c.getBoundingClientRect();
              if (rect.width <= 2 || rect.height <= 2 || c.width <= 4 || c.height <= 4) continue;
              if (stageRect && (rect.left < stageRect.left - 1.5 || rect.right > stageRect.right + 1.5 || rect.top < stageRect.top - 1.5 || rect.bottom > stageRect.bottom + 1.5)) {
                bleedViolations.push(`${lab.dataset.labId} canvas overflows stage box`);
              }
              const ctx2d = c.getContext('2d');
              if (!ctx2d) continue;
              const img = ctx2d.getImageData(0, 0, c.width, c.height).data;
              const isIsoGl = c.dataset.isoGl === 'true';

              // Inspect 2px outer guard-band perimeter pixels
              let borderAlphaBleed = 0;
              let lightWhiteHalo = 0;
              const checkPixel = (x, y) => {
                const off = (y * c.width + x) * 4;
                const rCh = img[off];
                const gCh = img[off + 1];
                const bCh = img[off + 2];
                const aCh = img[off + 3];
                if (isIsoGl && aCh > 4) {
                  borderAlphaBleed += 1;
                }
                // In Light mode on paper-overlaid GL canvases, flag translucent white halo artifacts on edges
                if (curTheme === 'light' && isPaper && c.hasAttribute('data-lab-canvas') && aCh > 6 && aCh < 245 && rCh > 245 && gCh > 245 && bCh > 245) {
                  lightWhiteHalo += 1;
                }
              };
              const band = 2;
              for (let x = 0; x < c.width; x += 2) {
                for (let y = 0; y < band; y += 1) {
                  checkPixel(x, y);
                  checkPixel(x, c.height - 1 - y);
                }
              }
              for (let y = band; y < c.height - band; y += 2) {
                for (let x = 0; x < band; x += 1) {
                  checkPixel(x, y);
                  checkPixel(c.width - 1 - x, y);
                }
              }
              if (borderAlphaBleed > 0) {
                bleedViolations.push(`${lab.dataset.labId} isoGl perimeter alpha bleed (${borderAlphaBleed} px)`);
              }
              if (lightWhiteHalo > 8) {
                bleedViolations.push(`${lab.dataset.labId} Light paper edge white halo (${lightWhiteHalo} px)`);
              }
            }
          }

          // Card text & corner annotation mutual non-overlap checks at 4x
          const overlaps = [];
          const checkGroup = (nodes, scope) => {
            const rects = Array.from(nodes)
              .map((n) => ({ label: n.textContent?.trim().slice(0, 18) ?? '', r: n.getBoundingClientRect() }))
              .filter((x) => x.r.width > 2 && x.r.height > 2);
            for (let i = 0; i < rects.length; i += 1) {
              for (let j = i + 1; j < rects.length; j += 1) {
                const a = rects[i].r;
                const b = rects[j].r;
                const ix = Math.min(a.right, b.right) - Math.max(a.left, b.left);
                const iy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
                if (ix > 2 && iy > 2) {
                  overlaps.push(`${scope}: ${rects[i].label} <> ${rects[j].label}`);
                }
              }
            }
          };
          checkGroup(document.querySelectorAll('.ptp-topbar-nav > a, .ptp-topbar-nav > button'), 'topbar');
          for (const strip of document.querySelectorAll('.ptp-readouts')) {
            checkGroup(strip.querySelectorAll('.ptp-readout'), 'readouts');
            for (const item of strip.querySelectorAll('.ptp-readout')) {
              checkGroup(item.querySelectorAll('.ptp-readout-label, .ptp-readout-val'), 'readout-item');
            }
          }
          for (const head of document.querySelectorAll('.ptp-lab-head')) {
            checkGroup(head.querySelectorAll('.ptp-lab-title-group, .ptp-lab-meta'), 'lab-head');
            checkGroup(head.querySelectorAll('.ptp-lab-code, .ptp-lab-title'), 'lab-title');
          }
          for (const ch of document.querySelectorAll('.ptp-control-head')) {
            checkGroup(ch.querySelectorAll('.ptp-control-label, .ptp-control-value'), 'control-head');
          }
          for (const pl of document.querySelectorAll('.ptp-presets-list')) {
            checkGroup(pl.querySelectorAll('.ptp-btn'), 'presets');
          }
          for (const corners of document.querySelectorAll('.iso-plate-corners')) {
            checkGroup(corners.querySelectorAll('.iso-plate-corner'), 'iso-corners');
          }

          const fitClips = [];
          for (const el of document.querySelectorAll('[data-fit]')) {
            const rect = el.getBoundingClientRect();
            if (rect.width === 0 || rect.height === 0) continue;
            if (el.scrollWidth > el.clientWidth + 2) {
              fitClips.push(el.textContent?.trim().slice(0, 20) ?? '');
            }
          }
          return {
            overflowX,
            guardViolations,
            bleedViolations,
            overlaps,
            fitClips,
            dpr: window.devicePixelRatio,
            ptpErrors: window.__ptp?.errors().length ?? 0,
          };
        }, theme);

        if (guard.dpr < 2) errors.push(`${r.name} ${vp.tag} ${theme} 4x: DPR=${guard.dpr} < 2`);
        if (guard.overflowX) errors.push(`${r.name} ${vp.tag} ${theme} 4x: horizontal overflow`);
        if (guard.guardViolations.length > 0) errors.push(`${r.name} ${vp.tag} ${theme} 4x: guard-band violation: ${guard.guardViolations.join('; ')}`);
        if (guard.bleedViolations.length > 0) errors.push(`${r.name} ${vp.tag} ${theme} 4x: pixel guard-band bleed: ${guard.bleedViolations.join('; ')}`);
        if (guard.overlaps.length > 0) errors.push(`${r.name} ${vp.tag} ${theme} 4x: text/corner overlap: ${guard.overlaps.join('; ')}`);
        if (guard.fitClips.length > 0) errors.push(`${r.name} ${vp.tag} ${theme} 4x: [data-fit] clip: ${guard.fitClips.join(', ')}`);
        if (guard.ptpErrors > 0) errors.push(`${r.name} ${vp.tag} ${theme} 4x: ${guard.ptpErrors} __ptp errors`);
        if (page4xErrors.length > 0) errors.push(`${r.name} ${vp.tag} ${theme} 4x: console/page errors: ${page4xErrors.join('; ')}`);

        const shot4xPath = path.join(OUT_DIR, `${r.name}-${vp.tag}-${theme}-4x.png`);
        await page4x.screenshot({ path: shot4xPath, fullPage: false });
        total4xMatrix += 1;
      }
      await ctx4x.close();
    }

    // Dedicated high-DPI (4x pixel area) detail closeups of 11 Hero Anatomy & heavy GPU plates
    const hdCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
    });
    await hdCtx.addInitScript((t) => { localStorage.setItem('ptp:theme', t); }, theme);
    const hdPage = await hdCtx.newPage();
    const hdErrors = [];
    hdPage.on('pageerror', (e) => hdErrors.push(`pageerror: ${e.message}`));
    hdPage.on('console', (msg) => {
      if (msg.type() === 'error') hdErrors.push(`console.error: ${msg.text()}`);
    });
    let currentRoute = '';
    for (const c of CLOSEUPS) {
      hdErrors.length = 0;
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
      await hdPage.waitForTimeout(220);
      if (hdErrors.length > 0) {
        errors.push(`closeup ${c.tag} ${theme} 4x: console/page errors: ${hdErrors.join('; ')}`);
      }
      const outPath = path.join(OUT_DIR, `closeup-${c.tag}-${theme}-4x.png`);
      await loc.screenshot({ path: outPath });
      total4xCloseups += 1;
    }
    await hdCtx.close();
  }
} finally {
  await browser.close();
  server.close();
}

console.log(
  `[test:screens] Captured ${total1x} 1x full-page + ${total4xMatrix} 4x first-lab viewport (22 pages x 1440/390 x Dark/Light) + ${total4xCloseups} 4x core-lab/hero closeups = ${total1x + total4xMatrix + total4xCloseups} PNGs.`,
);
if (errors.length > 0) {
  for (const e of errors) console.error(`[test:screens] FAIL ${e}`);
  process.exit(1);
}
console.log('[test:screens] PASS — 1x full-page + 4x first-lab viewport + 4x core-lab closeups verified with pixel guard-band, text/corner non-overlap & 0 console/page errors.');
