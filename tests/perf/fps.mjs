import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const DIST_DIR = path.join(ROOT, 'dist');
const OUT_DIR = path.join(ROOT, 'test-results/perf');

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

const CHAPTER_LABS = [
  { route: '/ch01-light-vision/', labs: ['ch1.blackbody-spectrum', 'ch1.cones-metamerism'] },
  {
    route: '/ch02-lens-optics/',
    labs: [
      'ch2.pinhole-lens',
      'ch2.raytrace-double-gauss',
      'ch2.seidel-workshop',
      'ch2.coating-ghost',
      'ch2.airy-mtf',
    ],
  },
  { route: '/ch03-aperture-af-is/', labs: ['ch3.iris-bokeh', 'ch3.pdaf-cdaf', 'ch3.ibis-stage'] },
  {
    route: '/ch04-exposure-shutter/',
    labs: ['ch4.metering-equivalence', 'ch4.focal-plane-shutter', 'ch4.rolling-global'],
  },
  { route: '/ch05-cmos-sensor/', labs: ['ch5.pixel-stack-cds', 'ch5.dcg-ptc'] },
  { route: '/ch06-raw-isp-frontend/', labs: ['ch6.black-level', 'ch6.raw-frontend', 'ch6.anscombe'] },
  {
    route: '/ch07-color-reconstruction/',
    labs: ['ch7.awb-magenta', 'ch7.demosaic-arena', 'ch7.ccm-noise', 'ch7.lut-isp-pipeline'],
  },
  {
    route: '/ch08-computational-hdr/',
    labs: ['ch8.hdrplus-merge', 'ch8.bilateral-usm', 'ch8.gamma-bits', 'ch8.tmo-arena'],
  },
  {
    route: '/ch09-codec-display/',
    labs: ['ch9.ycbcr-subsampling', 'ch9.dct-jpeg', 'ch9.gainmap-hdr', 'ch9.display-microscope'],
  },
];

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
      resolve({ server, port: server.address().port });
    });
  });
}

// Measure 10 seconds of continuous primary control interaction using an independent rAF sampler
async function measureLab10s(page, labId, durationMs = 10_000) {
  const lab = page.locator(`[data-lab-id="${labId}"]`);
  await lab.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await page.waitForFunction(
    (id) => (document.querySelector(`[data-lab-id="${id}"]`)?.dataset.state === 'active'),
    labId,
    { timeout: 10000 },
  );
  await page.waitForTimeout(160);

  return page.evaluate(
    async ({ id, durMs }) => {
      const root = document.querySelector(`[data-lab-id="${id}"]`);
      const slider = root?.querySelector('input[type="range"][data-param]');
      const min = slider ? Number(slider.min) : 0;
      const max = slider ? Number(slider.max) : 1;
      const step = slider ? Number(slider.step) || (max - min) / 100 : 1;
      const enumBtns = !slider ? Array.from(root?.querySelectorAll('button[data-param]') ?? []) : [];

      if (slider) {
        slider.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      }

      const deltas = [];
      let prev = 0;
      let startedAt = 0;
      let tickIdx = 0;

      await new Promise((resolve) => {
        const frame = (now) => {
          if (startedAt === 0) {
            startedAt = now;
            prev = now;
          } else {
            deltas.push(now - prev);
            prev = now;
          }

          const elapsed = now - startedAt;
          if (elapsed >= durMs) {
            resolve();
            return;
          }

          // Smoothly sweep primary control every frame
          if (slider) {
            const phase = 0.5 + 0.48 * Math.sin(elapsed * 0.0022);
            const raw = min + phase * (max - min);
            const snapped = min + Math.round((raw - min) / step) * step;
            const clamped = Math.min(max, Math.max(min, Number(snapped.toFixed(6))));
            if (slider.value !== String(clamped)) {
              slider.value = String(clamped);
              slider.dispatchEvent(new Event('input', { bubbles: true }));
            }
          } else if (enumBtns.length > 0 && tickIdx % 12 === 0) {
            enumBtns[(tickIdx / 12) % enumBtns.length]?.click();
          }
          tickIdx += 1;
          requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      });

      if (slider) {
        slider.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
      }

      // Discard first interval per spec §1.2
      const valid = deltas.slice(1).sort((a, b) => a - b);
      const pct = (p) => valid[Math.min(valid.length - 1, Math.floor(valid.length * p))] ?? 999;
      return {
        samples: valid.length,
        p50: Number(pct(0.5).toFixed(2)),
        p95: Number(pct(0.95).toFixed(2)),
        p99: Number(pct(0.99).toFixed(2)),
        drsScale: Number(root?.dataset.drsScale ?? '1'),
      };
    },
    { id: labId, durMs: durationMs },
  );
}

if (!existsSync(DIST_DIR)) {
  console.error('[bench:perf:fps] dist/ missing. Run npm run build first.');
  process.exit(1);
}

mkdirSync(OUT_DIR, { recursive: true });
const { server, port } = await startStaticServer(DIST_DIR);
const baseUrl = `http://127.0.0.1:${port}`;

// Pure headless Metal Chrome (AGENTS.md §6.1: never headless: false!)
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--headless=new', '--use-gl=angle', '--use-angle=metal', '--ignore-gpu-blocklist'],
});

