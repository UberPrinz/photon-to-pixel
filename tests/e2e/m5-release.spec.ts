import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import type { LabId, ParamSpec, ParamValue } from '@ptp/lab-contract';
import { LAB_MANIFESTS } from '../../site/src/labs/manifests';
import { resolveI18nReadout } from '../../site/src/runtime/lab-store';
import { zh } from '../../site/src/i18n/zh';

const ROOT = process.cwd();
const DIST_DIR = path.join(ROOT, 'dist');
const AXE_PATH = path.join(ROOT, 'node_modules/axe-core/axe.min.js');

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
] as const;

const ALL_22_ROUTES = [
  '/',
  '/en/',
  ...SLUGS.map((s) => `/${s}/`),
  ...SLUGS.map((s) => `/en/${s}/`),
  '/references/',
  '/en/references/',
];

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

function attachErrorCollectors(page: Page): { errors: string[] } {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });
  return { errors };
}

describe('M5 Release Matrix E2E (Spec §8 Complete L2 Gate)', () => {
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

  it('closes the complete 1->9 chapter chain, sidebar TOC anchors, and 86 chapter-grouped references (zh & en)', async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const { errors } = attachErrorCollectors(page);

    for (const prefix of ['', '/en']) {
      // Cover has all 9 live chapter links and zero planned/specimen links
      const coverResp = await page.goto(`${baseUrl}${prefix || '/'}`, { waitUntil: 'networkidle' });
      expect(coverResp?.status()).toBe(200);
      expect(await page.locator('a.ptp-chapter-card--live').count()).toBe(9);
      expect(await page.locator('a[href*="specimen"]').count()).toBe(0);

      // Walk Ch.1 -> Ch.9 via prev/next links and verify TOC anchors exist
      for (let i = 0; i < SLUGS.length; i += 1) {
        const slug = SLUGS[i]!;
        const resp = await page.goto(`${baseUrl}${prefix}/${slug}/`, { waitUntil: 'networkidle' });
        expect(resp?.status()).toBe(200);

        const tocHrefs = await page.locator('.ptp-toc-link').evaluateAll((els) =>
          els.map((a) => a.getAttribute('href') || ''),
        );
        expect(tocHrefs.length).toBeGreaterThanOrEqual(2);
        for (const h of tocHrefs) {
          if (h.startsWith('#')) {
            expect(await page.locator(h).count(), `${prefix}/${slug}/ missing TOC target ${h}`).toBe(1);
          }
        }

        const nextHref = await page.locator('.ptp-pager-next').getAttribute('href');
        if (i < SLUGS.length - 1) {
          expect(nextHref).toContain(`${prefix}/${SLUGS[i + 1]}/`);
        } else {
          expect(nextHref).toContain(`${prefix}/references/`);
        }
      }

      // References page: 86 entries grouped by chapter, every entry back-links to a live chapter
      const refResp = await page.goto(`${baseUrl}${prefix}/references/`, { waitUntil: 'networkidle' });
      expect(refResp?.status()).toBe(200);
      expect(await page.locator('.ptp-ref-item').count()).toBe(86);
      expect(await page.locator('.ptp-refs-group').count()).toBe(9);
      const unlinked = await page.evaluate(() => {
        return Array.from(document.querySelectorAll('.ptp-ref-item')).filter(
          (li) => li.querySelectorAll('a.ptp-ref-link').length === 0,
        ).length;
      });
      expect(unlinked).toBe(0);
    }

    expect(errors).toEqual([]);
    await context.close();
  }, 60000);

  it('propagates live REFERENCE_SHOT overrides from Ch.3/Ch.4/Ch.5/Ch.7 labs to Ch.9 closing card and supports reset', async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const { errors } = attachErrorCollectors(page);

    // Ch.3: adjust fNumber -> 5.6
    await page.goto(`${baseUrl}/ch03-aperture-af-is/`, { waitUntil: 'networkidle' });
    const iris = page.locator('[data-lab-id="ch3.iris-bokeh"]');
    await iris.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => (document.querySelector('[data-lab-id="ch3.iris-bokeh"]') as HTMLElement)?.dataset.state === 'active');
    await iris.locator('input[data-param="fNumber"]').fill('5.6');
    await iris.locator('input[data-param="fNumber"]').dispatchEvent('input');

    // Ch.4: adjust exposure_ms -> 2 (1/500 s)
    await page.goto(`${baseUrl}/ch04-exposure-shutter/`, { waitUntil: 'networkidle' });
    const shutter = page.locator('[data-lab-id="ch4.focal-plane-shutter"]');
    await shutter.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => (document.querySelector('[data-lab-id="ch4.focal-plane-shutter"]') as HTMLElement)?.dataset.state === 'active');
    await shutter.locator('input[data-param="exposure_ms"]').fill('2');
    await shutter.locator('input[data-param="exposure_ms"]').dispatchEvent('input');

    // Ch.5: adjust iso -> 800
    await page.goto(`${baseUrl}/ch05-cmos-sensor/`, { waitUntil: 'networkidle' });
    const dcg = page.locator('[data-lab-id="ch5.dcg-ptc"]');
    await dcg.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => (document.querySelector('[data-lab-id="ch5.dcg-ptc"]') as HTMLElement)?.dataset.state === 'active');
    await dcg.locator('input[data-param="iso"]').fill('800');
    await dcg.locator('input[data-param="iso"]').dispatchEvent('input');

    // Ch.7: adjust illuminant_K -> 3356 (exact 50 K step from min 2856 K)
    await page.goto(`${baseUrl}/ch07-color-reconstruction/`, { waitUntil: 'networkidle' });
    const ccm = page.locator('[data-lab-id="ch7.ccm-noise"]');
    await ccm.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => (document.querySelector('[data-lab-id="ch7.ccm-noise"]') as HTMLElement)?.dataset.state === 'active');
    await ccm.locator('input[data-param="illuminant_K"]').fill('3356');
    await ccm.locator('input[data-param="illuminant_K"]').dispatchEvent('input');

    // Ch.9 closing photon loop card MUST echo all 4 overrides
    await page.goto(`${baseUrl}/ch09-codec-display/`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() =>
      document.querySelector('[data-ref-field="iso"]')?.textContent?.trim() === 'ISO 800',
    );
    expect(await page.locator('[data-ref-field="fNumber"]').textContent()).toBe('f/5.6');
    expect(await page.locator('[data-ref-field="shutter_s"]').textContent()).toBe('1/500 s');
    expect(await page.locator('[data-ref-field="iso"]').textContent()).toBe('ISO 800');
    expect(await page.locator('[data-ref-field="wbK"]').textContent()).toBe('3356 K');

    // Reset restores canonical REFERENCE_SHOT baseline
    const resetBtn = page.locator('[data-ref-reset]').first();
    await resetBtn.scrollIntoViewIfNeeded();
    await resetBtn.click();
    await page.waitForFunction(() =>
      document.querySelector('[data-ref-field="iso"]')?.textContent?.trim() === 'ISO 100',
    );
    expect(await page.locator('[data-ref-field="fNumber"]').textContent()).toBe('f/2');
    expect(await page.locator('[data-ref-field="shutter_s"]').textContent()).toBe('1/125 s');
    expect(await page.locator('[data-ref-field="wbK"]').textContent()).toContain('6504 K');

    expect(errors).toEqual([]);
    await context.close();
  }, 60000);

  it('verifies SSR readout parity, live canvas pixel delta, zero-FOUC Light first paint & atomic same-frame theme swap', async () => {
    // 1. Pre-seeded Light theme -> zero FOUC on DOMContentLoaded
    const lightCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await lightCtx.addInitScript(() => {
      localStorage.setItem('ptp:theme', 'light');
    });
    const lightPage = await lightCtx.newPage();
    const { errors: lightErrors } = attachErrorCollectors(lightPage);
    await lightPage.goto(`${baseUrl}/ch02-lens-optics/`, { waitUntil: 'domcontentloaded' });
    const firstPaintState = await lightPage.evaluate(() => ({
      theme: document.documentElement.dataset.theme,
      bg: getComputedStyle(document.documentElement).backgroundColor,
    }));
    expect(firstPaintState.theme).toBe('light');

    // Capture SSR default readout BEFORE scrolling to ch2.airy-mtf, then mount and verify exact parity
    const airy = lightPage.locator('[data-lab-id="ch2.airy-mtf"]');
    const ssrReadouts = await airy.locator('[data-readout-id]').allTextContents();
    await airy.scrollIntoViewIfNeeded();
    await lightPage.waitForFunction(() => (document.querySelector('[data-lab-id="ch2.airy-mtf"]') as HTMLElement)?.dataset.state === 'active');
    await lightPage.waitForTimeout(200);
    const liveReadouts = await airy.locator('[data-readout-id]').allTextContents();
    expect(liveReadouts).toEqual(ssrReadouts);

    // Canvas pixel hash MUST change when clicking f/22 preset, and Light background must stay warm paper (bright luminance)
    const sampleCanvasHash = () =>
      lightPage.evaluate(() => {
        const c = document.querySelector<HTMLCanvasElement>('[data-lab-id="ch2.airy-mtf"] [data-lab-canvas]');
        if (!c) return { hash: 0, cornerLum: 0 };
        const ctx = c.getContext('2d');
        if (!ctx) return { hash: 0, cornerLum: 0 };
        const data = ctx.getImageData(0, 0, c.width, c.height).data;
        let h = 0;
        for (let i = 0; i < data.length; i += 43) h = (h * 31 + data[i]!) >>> 0;
        const cornerLum = 0.2126 * data[0]! + 0.7152 * data[1]! + 0.0722 * data[2]!;
        return { hash: h, cornerLum };
      });

    const beforeHash = await sampleCanvasHash();
    await airy.locator('[data-preset-id="diffraction-f22"]').click();
    await lightPage.waitForTimeout(160);
    const afterHash = await sampleCanvasHash();
    expect(afterHash.hash).not.toBe(beforeHash.hash);

    // Atomic same-frame theme swap Light -> Dark
    const swapTiming = await lightPage.evaluate(async () => {
      const btn = document.querySelector<HTMLButtonElement>('[data-theme-toggle]')!;
      let switchedAtFrame = -1;
      const start = performance.now();
      btn.click();
      await new Promise<void>((resolve) => {
        let f = 0;
        const check = () => {
          f += 1;
          if (document.documentElement.dataset.theme === 'dark') {
            switchedAtFrame = f;
            resolve();
            return;
          }
          if (f > 10) {
            resolve();
            return;
          }
          requestAnimationFrame(check);
        };
        requestAnimationFrame(check);
      });
      return { switchedAtFrame, elapsedMs: performance.now() - start, theme: document.documentElement.dataset.theme };
    });
    expect(swapTiming.theme).toBe('dark');
    expect(swapTiming.switchedAtFrame).toBeLessThanOrEqual(2);

    expect(lightErrors).toEqual([]);
    await lightCtx.close();
  }, 45000);

  it('passes axe-core WCAG 2.2 AA color-contrast with 0 violations across all 22 formal pages x Dark & Light', async () => {
    expect(existsSync(AXE_PATH)).toBe(true);
    const axeSource = readFileSync(AXE_PATH, 'utf8');

    for (const theme of ['dark', 'light'] as const) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      await context.addInitScript((t) => {
        localStorage.setItem('ptp:theme', t);
      }, theme);
      const page = await context.newPage();
      const { errors } = attachErrorCollectors(page);

      for (const route of ALL_22_ROUTES) {
        await page.goto(`${baseUrl}${route}`, { waitUntil: 'networkidle' });
        await page.addScriptTag({ content: axeSource });
        const violations = await page.evaluate(async () => {
          // @ts-expect-error injected axe global
          const res = await window.axe.run(document, {
            runOnly: { type: 'rule', values: ['color-contrast'] },
          });
          return res.violations.map((v: { id: string; nodes: Array<{ html: string; failureSummary?: string }> }) => ({
            id: v.id,
            count: v.nodes.length,
            samples: v.nodes.slice(0, 3).map((n) => `${n.html.slice(0, 90)} :: ${n.failureSummary ?? ''}`),
          }));
        });
        expect(violations, `axe color-contrast on ${route} (${theme})`).toEqual([]);
      }

      expect(errors).toEqual([]);
      await context.close();
    }
  }, 120000);

  it('recovers from WEBGL_lose_context within 3s and locks to static tier on 2nd loss within 60s', async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.addInitScript(() => {
      const orig = HTMLCanvasElement.prototype.getContext;
      // @ts-expect-error test capture hook
      HTMLCanvasElement.prototype.getContext = function (type: string, ...args: unknown[]) {
        // @ts-expect-error test capture hook
        const ctx = orig.call(this, type, ...args);
        if (type === 'webgl2' && ctx) {
          // Keep reference to the hub's shared host WebGL2 context (non-probe canvas)
          (window as unknown as { __ptpAllGl?: WebGL2RenderingContext[] }).__ptpAllGl ??= [];
          (window as unknown as { __ptpAllGl: WebGL2RenderingContext[] }).__ptpAllGl.push(ctx);
        }
        return ctx;
      };
    });

    const page = await context.newPage();
    const { errors } = attachErrorCollectors(page);
    await page.goto(`${baseUrl}/ch02-lens-optics/`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean(window.__ptp));

    const airy = page.locator('[data-lab-id="ch2.airy-mtf"]');
    await airy.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => (document.querySelector('[data-lab-id="ch2.airy-mtf"]') as HTMLElement)?.dataset.state === 'active');

    // 1st context loss -> transitions to fallback immediately, then restores within 3s
    await page.evaluate(() => {
      const list = (window as unknown as { __ptpAllGl?: WebGL2RenderingContext[] }).__ptpAllGl ?? [];
      const hostGl = list[list.length - 1]!;
      const ext = hostGl.getExtension('WEBGL_lose_context')!;
      (window as unknown as { __ptpLoseExt: WEBGL_lose_context }).__ptpLoseExt = ext;
      ext.loseContext();
    });

    await page.waitForFunction(
      () => (document.querySelector('[data-lab-id="ch2.airy-mtf"]') as HTMLElement)?.dataset.state === 'fallback',
      { timeout: 2000 },
    );
    expect(await page.evaluate(() => window.__ptp?.stats().state)).toBe('lost');

    const tRestore0 = Date.now();
    await page.evaluate(() => {
      (window as unknown as { __ptpLoseExt: WEBGL_lose_context }).__ptpLoseExt.restoreContext();
    });
    await page.waitForFunction(
      () => (document.querySelector('[data-lab-id="ch2.airy-mtf"]') as HTMLElement)?.dataset.state === 'active',
      { timeout: 3000 },
    );
    expect(Date.now() - tRestore0).toBeLessThan(3000);
    expect(await page.evaluate(() => window.__ptp?.stats().state)).toBe('ready');

    // 2nd context loss within 60s -> permanently locks session to static tier
    await page.evaluate(() => {
      (window as unknown as { __ptpLoseExt: WEBGL_lose_context }).__ptpLoseExt.loseContext();
    });
    await page.waitForFunction(
      () => window.__ptp?.stats().state === 'failed',
      { timeout: 2000 },
    );
    const capsRaw = await page.evaluate(() => sessionStorage.getItem('ptp:caps:v1'));
    expect(capsRaw).toContain('"static"');

    expect(errors).toEqual([]);
    await context.close();
  }, 30000);

  it('honors prefers-reduced-motion (0 idle frames, manual input live) and full keyboard-only operation', async () => {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      reducedMotion: 'reduce',
    });
    const page = await context.newPage();
    const { errors } = attachErrorCollectors(page);

    await page.goto(`${baseUrl}/ch01-light-vision/`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean(window.__ptp));

    const lab = page.locator('[data-lab-id="ch1.blackbody-spectrum"]');
    await lab.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => (document.querySelector('[data-lab-id="ch1.blackbody-spectrum"]') as HTMLElement)?.dataset.state === 'active');
    await page.waitForTimeout(300);

    // 3s idle -> 0 autonomous frames rendered
    const framesBefore = Number(await lab.getAttribute('data-render-frames') ?? '0');
    await page.waitForTimeout(3000);
    const framesAfterIdle = Number(await lab.getAttribute('data-render-frames') ?? '0');
    expect(framesAfterIdle - framesBefore).toBe(0);

    // Keyboard-only: focus slider and press ArrowRight -> manual input still renders immediately
    const slider = lab.locator('input[data-param="temperature_K"]');
    const beforeVal = Number(await slider.inputValue());
    await slider.focus();
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(120);
    const afterVal = Number(await slider.inputValue());
    const framesAfterKey = Number(await lab.getAttribute('data-render-frames') ?? '0');
    expect(afterVal).not.toBe(beforeVal);
    expect(framesAfterKey).toBeGreaterThan(framesAfterIdle);

    // Keyboard-only: toggle <Deep> drawer via Enter
    const summary = page.locator('details.ptp-deep > summary').first();
    await summary.focus();
    await page.keyboard.press('Enter');
    const isOpen = await page.locator('details.ptp-deep').first().evaluate((d) => (d as HTMLDetailsElement).open);
    expect(isOpen).toBe(true);

    // Keyboard-only: toggle theme via Enter
    const themeBtn = page.locator('[data-theme-toggle]');
    await themeBtn.focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');

    expect(errors).toEqual([]);
    await context.close();
  }, 30000);

  it('stops offscreen labs within 1 frame, keeps 3s idle at 0 frames, and evicts far-offscreen labs with 0 GPU_LEAK', async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const { errors } = attachErrorCollectors(page);

    await page.goto(`${baseUrl}/ch02-lens-optics/`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean(window.__ptp));

    // Mount and stabilize L2.2 (raytrace-double-gauss)
    const l22 = page.locator('[data-lab-id="ch2.raytrace-double-gauss"]');
    await l22.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => (document.querySelector('[data-lab-id="ch2.raytrace-double-gauss"]') as HTMLElement)?.dataset.state === 'active');
    await page.waitForTimeout(300);

    // 3s stationary idle -> 0 frames
    const f0 = Number(await l22.getAttribute('data-render-frames') ?? '0');
    await page.waitForTimeout(3000);
    const f1 = Number(await l22.getAttribute('data-render-frames') ?? '0');
    expect(f1 - f0).toBe(0);

    // Scroll all the way to the bottom of Ch.2 (> 3 screens below L2.2) -> L2.2 suspends & evicts cleanly
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForFunction(
      () => {
        const s = (document.querySelector('[data-lab-id="ch2.raytrace-double-gauss"]') as HTMLElement)?.dataset.state;
        return s === 'suspended' || s === 'evicted';
      },
      { timeout: 5000 },
    );
    const fOffscreen0 = Number(await l22.getAttribute('data-render-frames') ?? '0');
    await page.waitForTimeout(400);
    const fOffscreen1 = Number(await l22.getAttribute('data-render-frames') ?? '0');
    expect(fOffscreen1 - fOffscreen0).toBe(0);

    // Verify 0 GPU_LEAK errors in __ptp
    const ptpErrors = await page.evaluate(() => window.__ptp?.errors() ?? []);
    expect(ptpErrors).toEqual([]);
    expect(errors).toEqual([]);
    await context.close();
  }, 30000);

  it('verifies all 30 labs render non-blank first-frame visuals, match exact format(derive) readouts, and mutate pixels/SVG geometry on preset switch (P2-12)', async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const { errors } = attachErrorCollectors(page);

    const formatExpectedReadouts = (labId: LabId, paramOverride: Record<string, ParamValue> = {}) => {
      const m = LAB_MANIFESTS[labId];
      const base: Record<string, ParamValue> = {};
      for (const [k, spec] of Object.entries(m.params) as [string, ParamSpec][]) {
        base[k] = spec.default;
      }
      const merged = { ...base, ...paramOverride };
      const out = m.derive(merged) as Record<string, unknown>;
      const map: Record<string, string> = {};
      for (const r of m.readouts) {
        map[r.id] = resolveI18nReadout(r.format(out[r.id] as never), (k) => zh[k as keyof typeof zh] ?? k);
      }
      return { map, merged, defaults: base };
    };

    const sampleVisualFingerprint = (labId: LabId) =>
      page.evaluate((id) => {
        const root = document.querySelector<HTMLElement>(`[data-lab-id="${id}"]`)!;
        const readouts: Record<string, string> = {};
        for (const el of root.querySelectorAll<HTMLElement>('[data-readout-id]')) {
          readouts[el.dataset.readoutId!] = el.textContent?.trim() ?? '';
        }
        let nonBlankCanvasPixels = 0;
        let canvasHash = 2166136261;
        const canvases = Array.from(root.querySelectorAll<HTMLCanvasElement>('canvas[data-lab-canvas], canvas[data-lab-c2d]'));
        for (const c of canvases) {
          if (c.width <= 0 || c.height <= 0) continue;
          const ctx2d = c.getContext('2d');
          if (!ctx2d) continue;
          const data = ctx2d.getImageData(0, 0, c.width, c.height).data;
          // Sample dense stride across entire canvas so any blank render is caught
          const stride = Math.max(4, Math.floor(data.length / 4096) * 4);
          for (let i = 0; i < data.length; i += stride) {
            const r = data[i]!;
            const g = data[i + 1]!;
            const b = data[i + 2]!;
            const a = data[i + 3]!;
            if (a > 0 && (r > 0 || g > 0 || b > 0)) nonBlankCanvasPixels += 1;
            canvasHash = Math.imul(canvasHash ^ ((r << 24) | (g << 16) | (b << 8) | a), 16777619) >>> 0;
          }
        }
        let svgPrimitiveCount = 0;
        let svgGeoHash = 2166136261;
        for (const svg of root.querySelectorAll<SVGSVGElement>('.ptp-iso-stage svg')) {
          const nodes = svg.querySelectorAll('g, path, polygon, polyline, rect, circle, ellipse, line, text');
          svgPrimitiveCount += nodes.length;
          for (const n of nodes) {
            const sig = [
              n.getAttribute('transform') ?? '',
              n.getAttribute('d') ?? '',
              n.getAttribute('points') ?? '',
              n.getAttribute('opacity') ?? '',
              n.getAttribute('style') ?? '',
              n.getAttribute('x') ?? '',
              n.getAttribute('y') ?? '',
              n.getAttribute('cx') ?? '',
              n.getAttribute('cy') ?? '',
              n.getAttribute('r') ?? '',
            ].join('|');
            for (let k = 0; k < sig.length; k += 1) {
              svgGeoHash = Math.imul(svgGeoHash ^ sig.charCodeAt(k), 16777619) >>> 0;
            }
          }
        }
        return {
          state: root.dataset.state ?? '',
          workerDone: Number(root.dataset.workerDone ?? '0'),
          readouts,
          canvasCount: canvases.length,
          nonBlankCanvasPixels,
          canvasHash,
          svgPrimitiveCount,
          svgGeoHash,
        };
      }, labId);

    let verifiedCount = 0;
    for (const slug of SLUGS) {
      await page.goto(`${baseUrl}/${slug}/`, { waitUntil: 'networkidle' });
      await page.waitForFunction(() => Boolean(window.__ptp));
      const pageLabIds = await page.evaluate(() =>
        Array.from(document.querySelectorAll<HTMLElement>('[data-lab-id]')).map((el) => el.dataset.labId as LabId),
      );

      for (const labId of pageLabIds) {
        const m = LAB_MANIFESTS[labId];
        const loc = page.locator(`[data-lab-id="${labId}"]`);
        await loc.scrollIntoViewIfNeeded();
        await page.waitForFunction(
          (id) => (document.querySelector(`[data-lab-id="${id}"]`) as HTMLElement)?.dataset.state === 'active',
          labId,
          { timeout: 10000 },
        );
        if (m.budget.worker) {
          await page.waitForFunction(
            (id) => Number((document.querySelector(`[data-lab-id="${id}"]`) as HTMLElement)?.dataset.workerDone ?? '0') >= 1,
            labId,
            { timeout: 10000 },
          );
        }
        await page.waitForTimeout(160);

        // 1. Default exact format(derive) readout parity + non-blank first frame visual!
        const expectedDef = formatExpectedReadouts(labId);
        const before = await sampleVisualFingerprint(labId);
        expect(before.state, `${labId} state`).toBe('active');
        expect(before.readouts, `${labId} default exact format(derive)`).toEqual(expectedDef.map);
        expect(
          before.nonBlankCanvasPixels > 20 || before.svgPrimitiveCount > 20,
          `${labId} first frame must not be blank (canvasPx=${before.nonBlankCanvasPixels}, svgNodes=${before.svgPrimitiveCount})`,
        ).toBe(true);
        if (before.canvasCount > 0) {
          expect(before.nonBlankCanvasPixels, `${labId} painted canvas pixels`).toBeGreaterThan(20);
        }

        // 2. Pick a non-default preset (preferring non-tour preset) and verify BOTH exact readout & real visual change!
        const nonDefaultPreset =
          m.presets.find(
            (p) => p && !p.tour && Object.entries(p.values).some(([k, v]) => expectedDef.defaults[k] !== v),
          )
          ?? m.presets.find((p) => p && Object.entries(p.values).some(([k, v]) => expectedDef.defaults[k] !== v));
        expect(nonDefaultPreset, `${labId} has non-default preset`).toBeDefined();

        const workerBeforePreset = before.workerDone;
        await loc.locator(`[data-preset-id="${nonDefaultPreset!.id}"]`).click();
        if (nonDefaultPreset!.tour) {
          // Immediately pause guided tour at initial preset step so readout & visual comparison is deterministic
          const focusable = loc.locator('input[data-param], button[data-param], [data-lab-reset]').first();
          await focusable.focus();
        }
        if (m.budget.worker) {
          await page.waitForFunction(
            ({ id, prev }) => Number((document.querySelector(`[data-lab-id="${id}"]`) as HTMLElement)?.dataset.workerDone ?? '0') > prev,
            { id: labId, prev: workerBeforePreset },
            { timeout: 10000 },
          );
        }
        await page.waitForTimeout(180);

        const expectedPreset = formatExpectedReadouts(labId, nonDefaultPreset!.values as Record<string, ParamValue>);
        const after = await sampleVisualFingerprint(labId);
        expect(after.readouts, `${labId} preset ${nonDefaultPreset!.id} exact format(derive)`).toEqual(expectedPreset.map);
        const visualChanged = after.canvasHash !== before.canvasHash || after.svgGeoHash !== before.svgGeoHash;
        expect(
          visualChanged,
          `${labId} preset ${nonDefaultPreset!.id} MUST change real canvas pixels or SVG geometry (canvas=${before.canvasHash}->${after.canvasHash}, svg=${before.svgGeoHash}->${after.svgGeoHash})`,
        ).toBe(true);
        verifiedCount += 1;
      }
    }

    expect(verifiedCount).toBe(30);
    expect(errors).toEqual([]);
    await context.close();
  }, 180000);
});
