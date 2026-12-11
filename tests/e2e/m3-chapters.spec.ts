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
      if (!addr || typeof addr === 'string') {
        throw new Error('Failed to bind static server');
      }
      resolve({ server, port: addr.port });
    });
  });
}

function attachErrorCollectors(page: Page): { errors: string[] } {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      errors.push(`console.error: ${msg.text()}`);
    }
  });
  return { errors };
}

describe('M3 E2E: Ch.4-Ch.6 bilingual narrative, 8 physics labs, 2 Hero Anatomy figures, dual themes & fallback', () => {
  let server: Server;
  let baseUrl = '';
  let browser: Browser;

  beforeAll(async () => {
    if (!existsSync(path.join(DIST_DIR, 'ch04-exposure-shutter/index.html'))) {
      throw new Error('dist/ch04-exposure-shutter/index.html missing — run npm run build before test:e2e');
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

  it('asserts real Metal WebGL2 GPU (not SwiftShader) in headless Chrome', async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
    const renderer = await page.evaluate(() => {
      const c = document.createElement('canvas');
      const gl = c.getContext('webgl2');
      if (!gl) return 'NO_WEBGL2';
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const r = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'MASKED';
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return r;
    });
    expect(renderer).toMatch(/Apple|Metal/i);
    expect(renderer).not.toMatch(/SwiftShader/i);
    await context.close();
  }, 20000);

  it('navigates from Cover to Ch.4, Ch.5, and Ch.6 in both zh and en with zero errors', async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const { errors } = attachErrorCollectors(page);

    for (const route of ['/', '/en/']) {
      await page.goto(`${baseUrl}${route}`, { waitUntil: 'networkidle' });
      const prefix = route === '/en/' ? '/en' : '';
      for (const slug of ['ch04-exposure-shutter', 'ch05-cmos-sensor', 'ch06-raw-isp-frontend']) {
        const href = `${prefix}/${slug}/`;
        expect(await page.locator(`a[href="${href}"]`).count()).toBeGreaterThan(0);
      }
    }

    expect(errors).toEqual([]);
    await context.close();
  }, 30000);

  it('enforces dual-track zero visible KaTeX by default, reveals <Deep> formulas, and resolves Ch.4-Ch.6 <Cite> links', async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const { errors } = attachErrorCollectors(page);

    const routes = [
      '/ch04-exposure-shutter/',
      '/ch05-cmos-sensor/',
      '/ch06-raw-isp-frontend/',
      '/en/ch04-exposure-shutter/',
      '/en/ch05-cmos-sensor/',
      '/en/ch06-raw-isp-frontend/',
    ];

    for (const route of routes) {
      const resp = await page.goto(`${baseUrl}${route}`, { waitUntil: 'networkidle' });
      expect(resp?.status()).toBe(200);

      // Zero visible .katex formulas when <Deep> drawers are collapsed
      const visibleKatex = await page.evaluate(() => {
        const els = Array.from(document.querySelectorAll('.katex'));
        return els.filter((el) => {
          const rect = el.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        }).length;
      });
      expect(visibleKatex).toBe(0);

      // Expanding the first <Deep> reveals at least one KaTeX formula
      const firstDeepSummary = page.locator('details.ptp-deep > summary').first();
      await firstDeepSummary.scrollIntoViewIfNeeded();
      await firstDeepSummary.click();
      const revealedKatex = await page.evaluate(() => {
        const els = Array.from(document.querySelectorAll('details.ptp-deep[open] .katex'));
        return els.filter((el) => el.getBoundingClientRect().width > 0).length;
      });
      expect(revealedKatex).toBeGreaterThan(0);
    }

    // Verify a Ch.5 citation navigates cleanly to /references/#ref-...
    await page.goto(`${baseUrl}/ch05-cmos-sensor/`, { waitUntil: 'networkidle' });
    await page.locator('details.ptp-deep > summary').first().click();
    const citeLink = page.locator('details.ptp-deep[open] sup.ptp-cite a').first();
    const href = await citeLink.getAttribute('href');
    expect(href).toMatch(/\/references\/#ref-/);
    await citeLink.click();
    await page.waitForLoadState('networkidle');
    const hashId = (href || '').split('#')[1];
    expect(await page.locator(`#${hashId}`).count()).toBe(1);

    expect(errors).toEqual([]);
    await context.close();
  }, 45000);

  it('exercises all 8 M3 labs (presets, reset, live readouts, Strategy B 1-context cap, zero NaN/GPU_LEAK) + 2 Hero Anatomy figures', async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const { errors } = attachErrorCollectors(page);

    const chapterLabs: Array<{ route: string; labs: string[]; expectGl: boolean }> = [
      {
        route: '/ch04-exposure-shutter/',
        labs: ['ch4.metering-equivalence', 'ch4.focal-plane-shutter', 'ch4.rolling-global'],
        expectGl: true,
      },
      {
        route: '/ch05-cmos-sensor/',
        labs: ['ch5.pixel-stack-cds', 'ch5.dcg-ptc'],
        expectGl: true,
      },
      {
        route: '/ch06-raw-isp-frontend/',
        labs: ['ch6.black-level', 'ch6.raw-frontend', 'ch6.anscombe'],
        expectGl: true,
      },
    ];

    for (const chapter of chapterLabs) {
      await page.goto(`${baseUrl}${chapter.route}`, { waitUntil: 'networkidle' });
      await page.waitForFunction(() => Boolean(window.__ptp));

      for (const labId of chapter.labs) {
        const lab = page.locator(`[data-lab-id="${labId}"]`);
        expect(await lab.count()).toBe(1);
        await lab.scrollIntoViewIfNeeded();
        await page.waitForFunction(
          (id) => {
            const el = document.querySelector(`[data-lab-id="${id}"]`) as HTMLElement | null;
            return el && el.dataset.state === 'active';
          },
          labId,
          { timeout: 10000 },
        );
        await page.waitForTimeout(180);

        const readValues = async () => lab.locator('[data-readout-id]').allTextContents();
        const initialReadouts = await readValues();
        expect(initialReadouts.length).toBeGreaterThan(0);
        for (const v of initialReadouts) {
          expect(v).not.toMatch(/NaN|Infinity|undefined/);
        }

        // Click presets and confirm readouts update cleanly
        const presets = lab.locator('[data-preset-id]');
        const presetCount = await presets.count();
        expect(presetCount).toBeGreaterThanOrEqual(3);
        let changed = false;
        for (let i = 0; i < presetCount; i += 1) {
          await presets.nth(i).click();
          await page.waitForTimeout(90);
          const after = await readValues();
          for (const v of after) {
            expect(v).not.toMatch(/NaN|Infinity|undefined/);
          }
          if (after.join('|') !== initialReadouts.join('|')) {
            changed = true;
          }
        }
        expect(changed).toBe(true);

        // Reset restores initial readouts
        await lab.locator('[data-lab-reset]').click();
        await page.waitForTimeout(90);
        const restored = await readValues();
        expect(restored).toEqual(initialReadouts);
      }

      if (chapter.expectGl) {
        const stats = await page.evaluate(() => window.__ptp?.stats());
        expect(stats?.strategy).toBe('shared-2d');
        expect(stats?.contexts).toBeLessThanOrEqual(1);
      }
    }

    // Verify both Hero Anatomy figures mount with proper layer structure
    await page.goto(`${baseUrl}/ch04-exposure-shutter/`, { waitUntil: 'networkidle' });
    expect(await page.locator('[data-iso-figure="fig42-shutter"] svg').count()).toBe(1);
    await page.goto(`${baseUrl}/ch05-cmos-sensor/`, { waitUntil: 'networkidle' });
    // fig51-cmos uses 3-layer IsoGlLayer sandwich: backSvg + GL canvas + frontSvg
    expect(await page.locator('[data-iso-figure="fig51-cmos"] svg').count()).toBeGreaterThanOrEqual(2);
    expect(await page.locator('[data-iso-figure="fig51-cmos"] canvas[data-iso-gl="true"]').count()).toBe(1);

    expect(errors).toEqual([]);
    await context.close();
  }, 60000);

  it('persists Light theme across reload and hands off Ch.5 lab state across zh/en mirror', async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const { errors } = attachErrorCollectors(page);

    await page.goto(`${baseUrl}/ch05-cmos-sensor/`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean(window.__ptp));

    // Toggle to Light theme and verify persistence across reload
    await page.locator('[data-theme-toggle]').click();
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');
    await page.reload({ waitUntil: 'networkidle' });
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('light');

    // Apply 650 nm red preset on ch5.pixel-stack-cds
    const lab = page.locator('[data-lab-id="ch5.pixel-stack-cds"]');
    await lab.scrollIntoViewIfNeeded();
    await page.waitForFunction(
      () => (document.querySelector('[data-lab-id="ch5.pixel-stack-cds"]') as HTMLElement)?.dataset.state === 'active',
    );
    await lab.locator('[data-preset-id="red-650"]').click();
    await page.waitForTimeout(80);
    expect(Number(await lab.locator('input[data-param="wavelength_nm"]').inputValue())).toBe(650);

    // Switch to English mirror and verify state handoff
    await page.locator('[data-locale-switch]').click();
    await page.waitForURL(/\/en\/ch05-cmos-sensor\//);
    await page.waitForFunction(() => Boolean(window.__ptp));
    const enLab = page.locator('[data-lab-id="ch5.pixel-stack-cds"]');
    await enLab.scrollIntoViewIfNeeded();
    await page.waitForFunction(
      () => (document.querySelector('[data-lab-id="ch5.pixel-stack-cds"]') as HTMLElement)?.dataset.state === 'active',
    );
    expect(Number(await enLab.locator('input[data-param="wavelength_nm"]').inputValue())).toBe(650);

    expect(errors).toEqual([]);
    await context.close();
  }, 30000);

  it('has zero horizontal overflow and zero [data-fit] clipping at 1440x900 and 390x844 across Ch.4-Ch.6 zh & en', async () => {
    const routes = [
      '/ch04-exposure-shutter/',
      '/en/ch04-exposure-shutter/',
      '/ch05-cmos-sensor/',
      '/en/ch05-cmos-sensor/',
      '/ch06-raw-isp-frontend/',
      '/en/ch06-raw-isp-frontend/',
    ];

    for (const vp of [
      { width: 1440, height: 900 },
      { width: 390, height: 844 },
    ]) {
      const context = await browser.newContext({ viewport: vp });
      const page = await context.newPage();
      const { errors } = attachErrorCollectors(page);

      for (const route of routes) {
        await page.goto(`${baseUrl}${route}`, { waitUntil: 'networkidle' });
        const layoutCheck = await page.evaluate(() => {
          const overflow = document.documentElement.scrollWidth - window.innerWidth;
          const clipped: string[] = [];
          for (const el of Array.from(document.querySelectorAll<HTMLElement>('[data-fit]'))) {
            if (el.scrollWidth > el.clientWidth + 2) {
              clipped.push(`${el.tagName}:${el.textContent?.trim().slice(0, 24)} (${el.scrollWidth}>${el.clientWidth})`);
            }
          }
          return { overflow, clipped };
        });
        expect(layoutCheck.overflow, `${route} @ ${vp.width}px horizontal overflow`).toBeLessThanOrEqual(1);
        expect(layoutCheck.clipped, `${route} @ ${vp.width}px [data-fit] clipped`).toEqual([]);
      }
      expect(errors).toEqual([]);
      await context.close();
    }
  }, 60000);

  it('degrades gracefully when WebGL2 is unavailable: displays M3 AVIF poster and keeps live CPU readouts', async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.addInitScript(() => {
      const orig = HTMLCanvasElement.prototype.getContext;
      // @ts-expect-error test shim
      HTMLCanvasElement.prototype.getContext = function (type: string, ...rest: unknown[]) {
        if (type === 'webgl2') return null;
        // @ts-expect-error test shim
        return orig.call(this, type, ...rest);
      };
    });

    const page = await context.newPage();
    const { errors } = attachErrorCollectors(page);
    await page.goto(`${baseUrl}/ch05-cmos-sensor/`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean(window.__ptp));

    const lab = page.locator('[data-lab-id="ch5.dcg-ptc"]');
    await lab.scrollIntoViewIfNeeded();
    await page.waitForFunction(
      () => (document.querySelector('[data-lab-id="ch5.dcg-ptc"]') as HTMLElement)?.dataset.state === 'fallback',
      { timeout: 10000 },
    );

    const posterCheck = await lab.locator('.ptp-lab-poster').evaluate((img: HTMLImageElement) => ({
      complete: img.complete,
      naturalWidth: img.naturalWidth,
      src: img.getAttribute('src'),
    }));
    expect(posterCheck.complete).toBe(true);
    expect(posterCheck.naturalWidth).toBeGreaterThan(0);
    expect(posterCheck.src).toContain('ch5.dcg-ptc-dark.avif');

    const fallbackMsg = await lab.locator('[data-lab-fallback-msg]').textContent();
    expect(fallbackMsg?.trim().length).toBeGreaterThan(10);

    // Preset click still updates CPU readouts live
    const before = await lab.locator('[data-readout-id="readNoise_e"]').textContent();
    await lab.locator('[data-preset-id="hcg-800"]').click();
    await page.waitForTimeout(80);
    const after = await lab.locator('[data-readout-id="readNoise_e"]').textContent();
    expect(after).not.toBe(before);
    expect(after).toMatch(/1\.20/);

    expect(errors).toEqual([]);
    await context.close();
  }, 30000);
});