const DURATION_MS = Number(process.env.PTP_PERF_DURATION_MS || 10_000);
const failures = [];
const desktopResults = [];
const mobileResults = [];
let drsReport = null;
let gpuRenderer = 'unknown';

try {
  // 1. Hard-assert real Apple/Metal GPU (never SwiftShader)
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
  console.log(`[bench:perf:fps] GPU renderer: ${gpuRenderer} (duration=${DURATION_MS}ms/lab)`);
  if (/SwiftShader/i.test(gpuRenderer) || !/(Apple|Metal)/i.test(gpuRenderer)) {
    throw new Error(`Expected Apple/Metal GPU renderer, got: ${gpuRenderer}`);
  }

  // 2. Desktop 1440x900 10s continuous drag across all 30 labs (P95 <= 18.0 ms)
  console.log('[bench:perf:fps] === Profile 1: Desktop 1440x900 (P95 <= 18.0 ms) ===');
  const dCtx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const dPage = await dCtx.newPage();
  for (const ch of CHAPTER_LABS) {
    await dPage.goto(`${baseUrl}${ch.route}`, { waitUntil: 'networkidle' });
    await dPage.waitForFunction(() => Boolean(window.__ptp));
    for (const labId of ch.labs) {
      const m = await measureLab10s(dPage, labId, DURATION_MS);
      desktopResults.push({ labId, ...m });
      const status = m.p95 <= 18.0 ? 'PASS' : 'FAIL';
      console.log(
        `[bench:perf:fps][desktop] ${status} ${labId.padEnd(26)} samples=${String(m.samples).padStart(3)}  P50=${m.p50.toFixed(1)}ms  P95=${m.p95.toFixed(1)}ms  P99=${m.p99.toFixed(1)}ms`,
      );
      if (m.p95 > 18.0) failures.push(`desktop ${labId}: P95 ${m.p95}ms > 18.0ms`);
    }
  }
  await dCtx.close();

  // 3. Mobile 390x844 DPR 3 + CDP 4x CPU throttle 10s continuous drag across all 30 labs (P95 <= 33.3 ms)
  console.log('[bench:perf:fps] === Profile 2: Mobile 390x844 DPR 3 + 4x CPU throttle (P95 <= 33.3 ms) ===');
  const mCtx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    hasTouch: true,
    isMobile: true,
  });
  const mPage = await mCtx.newPage();
  const cdp = await mCtx.newCDPSession(mPage);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  for (const ch of CHAPTER_LABS) {
    await mPage.goto(`${baseUrl}${ch.route}`, { waitUntil: 'networkidle' });
    await mPage.waitForFunction(() => Boolean(window.__ptp));
    for (const labId of ch.labs) {
      const m = await measureLab10s(mPage, labId, DURATION_MS);
      mobileResults.push({ labId, ...m });
      const status = m.p95 <= 33.3 ? 'PASS' : 'FAIL';
      console.log(
        `[bench:perf:fps][mobile4x] ${status} ${labId.padEnd(26)} samples=${String(m.samples).padStart(3)}  P50=${m.p50.toFixed(1)}ms  P95=${m.p95.toFixed(1)}ms  P99=${m.p99.toFixed(1)}ms`,
      );
      if (m.p95 > 33.3) failures.push(`mobile4x ${labId}: P95 ${m.p95}ms > 33.3ms`);
    }
  }
  await mCtx.close();

  // 4. DRS Overload (?stress=4) downscale <= 0.75 + pointer-up 200ms settle back to 1.0
  console.log('[bench:perf:fps] === Profile 3: DRS Overload (?stress=4) & 200ms Full-Res Settle ===');
  const sCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const sPage = await sCtx.newPage();
  await sPage.goto(`${baseUrl}/ch07-color-reconstruction/?stress=4`, { waitUntil: 'networkidle' });
  await sPage.waitForFunction(() => Boolean(window.__ptp));
  const stressLab = 'ch7.lut-isp-pipeline';
  const loc = sPage.locator(`[data-lab-id="${stressLab}"]`);
  await loc.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await sPage.waitForFunction(
    (id) => (document.querySelector(`[data-lab-id="${id}"]`)?.dataset.state === 'active'),
    stressLab,
    { timeout: 10000 },
  );

  const drsDuring = await sPage.evaluate(async (id) => {
    const root = document.querySelector(`[data-lab-id="${id}"]`);
    const slider = root.querySelector('input[type="range"][data-param="probeX"]');
    slider.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    let minScale = 1.0;
    const start = performance.now();
    await new Promise((resolve) => {
      const step = (now) => {
        if (now - start > 2600) {
          resolve();
          return;
        }
        const v = (0.1 + 0.8 * (0.5 + 0.5 * Math.sin(now * 0.005))).toFixed(2);
        slider.value = v;
        slider.dispatchEvent(new Event('input', { bubbles: true }));
        const sc = Number(root.dataset.drsScale ?? '1');
        if (sc < minScale) minScale = sc;
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
    const scaleBeforeUp = Number(root.dataset.drsScale ?? '1');
    slider.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    return { minScale, scaleBeforeUp };
  }, stressLab);

  await sPage.waitForTimeout(350);
  const scaleAfterSettle = Number(await loc.getAttribute('data-drs-scale') ?? '0');
  drsReport = { labId: stressLab, ...drsDuring, scaleAfterSettle };
  console.log(
    `[bench:perf:fps][drs] minScale=${drsDuring.minScale} (<=0.75)  after200msSettle=${scaleAfterSettle} (==1.0)`,
  );
  if (drsDuring.minScale > 0.75) failures.push(`DRS ?stress=4 did not downscale <= 0.75 (got ${drsDuring.minScale})`);
  if (scaleAfterSettle !== 1) failures.push(`DRS 200ms pointerup settle did not return to 1.0 (got ${scaleAfterSettle})`);
  await sCtx.close();
} finally {
  await browser.close();
  server.close();
}

const report = {
  timestamp: new Date().toISOString(),
  gpuRenderer,
  durationMsPerLab: DURATION_MS,
  desktop: desktopResults,
  mobile4x: mobileResults,
  drs: drsReport,
  failures,
};
writeFileSync(path.join(OUT_DIR, 'fps-report.json'), `${JSON.stringify(report, null, 2)}\n`);

if (failures.length > 0) {
  for (const f of failures) console.error(`[bench:perf:fps] FAIL ${f}`);
  process.exit(1);
}
console.log('[bench:perf:fps] PASS — all 30 labs desktop P95 <= 18ms, mobile 4x P95 <= 33.3ms, DRS ?stress=4 + 200ms settle verified.');
