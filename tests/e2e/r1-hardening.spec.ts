import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';

const ROOT = process.cwd();
const DIST_DIR = path.join(ROOT, 'dist');

const MIME: Record<string, string> = {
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

function startStaticServer(rootDir: string): Promise<{ server: Server; port: number }> {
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
      if (!addr || typeof addr === 'string') throw new Error('Failed to bind static server');
      resolve({ server, port: addr.port });
    });
  });
}

function attachErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });
  return errors;
}

describe('M5 R1 Hardening E2E & Real Metal GPU Parity Suite', () => {
  let server: Server;
  let baseUrl = '';
  let browser: Browser;

  beforeAll(async () => {
    if (!existsSync(path.join(DIST_DIR, 'index.html'))) {
      throw new Error('dist/index.html missing — run npm run build first');
    }
    const started = await startStaticServer(DIST_DIR);
    server = started.server;
    baseUrl = `http://127.0.0.1:${started.port}`;

    // Pure headless Metal Chrome (AGENTS.md §6.1: never headless: false!)
    browser = await chromium.launch({
      channel: 'chrome',
      headless: true,
      args: ['--headless=new', '--use-gl=angle', '--use-angle=metal', '--ignore-gpu-blocklist'],
    });
  }, 30000);

  afterAll(async () => {
    if (browser) await browser.close();
    if (server) server.close();
  });

  it('verifies Light ink.glsl ptp_present strict alpha monotonicity & zero-input transparency on real Metal GPU (P2-12)', async () => {
    const themeUboGlsl = readFileSync(path.join(ROOT, 'site/src/gl/theme-ubo.glsl'), 'utf8');
    const inkGlsl = readFileSync(path.join(ROOT, 'site/src/gl/ink.glsl'), 'utf8');
    const ctx = await browser.newContext();
    const page = await ctx.newPage();

    const result = await page.evaluate(({ uboSrc, inkSrc }) => {
      const canvas = document.createElement('canvas');
      canvas.width = 64;
      canvas.height = 4;
      const gl = canvas.getContext('webgl2', { preserveDrawingBuffer: true });
      if (!gl) return { error: 'no webgl2' };
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const renderer = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'masked';

      const vsSrc = `#version 300 es
layout(location=0) in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }`;
      const fsSrc = `#version 300 es
precision highp float;
${uboSrc}
${inkSrc}
out vec4 fragColor;
void main() {
  int ix = int(floor(gl_FragCoord.x));
  int iy = int(floor(gl_FragCoord.y));
  float t = float(ix) / 63.0;
  float energy = ix == 0 ? 0.0 : (t * t * 14.0);
  vec3 hue = iy == 0 ? vec3(1.0, 0.0, 0.0)
    : iy == 1 ? vec3(0.0, 1.0, 0.0)
    : iy == 2 ? vec3(0.0, 0.0, 1.0)
    : vec3(0.8, 0.45, 1.0);
  fragColor = ptp_present(hue * energy, 0.0);
}`;
      const compile = (type: number, src: string) => {
        const s = gl.createShader(type)!;
        gl.shaderSource(s, src);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'compile err');
        return s;
      };
      const prog = gl.createProgram()!;
      gl.attachShader(prog, compile(gl.VERTEX_SHADER, vsSrc));
      gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fsSrc));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || 'link err');
      gl.uniformBlockBinding(prog, gl.getUniformBlockIndex(prog, 'ThemeBlock'), 0);

      // Pack Swiss Warm Paper light ThemeBlock (exact values from theme-block.ts)
      const srgbToLin = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
      const ubo = gl.createBuffer()!;
      gl.bindBuffer(gl.UNIFORM_BUFFER, ubo);
      gl.bufferData(gl.UNIFORM_BUFFER, new Float32Array([
        1, 0.58, 2.45, 0,
        srgbToLin(0xfc / 255), srgbToLin(0xfa / 255), srgbToLin(0xf4 / 255), 1,
        srgbToLin(0x19 / 255), srgbToLin(0x18 / 255), srgbToLin(0x16 / 255), 1,
        srgbToLin(0xa8 / 255), srgbToLin(0x52 / 255), 0, 1,
      ]), gl.STATIC_DRAW);
      gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, ubo);

      const vao = gl.createVertexArray()!;
      gl.bindVertexArray(vao);
      const vbo = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

      gl.viewport(0, 0, 64, 4);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(prog);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      const px = new Uint8Array(64 * 4 * 4);
      gl.readPixels(0, 0, 64, 4, gl.RGBA, gl.UNSIGNED_BYTE, px);
      const violations: string[] = [];
      for (let row = 0; row < 4; row += 1) {
        const a0 = px[(row * 64 + 0) * 4 + 3]!;
        const r0 = px[(row * 64 + 0) * 4]!;
        if (a0 !== 0 || r0 !== 0) violations.push(`row ${row} zero-input not transparent: rgba=(${r0},..,${a0})`);
        let prevA = a0;
        for (let x = 1; x < 64; x += 1) {
          const a = px[(row * 64 + x) * 4 + 3]!;
          // Allow <= 1/255 dither tolerance
          if (a + 1 < prevA) {
            violations.push(`row ${row} non-monotonic at x=${x}: alpha dropped ${prevA} -> ${a}`);
          }
          if (a > prevA) prevA = a;
        }
        const aEnd = px[(row * 64 + 63) * 4 + 3]!;
        if (aEnd < 230) violations.push(`row ${row} max energy alpha too low: ${aEnd}`);
      }
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return { error: null, renderer, violations };
    }, { uboSrc: themeUboGlsl, inkSrc: inkGlsl });

    expect(result.error).toBeNull();
    expect(result.renderer).toMatch(/Apple|Metal/i);
    expect(result.renderer).not.toMatch(/SwiftShader/i);
    expect(result.violations).toEqual([]);
    await ctx.close();
  }, 20000);

  it('renders genuine multi-context Strategy C (dedicated-gl) pixels with LRU cap 3 eviction on real Metal GPU (P1-1)', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await ctx.addInitScript(() => {
      const orig = HTMLCanvasElement.prototype.getContext;
      // Force Strategy C by returning null for 2d on WebGL lab canvases while preserving WebGL2!
      // @ts-expect-error test override
      HTMLCanvasElement.prototype.getContext = function (type: string, opts?: unknown) {
        if (type === '2d' && this.hasAttribute('data-lab-canvas')) {
          return null;
        }
        // @ts-expect-error test override
        return orig.call(this, type, opts);
      };
    });
    const page = await ctx.newPage();
    const errors = attachErrors(page);

    await page.goto(`${baseUrl}/ch02-lens-optics/`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean(window.__ptp));

    const glLabs = [
      'ch2.raytrace-double-gauss',
      'ch2.seidel-workshop',
      'ch2.coating-ghost',
      'ch2.airy-mtf',
    ];
    for (const id of glLabs) {
      const loc = page.locator(`[data-lab-id="${id}"]`);
      await loc.scrollIntoViewIfNeeded();
      await page.waitForFunction(
        (lid) => (document.querySelector(`[data-lab-id="${lid}"]`) as HTMLElement)?.dataset.state === 'active',
        id,
        { timeout: 10000 },
      );
      await page.waitForTimeout(160);
    }

    const stats = await page.evaluate(() => window.__ptp?.stats());
    expect(stats?.strategy).toBe('dedicated-gl');
    expect(stats?.contexts).toBeLessThanOrEqual(3);
    expect(stats?.surfaces).toBeLessThanOrEqual(3);

    // Verify the active dedicated-gl canvas (ch2.airy-mtf) rendered REAL non-empty colored pixels
    const airyCanvas = page.locator('[data-lab-id="ch2.airy-mtf"] [data-lab-canvas]');
    const pngDark = await airyCanvas.screenshot({ type: 'png' });
    expect(pngDark.byteLength).toBeGreaterThan(1500);

    // Toggle theme to Light -> dedicated context ThemeUBO updates and renders distinct pixels!
    await page.locator('[data-theme-toggle]').click();
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');
    await page.waitForTimeout(150);
    const pngLight = await airyCanvas.screenshot({ type: 'png' });
    expect(Buffer.compare(pngDark, pngLight)).not.toBe(0);

    // P1-2 (R2): Scroll BACK to the evicted 1st GL lab (`ch2.raytrace-double-gauss`) ->
    // MUST acquire a fresh non-lost WebGL2 context on the swapped DOM canvas, render non-empty pixels, and log 0 LAB_EXCEPTION!
    const lab1 = page.locator('[data-lab-id="ch2.raytrace-double-gauss"]');
    await lab1.scrollIntoViewIfNeeded();
    await page.waitForFunction(
      () => (document.querySelector('[data-lab-id="ch2.raytrace-double-gauss"]') as HTMLElement)?.dataset.state === 'active',
      { timeout: 10000 },
    );
    await page.waitForTimeout(200);

    const revisitStats = await page.evaluate(() => ({
      stats: window.__ptp?.stats(),
      ptpErrors: window.__ptp?.errors() ?? [],
      state: (document.querySelector('[data-lab-id="ch2.raytrace-double-gauss"]') as HTMLElement)?.dataset.state,
    }));
    expect(revisitStats.state).toBe('active');
    expect(revisitStats.stats?.strategy).toBe('dedicated-gl');
    expect(revisitStats.stats?.contexts).toBeLessThanOrEqual(3);
    expect(revisitStats.ptpErrors).toEqual([]);

    const lab1Canvas = lab1.locator('[data-lab-canvas]');
    const pngLab1Light = await lab1Canvas.screenshot({ type: 'png' });
    expect(pngLab1Light.byteLength).toBeGreaterThan(1500);
    await page.locator('[data-theme-toggle]').click();
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
    await page.waitForTimeout(150);
    const pngLab1Dark = await lab1Canvas.screenshot({ type: 'png' });
    expect(Buffer.compare(pngLab1Light, pngLab1Dark)).not.toBe(0);

    expect(errors).toEqual([]);
    await ctx.close();
  }, 60000);

  it('verifies Strategy B real Metal bidirectional A->B->A->B alternating vs isolated rendering pixel-exact parity for BOTH A and B (P2-19)', async () => {
    const LAB_A = 'ch7.demosaic-arena'; // UNPACK_ALIGNMENT=1, R8 raw + RGBA8 HA textures
    const LAB_B = 'ch7.lut-isp-pipeline'; // UNPACK_ALIGNMENT=4, 8-pass RGBA16F FBOs + R32F RAW + RGBA32F LSC + 33^3 RGB32F 3D LUT
    const VIEWPORT = { width: 1440, height: 900 };

    const captureCanvasPixels = (page: Page, labId: string) =>
      page.evaluate((id) => {
        const c = document.querySelector<HTMLCanvasElement>(`[data-lab-id="${id}"] [data-lab-canvas]`)!;
        const ctx2d = c.getContext('2d')!;
        const data = ctx2d.getImageData(0, 0, c.width, c.height).data;
        let nonZero = 0;
        for (let i = 3; i < data.length; i += 16) if (data[i]! > 0) nonZero += 1;
        return { width: c.width, height: c.height, nonZero, pixels: Array.from(data) };
      }, labId);

    const captureIsolated = async (labId: string, waitWorker: boolean) => {
      const ctx = await browser.newContext({ viewport: VIEWPORT });
      const page = await ctx.newPage();
      await page.goto(`${baseUrl}/ch07-color-reconstruction/`, { waitUntil: 'networkidle' });
      await page.waitForFunction(() => Boolean(window.__ptp));
      const loc = page.locator(`[data-lab-id="${labId}"]`);
      await loc.scrollIntoViewIfNeeded();
      await page.waitForFunction(
        (id) => (document.querySelector(`[data-lab-id="${id}"]`) as HTMLElement)?.dataset.state === 'active',
        labId,
        { timeout: 10000 },
      );
      if (waitWorker) {
        await page.waitForFunction(
          (id) => Number((document.querySelector(`[data-lab-id="${id}"]`) as HTMLElement)?.dataset.workerDone ?? '0') >= 1,
          labId,
          { timeout: 10000 },
        );
      }
      await page.waitForTimeout(200);
      const snap = await captureCanvasPixels(page, labId);
      await ctx.close();
      return snap;
    };

    const isoA = await captureIsolated(LAB_A, true);
    const isoB = await captureIsolated(LAB_B, false);
    expect(isoA.nonZero).toBeGreaterThan(500);
    expect(isoB.nonZero).toBeGreaterThan(500);

    // Same page sharing 1 Strategy B WebGL2 host context: force multiple real A -> B -> A -> B interleaved draws!
    const ctxAlt = await browser.newContext({ viewport: VIEWPORT });
    const pageAlt = await ctxAlt.newPage();
    const errors = attachErrors(pageAlt);
    await pageAlt.goto(`${baseUrl}/ch07-color-reconstruction/`, { waitUntil: 'networkidle' });
    await pageAlt.waitForFunction(() => Boolean(window.__ptp));

    const triggerDrawA = async () => {
      const locA = pageAlt.locator(`[data-lab-id="${LAB_A}"]`);
      await locA.scrollIntoViewIfNeeded();
      await pageAlt.waitForFunction(
        (id) => (document.querySelector(`[data-lab-id="${id}"]`) as HTMLElement)?.dataset.state === 'active',
        LAB_A,
        { timeout: 10000 },
      );
      await pageAlt.waitForFunction(
        (id) => Number((document.querySelector(`[data-lab-id="${id}"]`) as HTMLElement)?.dataset.workerDone ?? '0') >= 1,
        LAB_A,
        { timeout: 10000 },
      );
      const beforeFrames = Number(await locA.getAttribute('data-render-frames') ?? '0');
      // Nudge splitPos and return to default 0.48 so A genuinely renders on the shared host context
      await locA.locator('input[data-param="splitPos"]').fill('0.6');
      await locA.locator('input[data-param="splitPos"]').dispatchEvent('input');
      await pageAlt.waitForTimeout(60);
      await locA.locator('input[data-param="splitPos"]').fill('0.48');
      await locA.locator('input[data-param="splitPos"]').dispatchEvent('input');
      await pageAlt.waitForFunction(
        ({ id, prev }) => Number((document.querySelector(`[data-lab-id="${id}"]`) as HTMLElement)?.dataset.renderFrames ?? '0') > prev,
        { id: LAB_A, prev: beforeFrames },
        { timeout: 5000 },
      );
      await pageAlt.waitForTimeout(160);
    };

    const triggerDrawB = async () => {
      const locB = pageAlt.locator(`[data-lab-id="${LAB_B}"]`);
      await locB.scrollIntoViewIfNeeded();
      await pageAlt.waitForFunction(
        (id) => (document.querySelector(`[data-lab-id="${id}"]`) as HTMLElement)?.dataset.state === 'active',
        LAB_B,
        { timeout: 10000 },
      );
      const beforeFrames = Number(await locB.getAttribute('data-render-frames') ?? '0');
      // Toggle stage 7 -> 8 so B runs full 8-pass FBO + 3D LUT on the shared host context
      await locB.locator('input[data-param="stage"]').fill('7');
      await locB.locator('input[data-param="stage"]').dispatchEvent('input');
      await pageAlt.waitForTimeout(60);
      await locB.locator('input[data-param="stage"]').fill('8');
      await locB.locator('input[data-param="stage"]').dispatchEvent('input');
      await pageAlt.waitForFunction(
        ({ id, prev }) => Number((document.querySelector(`[data-lab-id="${id}"]`) as HTMLElement)?.dataset.renderFrames ?? '0') > prev,
        { id: LAB_B, prev: beforeFrames },
        { timeout: 5000 },
      );
      await pageAlt.waitForTimeout(160);
    };

    // Execute A -> B -> A -> B interleaved rendering
    await triggerDrawA();
    await triggerDrawB();
    await triggerDrawA();
    const altA = await captureCanvasPixels(pageAlt, LAB_A);
    await triggerDrawB();
    const altB = await captureCanvasPixels(pageAlt, LAB_B);

    const statsAlt = await pageAlt.evaluate(() => window.__ptp?.stats());
    expect(statsAlt?.strategy).toBe('shared-2d');
    expect(statsAlt?.contexts).toBe(1);
    expect(errors).toEqual([]);
    await ctxAlt.close();

    const maxPixelDiff = (a: number[], b: number[]) => {
      expect(a.length).toBe(b.length);
      let maxDiff = 0;
      for (let i = 0; i < a.length; i += 1) {
        const d = Math.abs(a[i]! - b[i]!);
        if (d > maxDiff) maxDiff = d;
      }
      return maxDiff;
    };

    expect(maxPixelDiff(isoA.pixels, altA.pixels), 'Lab A (demosaic) alternating vs isolated maxDiff').toBe(0);
    expect(maxPixelDiff(isoB.pixels, altB.pixels), 'Lab B (lut-isp) alternating vs isolated maxDiff').toBe(0);
  }, 60000);

  it('verifies L7.4 unified RAW GPU-CPU probe parity (border, hot pixel, tetrahedral & trilinear) and 1024x768 + 33^3 LUT (P1-2 & P1-3)', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    const errors = attachErrors(page);

    await page.goto(`${baseUrl}/ch07-color-reconstruction/`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean(window.__ptp));
    const l74 = page.locator('[data-lab-id="ch7.lut-isp-pipeline"]');
    await l74.scrollIntoViewIfNeeded();
    await page.waitForFunction(
      () => (document.querySelector('[data-lab-id="ch7.lut-isp-pipeline"]') as HTMLElement)?.dataset.state === 'active',
      { timeout: 10000 },
    );
    await page.waitForTimeout(250);

    // Full 1024x768 + 33^3 LUT + GPU-CPU parity at default Stage 8 Tetrahedral
    const checkParity = async (label: string) => {
      const m = await page.evaluate(() => {
        const el = document.querySelector<HTMLElement>('[data-lab-id="ch7.lut-isp-pipeline"]')!;
        return {
          pipeW: Number(el.dataset.ispPipeWidth ?? '0'),
          pipeH: Number(el.dataset.ispPipeHeight ?? '0'),
          lutSize: Number(el.dataset.ispLutSize ?? '0'),
          gpuDelta: Number(el.dataset.probeGpuDelta ?? '999'),
          rawReadout: el.querySelector('[data-readout-id="raw_DN"]')?.textContent?.trim() ?? '',
        };
      });
      expect(m.pipeW, label).toBe(1024);
      expect(m.pipeH, label).toBe(768);
      expect(m.lutSize, label).toBe(33);
      expect(m.gpuDelta, `${label} GPU-CPU delta`).toBeLessThan(0.01);
      return m;
    };

    await checkParity('default-stage8-tetrahedral');

    // Switch to Trilinear drift preset -> GPU-CPU parity still < 0.01
    await l74.locator('[data-preset-id="trilinear-drift"]').click();
    await page.waitForTimeout(220);
    await checkParity('stage8-trilinear');

    // Hot pixel at (0.25, 0.30): Stage 1 raw vs Stage 2 DPC healed
    await l74.locator('[data-preset-id="stage-raw"]').click();
    await page.waitForTimeout(220);
    const hotStage1 = await checkParity('hotpixel-stage1');
    expect(hotStage1.rawReadout).toContain('15892'); // 0.97 * 16383

    await l74.locator('input[data-param="stage"]').fill('2');
    await l74.locator('input[data-param="stage"]').dispatchEvent('input');
    await page.waitForTimeout(220);
    await checkParity('hotpixel-stage2-dpc');

    // Border pixel (0.00, 0.00)
    await l74.locator('input[data-param="probeX"]').fill('0');
    await l74.locator('input[data-param="probeX"]').dispatchEvent('input');
    await l74.locator('input[data-param="probeY"]').fill('0');
    await l74.locator('input[data-param="probeY"]').dispatchEvent('input');
    await page.waitForTimeout(220);
    await checkParity('border-0-0');

    expect(errors).toEqual([]);
    await ctx.close();

    // P1-1 (R2): Mobile lite initial DRS scale=0.75 (768x576) at probe (0.50, 0.86) ->
    // visible DOM readouts (RAW/WB/Output) MUST share the EXACT active 768x576 green Bayer phase (384,495) with GPU,
    // NEVER the 1024x768 red Bayer phase (512,660)!
    const mCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 3,
      hasTouch: true,
      isMobile: true,
    });
    const mPage = await mCtx.newPage();
    const mErrors = attachErrors(mPage);
    await mPage.goto(`${baseUrl}/ch07-color-reconstruction/`, { waitUntil: 'networkidle' });
    await mPage.waitForFunction(() => Boolean(window.__ptp));
    const mL74 = mPage.locator('[data-lab-id="ch7.lut-isp-pipeline"]');
    await mL74.scrollIntoViewIfNeeded();
    await mPage.waitForFunction(
      () => (document.querySelector('[data-lab-id="ch7.lut-isp-pipeline"]') as HTMLElement)?.dataset.state === 'active',
      { timeout: 10000 },
    );
    await mPage.waitForTimeout(180);

    await mL74.locator('input[data-param="stage"]').fill('4');
    await mL74.locator('input[data-param="stage"]').dispatchEvent('input');
    await mL74.locator('input[data-param="probeX"]').fill('0.5');
    await mL74.locator('input[data-param="probeX"]').dispatchEvent('input');
    await mL74.locator('input[data-param="probeY"]').fill('0.86');
    await mL74.locator('input[data-param="probeY"]').dispatchEvent('input');
    await mPage.waitForTimeout(260);

    const mobileProbe = await mPage.evaluate(() => {
      const el = document.querySelector<HTMLElement>('[data-lab-id="ch7.lut-isp-pipeline"]')!;
      return {
        scale: Number(el.dataset.drsScale ?? '0'),
        pipeW: Number(el.dataset.ispPipeWidth ?? '0'),
        pipeH: Number(el.dataset.ispPipeHeight ?? '0'),
        probePixel: el.dataset.probePixel ?? '',
        probePhase: el.dataset.probePhase ?? '',
        gpuDelta: Number(el.dataset.probeGpuDelta ?? '999'),
        gpuVal: Number(el.dataset.probeGpuValue ?? '0'),
        cpuVal: Number(el.dataset.probeCpuValue ?? '0'),
        wbReadout: el.querySelector('[data-readout-id="wbLinear"]')?.textContent?.trim() ?? '',
        rawReadout: el.querySelector('[data-readout-id="raw_DN"]')?.textContent?.trim() ?? '',
      };
    });
    expect(mobileProbe.scale).toBe(0.75);
    expect(mobileProbe.pipeW).toBe(768);
    expect(mobileProbe.pipeH).toBe(576);
    // At 768x576, (0.50, 0.86) maps to (384, 495) -> odd y, even x -> phase 2 (Gb green), NOT (512, 660) phase 0 (R)!
    expect(mobileProbe.probePixel).toBe('384,495');
    expect(mobileProbe.probePhase).toBe('2');
    expect(mobileProbe.gpuDelta).toBeLessThan(0.01);
    // Visible DOM wbLinear readout MUST strictly match the GPU stage-4 WB value at (384,495)!
    expect(Math.abs(Number(mobileProbe.wbReadout) - mobileProbe.gpuVal)).toBeLessThan(0.01);
    expect(Math.abs(Number(mobileProbe.wbReadout) - mobileProbe.cpuVal)).toBeLessThan(0.001);
    expect(mErrors).toEqual([]);
    await mCtx.close();
  }, 60000);

  it('repaints mounted Canvas2D & WebGL labs on the same frame when switching theme (P1-4)', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    const errors = attachErrors(page);

    for (const check of [
      { route: '/ch07-color-reconstruction/', labId: 'ch7.lut-isp-pipeline', sel: '[data-lab-c2d]' },
      { route: '/ch08-computational-hdr/', labId: 'ch8.hdrplus-merge', sel: '[data-lab-c2d]' },
      { route: '/ch08-computational-hdr/', labId: 'ch8.gamma-bits', sel: '[data-lab-c2d]' },
      { route: '/ch09-codec-display/', labId: 'ch9.dct-jpeg', sel: '[data-lab-c2d]' },
    ]) {
      await page.goto(`${baseUrl}${check.route}`, { waitUntil: 'networkidle' });
      await page.waitForFunction(() => Boolean(window.__ptp));
      const loc = page.locator(`[data-lab-id="${check.labId}"]`);
      await loc.scrollIntoViewIfNeeded();
      await page.waitForFunction(
        (id) => (document.querySelector(`[data-lab-id="${id}"]`) as HTMLElement)?.dataset.state === 'active',
        check.labId,
        { timeout: 10000 },
      );
      await page.waitForTimeout(200);

      // Ensure dark first, sample corner background pixel luminance
      const sampleBgLum = () =>
        page.evaluate(({ id, sel }) => {
          const c = document.querySelector<HTMLCanvasElement>(`[data-lab-id="${id}"] ${sel}`)!;
          const g = c.getContext('2d')!;
          const d = g.getImageData(2, 2, 1, 1).data;
          return 0.2126 * d[0]! + 0.7152 * d[1]! + 0.0722 * d[2]!;
        }, { id: check.labId, sel: check.sel });

      const curTheme = await page.evaluate(() => document.documentElement.dataset.theme);
      if (curTheme !== 'dark') {
        await page.locator('[data-theme-toggle]').click();
        await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
        await page.waitForTimeout(100);
      }

      const darkLum = await sampleBgLum();
      expect(darkLum, `${check.labId} dark bg lum`).toBeLessThan(70);

      // Click theme toggle to Light -> verify same-frame DOM + Canvas2D pixel luminance jump!
      await page.locator('[data-theme-toggle]').click();
      await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');
      const lightLum = await sampleBgLum();
      expect(lightLum, `${check.labId} light bg lum after same-frame toggle`).toBeGreaterThan(200);
    }

    expect(errors).toEqual([]);
    await ctx.close();
  }, 60000);

  it('handles L8.1 Worker eviction/remount, motion toggle sync, and real mobile 475 tiles (P1-5 & P2-11)', async () => {
    // 1. Desktop: advance seq, evict, scroll back -> first draw succeeds & motion on->off->on stays synced
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    const errors = attachErrors(page);

    await page.goto(`${baseUrl}/ch08-computational-hdr/`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean(window.__ptp));
    const l81 = page.locator('[data-lab-id="ch8.hdrplus-merge"]');
    await l81.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => (document.querySelector('[data-lab-id="ch8.hdrplus-merge"]') as HTMLElement)?.dataset.state === 'active');
    await page.waitForFunction(() => Number((document.querySelector('[data-lab-id="ch8.hdrplus-merge"]') as HTMLElement)?.dataset.workerDone ?? '0') >= 1);

    // Advance seq several times
    for (const val of ['4', '10', '16', '20']) {
      await l81.locator('input[data-param="wienerC"]').fill(val);
      await l81.locator('input[data-param="wienerC"]').dispatchEvent('input');
      await page.waitForTimeout(60);
    }

    // Motion on -> off -> on: verify burst signature & merged epoch stay locked in sync
    const motionBox = l81.locator('input[data-param="motion"]');
    await motionBox.uncheck();
    await page.waitForTimeout(180);
    await motionBox.check();
    await page.waitForFunction(() => (document.querySelector('[data-lab-id="ch8.hdrplus-merge"]') as HTMLElement)?.dataset.hdrBurstSig?.endsWith(':m1'));
    const sigDesktop = await l81.getAttribute('data-hdr-burst-sig');
    expect(sigDesktop).toContain('256x192');
    expect(await l81.locator('[data-readout-id="tileCount"]').textContent()).toBe('825');

    // Scroll far down (bottom of page) so L8.1 leaves viewport, then force scroll back and verify worker completes fresh job
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(200);
    await l81.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => (document.querySelector('[data-lab-id="ch8.hdrplus-merge"]') as HTMLElement)?.dataset.state === 'active');
    const doneBefore = Number(await l81.getAttribute('data-worker-done') ?? '0');
    await l81.locator('input[data-param="wienerC"]').fill('6');
    await l81.locator('input[data-param="wienerC"]').dispatchEvent('input');
    await page.waitForFunction(
      (prev) => Number((document.querySelector('[data-lab-id="ch8.hdrplus-merge"]') as HTMLElement)?.dataset.workerDone ?? '0') > prev,
      doneBefore,
      { timeout: 5000 },
    );

    expect(errors).toEqual([]);
    await ctx.close();

    // 2. Mobile lite tier: verify L8.1 displays real 475 tiles (192x144)
    const mCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 3,
      hasTouch: true,
      isMobile: true,
    });
    const mPage = await mCtx.newPage();
    await mPage.goto(`${baseUrl}/ch08-computational-hdr/`, { waitUntil: 'networkidle' });
    await mPage.waitForFunction(() => Boolean(window.__ptp));
    const mL81 = mPage.locator('[data-lab-id="ch8.hdrplus-merge"]');
    await mL81.scrollIntoViewIfNeeded();
    await mPage.waitForFunction(() => (document.querySelector('[data-lab-id="ch8.hdrplus-merge"]') as HTMLElement)?.dataset.hdrTileCount === '475', { timeout: 10000 });
    expect(await mL81.locator('[data-readout-id="tileCount"]').textContent()).toBe('475');
    await mCtx.close();
  }, 60000);

  it('verifies context-loss immediate poster, restore badge/notice cleanup, and 3s unrecovered timeout -> static (P2-8)', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await ctx.addInitScript(() => {
      const orig = HTMLCanvasElement.prototype.getContext;
      // @ts-expect-error test capture hook
      HTMLCanvasElement.prototype.getContext = function (type: string, ...args: unknown[]) {
        // @ts-expect-error test capture hook
        const c = orig.call(this, type, ...args);
        if (type === 'webgl2' && c) {
          (window as unknown as { __glList?: WebGL2RenderingContext[] }).__glList ??= [];
          (window as unknown as { __glList: WebGL2RenderingContext[] }).__glList.push(c);
        }
        return c;
      };
    });

    const page = await ctx.newPage();
    const errors = attachErrors(page);
    await page.goto(`${baseUrl}/ch02-lens-optics/`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean(window.__ptp));
    const airy = page.locator('[data-lab-id="ch2.airy-mtf"]');
    await airy.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => (document.querySelector('[data-lab-id="ch2.airy-mtf"]') as HTMLElement)?.dataset.state === 'active');

    // Trigger 1st loss -> poster appears immediately with transition: none
    await page.evaluate(() => {
      const list = (window as unknown as { __glList?: WebGL2RenderingContext[] }).__glList ?? [];
      const ext = list[list.length - 1]!.getExtension('WEBGL_lose_context')!;
      (window as unknown as { __ext: WEBGL_lose_context }).__ext = ext;
      ext.loseContext();
    });
    await page.waitForFunction(() => (document.querySelector('[data-lab-id="ch2.airy-mtf"]') as HTMLElement)?.dataset.state === 'fallback');

    const lostUi = await page.evaluate(() => {
      const lab = document.querySelector('[data-lab-id="ch2.airy-mtf"]')!;
      const poster = lab.querySelector<HTMLElement>('.ptp-lab-poster')!;
      const style = getComputedStyle(poster);
      const note = lab.querySelector<HTMLElement>('[data-lab-fallback-msg]')!;
      return { opacity: style.opacity, transitionDuration: style.transitionDuration, noteHidden: note.hidden };
    });
    expect(lostUi.opacity).toBe('1');
    expect(lostUi.transitionDuration).toBe('0s');
    expect(lostUi.noteHidden).toBe(false);

    // Restore -> badge returns to live solver, fallback message hidden & cleared, pixels restored!
    await page.evaluate(() => {
      (window as unknown as { __ext: WEBGL_lose_context }).__ext.restoreContext();
    });
    await page.waitForFunction(() => (document.querySelector('[data-lab-id="ch2.airy-mtf"]') as HTMLElement)?.dataset.state === 'active');
    const restoredUi = await page.evaluate(() => {
      const lab = document.querySelector('[data-lab-id="ch2.airy-mtf"]')!;
      const badge = lab.querySelector<HTMLElement>('[data-lab-badge]')?.textContent?.trim() ?? '';
      const note = lab.querySelector<HTMLElement>('[data-lab-fallback-msg]')!;
      const c = lab.querySelector<HTMLCanvasElement>('[data-lab-canvas]')!;
      const g = c.getContext('2d')!;
      const d = g.getImageData(0, 0, c.width, c.height).data;
      let nonZero = 0;
      for (let i = 3; i < d.length; i += 16) if (d[i]! > 0) nonZero += 1;
      return { badge, noteHidden: note.hidden, noteText: note.textContent?.trim() ?? '', nonZero };
    });
    expect(restoredUi.badge).toContain('WebGL2');
    expect(restoredUi.noteHidden).toBe(true);
    expect(restoredUi.noteText).toBe('');
    expect(restoredUi.nonZero).toBeGreaterThan(20);
    expect(errors).toEqual([]);
    await ctx.close();

    // Separate context: unrecovered single context loss times out at 3s -> locks session to static!
    const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await ctx2.addInitScript(() => {
      const orig = HTMLCanvasElement.prototype.getContext;
      // @ts-expect-error test capture hook
      HTMLCanvasElement.prototype.getContext = function (type: string, ...args: unknown[]) {
        // @ts-expect-error test capture hook
        const c = orig.call(this, type, ...args);
        if (type === 'webgl2' && c) {
          (window as unknown as { __glList?: WebGL2RenderingContext[] }).__glList ??= [];
          (window as unknown as { __glList: WebGL2RenderingContext[] }).__glList.push(c);
        }
        return c;
      };
    });
    const page2 = await ctx2.newPage();
    await page2.goto(`${baseUrl}/ch02-lens-optics/`, { waitUntil: 'networkidle' });
    await page2.waitForFunction(() => Boolean(window.__ptp));
    await page2.locator('[data-lab-id="ch2.airy-mtf"]').scrollIntoViewIfNeeded();
    await page2.waitForFunction(() => (document.querySelector('[data-lab-id="ch2.airy-mtf"]') as HTMLElement)?.dataset.state === 'active');
    await page2.evaluate(() => {
      const list = (window as unknown as { __glList?: WebGL2RenderingContext[] }).__glList ?? [];
      list[list.length - 1]!.getExtension('WEBGL_lose_context')!.loseContext();
    });
    await page2.waitForFunction(() => window.__ptp?.stats().state === 'failed', { timeout: 5000 });
    expect(await page2.evaluate(() => sessionStorage.getItem('ptp:caps:v1'))).toContain('CONTEXT_LOST_TIMEOUT');
    await ctx2.close();
  }, 45000);

  it('recovers from corrupted ptp:chain:v1 JSON, preserves explicit #hash across locales, activates #lab-…?preset=… deep links, verifies <Deep> <100ms & <Cite> roundtrip (P2-14, P2-15, P2-16)', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    const errors = attachErrors(page);

    // 1. P2-14: Seed corrupted ptp:chain:v1 JSON -> valid adjustment in Ch.3 must overwrite & sync to Ch.9!
    await page.goto(`${baseUrl}/ch03-aperture-af-is/`, { waitUntil: 'networkidle' });
    await page.evaluate(() => localStorage.setItem('ptp:chain:v1', '{CORRUPT_JSON!!!'));
    const iris = page.locator('[data-lab-id="ch3.iris-bokeh"]');
    await iris.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => (document.querySelector('[data-lab-id="ch3.iris-bokeh"]') as HTMLElement)?.dataset.state === 'active');
    await iris.locator('input[data-param="fNumber"]').fill('5.6');
    await iris.locator('input[data-param="fNumber"]').dispatchEvent('input');

    await page.goto(`${baseUrl}/ch09-codec-display/`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => document.querySelector('[data-ref-field="fNumber"]')?.textContent?.trim() === 'f/5.6');

    // 2. P2-15a: Explicit #ref-* anchor preserved across locale switch
    await page.goto(`${baseUrl}/references/#ref-malvar2004`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean(window.__ptp));
    await Promise.all([
      page.waitForNavigation({ waitUntil: 'networkidle' }),
      page.locator('[data-locale-switch]').click(),
    ]);
    expect(page.url()).toContain('/en/references/#ref-malvar2004');

    // 3. P2-15b + P1-3 (R2): Deep link `#lab-ch2-airy-mtf?preset=diffraction-f22` activates f/22 on direct open,
    //    AND after user changes aperture to f/8 and switches locale, handoff wins over URL `?preset=` so f/8 is preserved!
    await page.goto(`${baseUrl}/ch02-lens-optics/#lab-ch2-airy-mtf?preset=diffraction-f22`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => {
      const el = document.querySelector('[data-lab-id="ch2.airy-mtf"] input[data-param="fNumber"]') as HTMLInputElement | null;
      return el?.value === '22';
    }, { timeout: 10000 });

    const airySlider = page.locator('[data-lab-id="ch2.airy-mtf"] input[data-param="fNumber"]');
    await airySlider.fill('8');
    await airySlider.dispatchEvent('input');
    expect(await airySlider.inputValue()).toBe('8');

    await Promise.all([
      page.waitForNavigation({ waitUntil: 'networkidle' }),
      page.locator('[data-locale-switch]').click(),
    ]);
    expect(page.url()).toContain('/en/ch02-lens-optics/#lab-ch2-airy-mtf?preset=diffraction-f22');
    await page.waitForFunction(
      () => (document.querySelector('[data-lab-id="ch2.airy-mtf"]') as HTMLElement)?.dataset.state === 'active',
      { timeout: 10000 },
    );
    await page.waitForTimeout(160);
    expect(await page.locator('[data-lab-id="ch2.airy-mtf"] input[data-param="fNumber"]').inputValue()).toBe('8');

    // Direct open in a fresh context (no sessionStorage handoff) MUST still activate `?preset=diffraction-f22`!
    const directCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const directPage = await directCtx.newPage();
    await directPage.goto(`${baseUrl}/en/ch02-lens-optics/#lab-ch2-airy-mtf?preset=diffraction-f22`, { waitUntil: 'networkidle' });
    await directPage.waitForFunction(() => {
      const el = document.querySelector('[data-lab-id="ch2.airy-mtf"] input[data-param="fNumber"]') as HTMLInputElement | null;
      return el?.value === '22';
    }, { timeout: 10000 });
    await directCtx.close();

    // Return to zh Ch.2 for <Deep> and <Cite> checks below
    await page.goto(`${baseUrl}/ch02-lens-optics/`, { waitUntil: 'networkidle' });

    // 4. P2-16: <Deep> mouse & Enter expand < 100ms + <Cite> jump & back-link roundtrip
    const expandMs = await page.evaluate(() => {
      const details = document.querySelectorAll<HTMLDetailsElement>('details.ptp-deep');
      const sum0 = details[0]!.querySelector<HTMLElement>('summary')!;
      const t0 = performance.now();
      sum0.click();
      const dtClick = performance.now() - t0;
      return { open: details[0]!.open, dtClick };
    });
    expect(expandMs.open).toBe(true);
    expect(expandMs.dtClick).toBeLessThan(100);

    // Keyboard Enter expand < 100ms on second <Deep>
    const secondSummary = page.locator('details.ptp-deep > summary').nth(1);
    await secondSummary.scrollIntoViewIfNeeded();
    await secondSummary.focus();
    const enterStart = Date.now();
    await page.keyboard.press('Enter');
    const secondOpen = await page.locator('details.ptp-deep').nth(1).evaluate((d) => (d as HTMLDetailsElement).open);
    expect(secondOpen).toBe(true);
    expect(Date.now() - enterStart).toBeLessThan(100);

    // Click a <Cite> inside the opened <Deep> -> lands on /references/#ref-* -> click back-link back to ch02!
    const citeLink = page.locator('details.ptp-deep[open] .ptp-cite a').first();
    const citeHref = await citeLink.getAttribute('href');
    expect(citeHref).toMatch(/\/references\/#ref-/);
    await Promise.all([
      page.waitForNavigation({ waitUntil: 'networkidle' }),
      citeLink.click(),
    ]);
    expect(page.url()).toContain('/references/#ref-');
    const refId = new URL(page.url()).hash.slice(1);
    const backLink = page.locator(`#${refId} a.ptp-ref-link[href*="ch02-lens-optics"]`).first();
    expect(await backLink.count()).toBe(1);
    await Promise.all([
      page.waitForNavigation({ waitUntil: 'networkidle' }),
      backLink.click(),
    ]);
    expect(page.url()).toContain('/ch02-lens-optics/');

    expect(errors).toEqual([]);
    await ctx.close();
  }, 60000);

  it('stops tours immediately on focus/pointerdown & offscreen, localizes L4.2 Slit Only, and supports L9.2 keyboard 64-basis grid + exact reset (P2-20, P2-21, P3-25)', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    const errors = attachErrors(page);

    // 1. Ch.4 L4.2: localized '仅狭缝扫描' + tour stops immediately on focus/pointerdown and offscreen
    await page.goto(`${baseUrl}/ch04-exposure-shutter/`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean(window.__ptp));
    const l42 = page.locator('[data-lab-id="ch4.focal-plane-shutter"]');
    await l42.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => (document.querySelector('[data-lab-id="ch4.focal-plane-shutter"]') as HTMLElement)?.dataset.state === 'active');

    await l42.locator('[data-preset-id="slit-4000"]').click();
    expect(await l42.locator('[data-readout-id="fullyOpen_ms"]').textContent()).toBe('仅狭缝扫描');

    // Focusing / pointerdown on a control MUST immediately stop the running tour!
    await l42.locator('input[data-param="exposure_ms"]').focus();
    const phaseAfterFocus = await l42.locator('input[data-param="replayPhase"]').inputValue();
    await page.waitForTimeout(900);
    expect(await l42.locator('input[data-param="replayPhase"]').inputValue()).toBe(phaseAfterFocus);

    // Re-trigger tour and scroll offscreen -> readouts/params MUST freeze immediately!
    await l42.locator('[data-preset-id="slit-4000"]').click();
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForFunction(() => (document.querySelector('[data-lab-id="ch4.focal-plane-shutter"]') as HTMLElement)?.dataset.state !== 'active');
    const phaseOffscreen0 = await l42.locator('input[data-param="replayPhase"]').inputValue();
    await page.waitForTimeout(900);
    expect(await l42.locator('input[data-param="replayPhase"]').inputValue()).toBe(phaseOffscreen0);

    // Verify English L4.2 shows 'Slit Only'
    await page.goto(`${baseUrl}/en/ch04-exposure-shutter/`, { waitUntil: 'networkidle' });
    const enL42 = page.locator('[data-lab-id="ch4.focal-plane-shutter"]');
    await enL42.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => (document.querySelector('[data-lab-id="ch4.focal-plane-shutter"]') as HTMLElement)?.dataset.state === 'active');
    await enL42.locator('[data-preset-id="slit-4000"]').click();
    expect(await enL42.locator('[data-readout-id="fullyOpen_ms"]').textContent()).toBe('Slit Only');

    // 2. Ch.9 L9.2: keyboard Arrow + Space toggles basis tile & Reset clears manualMask even when sliders are at default!
    await page.goto(`${baseUrl}/ch09-codec-display/`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean(window.__ptp));
    const l92 = page.locator('[data-lab-id="ch9.dct-jpeg"]');
    await l92.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => (document.querySelector('[data-lab-id="ch9.dct-jpeg"]') as HTMLElement)?.dataset.state === 'active');
    await page.waitForTimeout(160);

    const gridCanvas = l92.locator('[data-lab-c2d]');
    expect(await gridCanvas.getAttribute('role')).toBe('grid');
    await gridCanvas.focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Space');
    await page.waitForTimeout(100);
    expect(await l92.getAttribute('data-dct-manual-active')).toBe('true');
    expect(await l92.getAttribute('data-dct-focus-cell')).toBe('1,1');

    // Click Reset while all numeric sliders are STILL at default values -> MUST clear manualMask!
    await l92.locator('[data-lab-reset]').click();
    await page.waitForTimeout(100);
    expect(await l92.getAttribute('data-dct-manual-active')).toBe('false');

    expect(errors).toEqual([]);
    await ctx.close();
  }, 60000);

  it('degrades all WebGL2 labs cleanly to theme-matched AVIF posters with live CPU readouts when WebGL2 is unavailable (P0-1)', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await ctx.addInitScript(() => {
      const orig = HTMLCanvasElement.prototype.getContext;
      // @ts-expect-error test override
      HTMLCanvasElement.prototype.getContext = function (type: string, opts?: unknown) {
        if (type === 'webgl2') return null;
        // @ts-expect-error test override
        return orig.call(this, type, opts);
      };
    });
    const page = await ctx.newPage();
    const errors = attachErrors(page);

    await page.goto(`${baseUrl}/ch02-lens-optics/`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean(window.__ptp));

    // Non-GL lab ch2.pinhole-lens stays active
    const l21 = page.locator('[data-lab-id="ch2.pinhole-lens"]');
    await l21.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => (document.querySelector('[data-lab-id="ch2.pinhole-lens"]') as HTMLElement)?.dataset.state === 'active');

    // GL lab ch2.airy-mtf enters fallback with loaded AVIF poster AND live CPU readouts!
    const airy = page.locator('[data-lab-id="ch2.airy-mtf"]');
    await airy.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => (document.querySelector('[data-lab-id="ch2.airy-mtf"]') as HTMLElement)?.dataset.state === 'fallback');
    const posterOk = await page.evaluate(() => {
      const img = document.querySelector<HTMLImageElement>('[data-lab-id="ch2.airy-mtf"] .ptp-lab-poster')!;
      return img.complete && img.naturalWidth > 100 && img.src.endsWith('-dark.avif');
    });
    expect(posterOk).toBe(true);

    const beforeR = await airy.locator('[data-readout-id="airyRadius_um"]').textContent();
    await airy.locator('[data-preset-id="diffraction-f22"]').click();
    const afterR = await airy.locator('[data-readout-id="airyRadius_um"]').textContent();
    expect(afterR).not.toBe(beforeR);

    expect(errors).toEqual([]);
    await ctx.close();
  }, 30000);

  it('defers ptp:interactive until first-fold lab chunk retry resolves with bound controls (P2-13)', async () => {
    // Use a tall viewport so the first lab on Ch.1 is guaranteed above-the-fold on initial load
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1800 } });
    const page = await ctx.newPage();
    let abortedOnce = false;

    // Intercept the first dynamic lab chunk request (`/_astro/(manifest|view).*.js`) and fail attempt 1 once
    await page.route('**/_astro/*.js', async (route) => {
      const url = route.request().url();
      if (!abortedOnce && /\/_astro\/(manifest|view)\.[^/]+\.js$/.test(url)) {
        abortedOnce = true;
        await route.abort('failed');
        return;
      }
      await route.continue();
    });

    await page.goto(`${baseUrl}/ch01-light-vision/`, { waitUntil: 'domcontentloaded' });
    // Wait until attempt 1 has failed, verify ptp:interactive has NOT fired prematurely while lab is still loading!
    await page.waitForTimeout(450);
    expect(abortedOnce).toBe(true);
    const premature = await page.evaluate(() => ({
      marks: performance.getEntriesByName('ptp:interactive').length,
      state: (document.querySelector('[data-lab-id="ch1.blackbody-spectrum"]') as HTMLElement)?.dataset.state ?? '',
    }));
    expect(premature.marks, 'ptp:interactive must NOT fire while chunk retry is still pending').toBe(0);
    expect(premature.state).toBe('loading');

    // After the 2s inline retry completes, ptp:interactive fires AND the above-the-fold lab is active with bound controls!
    await page.waitForFunction(() => performance.getEntriesByName('ptp:interactive').length > 0, { timeout: 10000 });
    const readyState = await page.evaluate(() => {
      const el = document.querySelector<HTMLElement>('[data-lab-id="ch1.blackbody-spectrum"]')!;
      return {
        state: el.dataset.state,
        controlsBound: el.dataset.controlsBound,
        markMs: performance.getEntriesByName('ptp:interactive')[0]?.startTime ?? 0,
      };
    });
    expect(readyState.state).toBe('active');
    expect(readyState.controlsBound).toBe('true');
    expect(readyState.markMs).toBeGreaterThanOrEqual(1900);
    await ctx.close();
  }, 30000);
});
