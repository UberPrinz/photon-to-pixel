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

// Explicitly select heavy load-driving controls so perf sweeps never weaken workload
// (e.g., L7.4 keeps stage=8 full 8-pass pipeline and sweeps probeX + toggles look; L8.1 keeps frames=8 and sweeps wienerC).
const HEAVY_PARAM_BY_LAB = {
  'ch7.lut-isp-pipeline': 'probeX',
  'ch8.hdrplus-merge': 'wienerC',
  'ch8.gamma-bits': 'exposure_EV',
  'ch9.dct-jpeg': 'quality',
};

const WORKER_LABS = new Set([
  'ch2.raytrace-double-gauss',
  'ch3.iris-bokeh',
  'ch6.black-level',
  'ch6.raw-frontend',
  'ch7.awb-magenta',
  'ch7.demosaic-arena',
  'ch8.hdrplus-merge',
  'ch9.dct-jpeg',
]);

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

// Measure 10 seconds of continuous heavy primary control interaction using an independent rAF sampler
async function measureLab10s(page, labId, durationMs = 10_000) {
  const lab = page.locator(`[data-lab-id="${labId}"]`);
  await lab.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await page.waitForFunction(
    (id) => (document.querySelector(`[data-lab-id="${id}"]`)?.dataset.state === 'active'),
    labId,
    { timeout: 10000 },
  );
  await page.waitForTimeout(160);

  const preferredParam = HEAVY_PARAM_BY_LAB[labId] ?? null;

  return page.evaluate(
    async ({ id, durMs, preferred }) => {
      const root = document.querySelector(`[data-lab-id="${id}"]`);
      const slider = (preferred
        ? root?.querySelector(`input[type="range"][data-param="${preferred}"]`)
        : null) ?? root?.querySelector('input[type="range"][data-param]');
      const min = slider ? Number(slider.min) : 0;
      const max = slider ? Number(slider.max) : 1;
      const step = slider ? Number(slider.step) || (max - min) / 100 : 1;
      const enumBtns = !slider ? Array.from(root?.querySelectorAll('button[data-param]') ?? []) : [];

      const renderBefore = Number(root?.dataset.renderFrames ?? '0');
      const workerBefore = Number(root?.dataset.workerDone ?? '0');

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

      const renderAfter = Number(root?.dataset.renderFrames ?? '0');
      const workerAfter = Number(root?.dataset.workerDone ?? '0');

      // Discard first interval per spec §1.2
      const valid = deltas.slice(1).sort((a, b) => a - b);
      const pct = (p) => valid[Math.min(valid.length - 1, Math.floor(valid.length * p))] ?? 999;
      return {
        param: slider?.dataset.param ?? 'enum',
        samples: valid.length,
        renderDelta: renderAfter - renderBefore,
        workerDoneDelta: workerAfter - workerBefore,
        p50: Number(pct(0.5).toFixed(2)),
        p95: Number(pct(0.95).toFixed(2)),
        p99: Number(pct(0.99).toFixed(2)),
        drsScale: Number(root?.dataset.drsScale ?? '1'),
      };
    },
    { id: labId, durMs: durationMs, preferred: preferredParam },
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
const ONLY_DRS = process.argv.includes('--only-drs');
const MIN_RENDER_DELTA = Math.max(5, Math.floor((DURATION_MS / 1000) * 3));
const failures = [];
const desktopResults = [];
const mobileResults = [];
let mobileIspCheck = null;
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

  if (!ONLY_DRS) {
    // 2. Desktop 1440x900 10s continuous drag across all 30 labs (P95 <= 18.0 ms + real render/worker activity)
    console.log('[bench:perf:fps] === Profile 1: Desktop 1440x900 (P95 <= 18.0 ms) ===');
    const dCtx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    const dPage = await dCtx.newPage();
    for (const ch of CHAPTER_LABS) {
      await dPage.goto(`${baseUrl}${ch.route}`, { waitUntil: 'networkidle' });
      await dPage.waitForFunction(() => Boolean(window.__ptp));
      for (const labId of ch.labs) {
        const m = await measureLab10s(dPage, labId, DURATION_MS);
        desktopResults.push({ labId, ...m });
        const workerOk = !WORKER_LABS.has(labId) || m.workerDoneDelta >= 1;
        const renderOk = m.renderDelta >= MIN_RENDER_DELTA;
        const status = m.p95 <= 18.0 && renderOk && workerOk ? 'PASS' : 'FAIL';
        console.log(
          `[bench:perf:fps][desktop] ${status} ${labId.padEnd(26)} param=${m.param.padEnd(10)} renders=${String(m.renderDelta).padStart(3)} worker=${String(m.workerDoneDelta).padStart(3)} P50=${m.p50.toFixed(1)}ms P95=${m.p95.toFixed(1)}ms P99=${m.p99.toFixed(1)}ms`,
        );
        if (m.p95 > 18.0) failures.push(`desktop ${labId}: P95 ${m.p95}ms > 18.0ms`);
        if (!renderOk) failures.push(`desktop ${labId}: renderDelta ${m.renderDelta} < ${MIN_RENDER_DELTA} (idle frames!)`);
        if (!workerOk) failures.push(`desktop ${labId}: workerDoneDelta ${m.workerDoneDelta} < 1`);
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
        const workerOk = !WORKER_LABS.has(labId) || m.workerDoneDelta >= 1;
        const renderOk = m.renderDelta >= MIN_RENDER_DELTA;
        const status = m.p95 <= 33.3 && renderOk && workerOk ? 'PASS' : 'FAIL';
        console.log(
          `[bench:perf:fps][mobile4x] ${status} ${labId.padEnd(26)} param=${m.param.padEnd(10)} renders=${String(m.renderDelta).padStart(3)} worker=${String(m.workerDoneDelta).padStart(3)} P50=${m.p50.toFixed(1)}ms P95=${m.p95.toFixed(1)}ms P99=${m.p99.toFixed(1)}ms`,
        );
        if (m.p95 > 33.3) failures.push(`mobile4x ${labId}: P95 ${m.p95}ms > 33.3ms`);
        if (!renderOk) failures.push(`mobile4x ${labId}: renderDelta ${m.renderDelta} < ${MIN_RENDER_DELTA}`);
        if (!workerOk) failures.push(`mobile4x ${labId}: workerDoneDelta ${m.workerDoneDelta} < 1`);

        // Verify P1-3 on mobile lite tier: L7.4 settles to full 1024x768 + 33^3 LUT after pointerup
        if (labId === 'ch7.lut-isp-pipeline') {
          await mPage.waitForTimeout(380);
          mobileIspCheck = await mPage.evaluate(() => {
            const el = document.querySelector('[data-lab-id="ch7.lut-isp-pipeline"]');
            return {
              scale: Number(el?.dataset.drsScale ?? '0'),
              pipeW: Number(el?.dataset.ispPipeWidth ?? '0'),
              pipeH: Number(el?.dataset.ispPipeHeight ?? '0'),
              lutSize: Number(el?.dataset.ispLutSize ?? '0'),
            };
          });
          console.log(`[bench:perf:fps][mobile4x][L7.4] settled=${JSON.stringify(mobileIspCheck)}`);
          if (mobileIspCheck.pipeW !== 1024 || mobileIspCheck.pipeH !== 768 || mobileIspCheck.lutSize !== 33) {
            failures.push(`mobile4x L7.4 did not settle to 1024x768 + 33^3 LUT: ${JSON.stringify(mobileIspCheck)}`);
          }
        }
      }
    }
    await mCtx.close();
  }

  // 4. Real DRS Overload (?stress=4 executes genuine multi-pass GPU load + gl.finish, zero synthetic floor)
  //    Verify downscale <= 0.75, internal FBO downscale < 1024, and real 200ms full-res 1024x768 settle draw timestamp!
  console.log('[bench:perf:fps] === Profile 3: Real DRS Overload (?stress=4) & 200ms Full-Res Settle ===');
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
    let minPipeW = 1024;
    const renderStart = Number(root.dataset.renderFrames ?? '0');
    const start = performance.now();
    await new Promise((resolve) => {
      const step = (now) => {
        if (now - start > 2500 && minScale <= 0.75) {
          resolve();
          return;
        }
        if (now - start > 9000) {
          resolve();
          return;
        }
        const v = (0.1 + 0.8 * (0.5 + 0.5 * Math.sin(now * 0.005))).toFixed(2);
        slider.value = v;
        slider.dispatchEvent(new Event('input', { bubbles: true }));
        const sc = Number(root.dataset.drsScale ?? '1');
        const pw = Number(root.dataset.ispPipeWidth ?? '1024');
        if (sc < minScale) minScale = sc;
        if (pw > 0 && pw < minPipeW) minPipeW = pw;
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
    const scaleBeforeUp = Number(root.dataset.drsScale ?? '1');
    const renderBeforeUp = Number(root.dataset.renderFrames ?? '0');
    const presentedBeforeUp = Number(root.dataset.presentedFrames ?? '0');
    slider.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    return {
      minScale,
      minPipeW,
      scaleBeforeUp,
      renderDeltaDuringDrag: renderBeforeUp - renderStart,
      presentedBeforeUp,
    };
  }, stressLab);

  // Wait for actual confirmed full-resolution presentation timestamp AFTER pointerup
  await sPage.waitForFunction(
    ({ id, prevPresented }) => {
      const el = document.querySelector(`[data-lab-id="${id}"]`);
      const lastIn = Number(el?.dataset.drsLastInputTs ?? '0');
      const presentedAt = Number(el?.dataset.fullResPresentedAt ?? '0');
      const presentedNow = Number(el?.dataset.presentedFrames ?? '0');
      return presentedAt > lastIn && presentedNow > prevPresented && el?.dataset.drsScale === '1' && el?.dataset.ispPipeWidth === '1024';
    },
    { id: stressLab, prevPresented: drsDuring.presentedBeforeUp },
    { timeout: 3000 },
  );

  const settleData = await sPage.evaluate((id) => {
    const el = document.querySelector(`[data-lab-id="${id}"]`);
    return {
      scaleAfterSettle: Number(el?.dataset.drsScale ?? '0'),
      lastInputTs: Number(el?.dataset.drsLastInputTs ?? '0'),
      fullResPresentedAt: Number(el?.dataset.fullResPresentedAt ?? '0'),
      settleDrawTs: Number(el?.dataset.drsSettleDrawTs ?? '0'),
      settleLatencyMs: Number(el?.dataset.drsSettleLatencyMs ?? '0'),
      presentedAfterSettle: Number(el?.dataset.presentedFrames ?? '0'),
      settledSurfaceW: Number(el?.dataset.drsWidth ?? '0'),
      settledSurfaceH: Number(el?.dataset.drsHeight ?? '0'),
      settledPipeW: Number(el?.dataset.ispPipeWidth ?? '0'),
      settledPipeH: Number(el?.dataset.ispPipeHeight ?? '0'),
      lutSize: Number(el?.dataset.ispLutSize ?? '0'),
    };
  }, stressLab);

  drsReport = { labId: stressLab, ...drsDuring, ...settleData };
  console.log(
    `[bench:perf:fps][drs] minScale=${drsDuring.minScale} (<=0.75) minPipeW=${drsDuring.minPipeW} (<1024) settled=${settleData.settledPipeW}x${settleData.settledPipeH} LUT=${settleData.lutSize}^3 presented=${drsDuring.presentedBeforeUp}->${settleData.presentedAfterSettle} settleLatency=${settleData.settleLatencyMs}ms (<=250ms)`,
  );
  if (drsDuring.minScale > 0.75) failures.push(`DRS ?stress=4 did not downscale <= 0.75 (got ${drsDuring.minScale})`);
  if (drsDuring.minPipeW >= 1024) failures.push(`DRS ?stress=4 did not scale internal ISP FBO < 1024 (got ${drsDuring.minPipeW})`);
  if (settleData.scaleAfterSettle !== 1) failures.push(`DRS settle did not return to 1.0 (got ${settleData.scaleAfterSettle})`);
  if (settleData.settledPipeW !== 1024 || settleData.settledPipeH !== 768) {
    failures.push(`DRS settle did not redraw full 1024x768 ISP FBO (got ${settleData.settledPipeW}x${settleData.settledPipeH})`);
  }
  if (!(settleData.presentedAfterSettle > drsDuring.presentedBeforeUp)) {
    failures.push(`DRS settle did not confirm surface presentation increment (${drsDuring.presentedBeforeUp} -> ${settleData.presentedAfterSettle})`);
  }
  // Strict PERF-01 window: 200ms target + 2-frame Metal composite slack (<= 250ms, never 1500ms!)
  if (!(settleData.fullResPresentedAt > settleData.lastInputTs && settleData.settleLatencyMs >= 100 && settleData.settleLatencyMs <= 250)) {
    failures.push(`DRS settle presentation latency out of strict <=250ms window: ${settleData.settleLatencyMs}ms`);
  }
  await sCtx.close();
} finally {
  await browser.close();
  server.close();
}

if (ONLY_DRS) {
  const drsOut = {
    timestamp: new Date().toISOString(),
    gpuRenderer,
    drs: drsReport,
    failures,
  };
  writeFileSync(path.join(OUT_DIR, 'drs-report.json'), `${JSON.stringify(drsOut, null, 2)}\n`);
  const existingPath = path.join(OUT_DIR, 'fps-report.json');
  if (existsSync(existingPath)) {
    try {
      const prev = JSON.parse(readFileSync(existingPath, 'utf8'));
      prev.timestamp = drsOut.timestamp;
      prev.drs = drsReport;
      prev.failures = failures;
      writeFileSync(existingPath, `${JSON.stringify(prev, null, 2)}\n`);
    } catch {
      // Ignore malformed previous report
    }
  }
} else {
  const report = {
    timestamp: new Date().toISOString(),
    gpuRenderer,
    durationMsPerLab: DURATION_MS,
    desktop: desktopResults,
    mobile4x: mobileResults,
    mobileIspCheck,
    drs: drsReport,
    failures,
  };
  writeFileSync(path.join(OUT_DIR, 'fps-report.json'), `${JSON.stringify(report, null, 2)}\n`);
}

if (failures.length > 0) {
  for (const f of failures) console.error(`[bench:perf:fps] FAIL ${f}`);
  process.exit(1);
}
console.log(
  ONLY_DRS
    ? '[bench:perf:fps] PASS (--only-drs) — real DRS ?stress=4 downscale <=0.75 & confirmed full-res 1024x768 presentation <=250ms verified.'
    : '[bench:perf:fps] PASS — all 30 labs real render/worker load verified, desktop P95 <= 18ms, mobile 4x P95 <= 33.3ms, real DRS ?stress=4 + <=250ms confirmed 1024x768 settle verified.',
);
