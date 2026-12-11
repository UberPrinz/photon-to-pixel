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

describe('M2 E2E: Cover + Ch.1-Ch.3, 10 labs, 4 Anatomy figures, dual themes & fallback', () => {
  let server: Server;
  let baseUrl = '';
  let browser: Browser;

  beforeAll(async () => {
    if (!existsSync(path.join(DIST_DIR, 'index.html'))) {
      throw new Error('dist/index.html missing — run npm run build before test:e2e');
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

  it('renders Cover (zh & en) with Reference Shot card, Ch.1-Ch.3 links, and zero errors', async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const { errors } = attachErrorCollectors(page);

    for (const route of ['/', '/en/']) {
      const resp = await page.goto(`${baseUrl}${route}`, { waitUntil: 'networkidle' });
      expect(resp?.status()).toBe(200);
      await page.waitForFunction(() => Boolean(window.__ptp));

      // Default theme on fresh visit must be Optical Darkroom
      const theme = await page.evaluate(() => document.documentElement.dataset.theme);
      expect(theme).toBe('dark');

      const refFields = await page.locator('[data-ref-field]').count();
      expect(refFields).toBeGreaterThanOrEqual(4);

      const prefix = route === '/en/' ? '/en' : '';
      for (const slug of ['ch01-light-vision', 'ch02-lens-optics', 'ch03-aperture-af-is']) {
        const href = `${prefix}/${slug}/`;
        const linkCount = await page.locator(`a[href="${href}"]`).count();
        expect(linkCount).toBeGreaterThan(0);
      }
    }

    expect(errors).toEqual([]);
    await context.close();
  }, 30000);

  it('enforces dual-track zero visible KaTeX by default, reveals formulas in <Deep>, and resolves <Cite> links', async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const { errors } = attachErrorCollectors(page);

    for (const route of [
      '/ch01-light-vision/',
      '/ch02-lens-optics/',
      '/ch03-aperture-af-is/',
      '/en/ch01-light-vision/',
      '/en/ch02-lens-optics/',
      '/en/ch03-aperture-af-is/',
    ]) {
      const resp = await page.goto(`${baseUrl}${route}`, { waitUntil: 'networkidle' });
      expect(resp?.status()).toBe(200);

      // Zero visible .katex formulas when <Deep> drawers are closed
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

    // Click a <Cite> inside expanded <Deep> on Ch.1 and verify references page target & back-link
    await page.goto(`${baseUrl}/ch01-light-vision/`, { waitUntil: 'networkidle' });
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

  it('exercises all 10 M2 labs (presets, reset, live readouts, Strategy B 1-context cap, zero NaN/GPU_LEAK)', async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const { errors } = attachErrorCollectors(page);

    const chapterLabs: Array<{ route: string; labs: string[]; expectGl: boolean }> = [
      {
        route: '/ch01-light-vision/',
        labs: ['ch1.blackbody-spectrum', 'ch1.cones-metamerism'],
        expectGl: true,
      },
      {
        route: '/ch02-lens-optics/',
        labs: [
          'ch2.pinhole-lens',
          'ch2.raytrace-double-gauss',
          'ch2.seidel-workshop',
          'ch2.coating-ghost',
          'ch2.airy-mtf',
        ],
        expectGl: true,
      },
      {
        route: '/ch03-aperture-af-is/',
        labs: ['ch3.iris-bokeh', 'ch3.pdaf-cdaf', 'ch3.ibis-stage'],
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

        // Read default readout snapshot
        const readValues = async () =>
          lab.locator('[data-readout-id]').allTextContents();

        const initialReadouts = await readValues();
        expect(initialReadouts.length).toBeGreaterThan(0);
        for (const v of initialReadouts) {
          expect(v).not.toMatch(/NaN|Infinity|undefined/);
        }

        // Click presets and verify valid live updates (at least one preset changes readouts)
        const presets = lab.locator('[data-preset-id]');
        const presetCount = await presets.count();
        expect(presetCount).toBeGreaterThanOrEqual(2);
        let changed = false;
        for (let i = 0; i < presetCount; i += 1) {
          await presets.nth(i).click();
          await page.waitForTimeout(80);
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
        await page.waitForTimeout(80);
        const restored = await readValues();
        expect(restored).toEqual(initialReadouts);
      }

      if (chapter.expectGl) {
        const stats = await page.evaluate(() => window.__ptp?.stats());
        expect(stats?.strategy).toBe('shared-2d');
        expect(stats?.contexts).toBeLessThanOrEqual(1);
      }
    }

    // Ensure all 4 Anatomy SVGs rendered with high part counts
    await page.goto(`${baseUrl}/ch02-lens-optics/`, { waitUntil: 'networkidle' });
    expect(await page.locator('[data-iso-figure="fig21-bench"] svg').count()).toBe(1);
    await page.goto(`${baseUrl}/ch03-aperture-af-is/`, { waitUntil: 'networkidle' });
    expect(await page.locator('[data-iso-figure="fig31-iris"] svg').count()).toBe(1);
    expect(await page.locator('[data-iso-figure="fig32-pdaf"] svg').count()).toBeGreaterThanOrEqual(2);
    expect(await page.locator('[data-iso-figure="fig33-ibis"] svg').count()).toBe(1);

    expect(errors).toEqual([]);
    await context.close();
  }, 60000);

  it('persists Light theme across reload (zero FOUC) and hands off lab state across zh/en mirror', async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const { errors } = attachErrorCollectors(page);

    await page.goto(`${baseUrl}/ch01-light-vision/`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean(window.__ptp));

    // Switch to Light theme
    await page.locator('[data-theme-toggle]').click();
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');

    // Reload and verify Light persists immediately
    await page.reload({ waitUntil: 'networkidle' });
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('light');

    // Change ch1.blackbody-spectrum preset to Candle (1850 K)
    const lab = page.locator('[data-lab-id="ch1.blackbody-spectrum"]');
    await lab.scrollIntoViewIfNeeded();
    await page.waitForFunction(
      () => (document.querySelector('[data-lab-id="ch1.blackbody-spectrum"]') as HTMLElement)?.dataset.state === 'active',
    );
    await lab.locator('[data-preset-id="candle-1850"]').click();
    await page.waitForTimeout(80);
    const zhTemp = await lab.locator('input[data-param="temperature_K"]').inputValue();
    expect(Number(zhTemp)).toBe(1850);

    // Switch language mirror -> /en/ch01-light-vision/
    await page.locator('[data-locale-switch]').click();
    await page.waitForURL(/\/en\/ch01-light-vision\//);
    await page.waitForFunction(() => Boolean(window.__ptp));
    const enLab = page.locator('[data-lab-id="ch1.blackbody-spectrum"]');
    await enLab.scrollIntoViewIfNeeded();
    await page.waitForFunction(
      () => (document.querySelector('[data-lab-id="ch1.blackbody-spectrum"]') as HTMLElement)?.dataset.state === 'active',
    );
    const enTemp = await enLab.locator('input[data-param="temperature_K"]').inputValue();
    expect(Number(enTemp)).toBe(1850);

    expect(errors).toEqual([]);
    await context.close();
  }, 30000);

  it('has zero horizontal overflow and zero [data-fit] clipping at 1440x900 and 390x844 in zh & en', async () => {
    const routes = [
      '/',
      '/en/',
      '/ch01-light-vision/',
      '/en/ch01-light-vision/',
      '/ch02-lens-optics/',
      '/en/ch02-lens-optics/',
      '/ch03-aperture-af-is/',
      '/en/ch03-aperture-af-is/',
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

  it('degrades gracefully when WebGL2 is unavailable: shows AVIF poster and keeps live CPU readouts', async () => {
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
    await page.goto(`${baseUrl}/ch02-lens-optics/`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean(window.__ptp));

    const lab = page.locator('[data-lab-id="ch2.airy-mtf"]');
    await lab.scrollIntoViewIfNeeded();
    await page.waitForFunction(
      () => (document.querySelector('[data-lab-id="ch2.airy-mtf"]') as HTMLElement)?.dataset.state === 'fallback',
      { timeout: 10000 },
    );

    // Poster image must be visible and loaded
    const posterCheck = await lab.locator('.ptp-lab-poster').evaluate((img: HTMLImageElement) => ({
      complete: img.complete,
      naturalWidth: img.naturalWidth,
      src: img.getAttribute('src'),
    }));
    expect(posterCheck.complete).toBe(true);
    expect(posterCheck.naturalWidth).toBeGreaterThan(0);
    expect(posterCheck.src).toContain('ch2.airy-mtf-dark.avif');

    // Fallback notice visible
    const fallbackMsg = await lab.locator('[data-lab-fallback-msg]').textContent();
    expect(fallbackMsg?.trim().length).toBeGreaterThan(10);

    // Clicking f/22 preset MUST still update CPU readouts live
    const before = await lab.locator('[data-readout-id]').first().textContent();
    await lab.locator('[data-preset-id="diffraction-f22"]').click();
    await page.waitForTimeout(80);
    const after = await lab.locator('[data-readout-id]').first().textContent();
    expect(after).not.toBe(before);
    expect(after).toMatch(/14\.76|14\.7|µm/);

    expect(errors).toEqual([]);
    await context.close();
  }, 30000);
});
