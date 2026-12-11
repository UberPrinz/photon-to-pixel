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

describe('M4 E2E: Ch.7-Ch.9 bilingual treatise, 12 physics labs, fig94-subpixel & closing photon loop', () => {
  let server: Server;
  let baseUrl = '';
  let browser: Browser;

  beforeAll(async () => {
    if (!existsSync(path.join(DIST_DIR, 'ch07-color-reconstruction/index.html'))) {
      throw new Error('dist/ch07-color-reconstruction missing — run npm run build first');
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

  it('asserts real Metal WebGL2 GPU (not SwiftShader)', async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await page.goto(`${baseUrl}/ch07-color-reconstruction/`, { waitUntil: 'networkidle' });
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

  it('navigates Ch.7-Ch.9 in zh & en, enforces zero default KaTeX, expands <Deep>, and resolves <Cite>', async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const { errors } = attachErrorCollectors(page);

    const routes = [
      '/ch07-color-reconstruction/',
      '/ch08-computational-hdr/',
      '/ch09-codec-display/',
      '/en/ch07-color-reconstruction/',
      '/en/ch08-computational-hdr/',
      '/en/ch09-codec-display/',
    ];

    for (const route of routes) {
      const resp = await page.goto(`${baseUrl}${route}`, { waitUntil: 'networkidle' });
      expect(resp?.status()).toBe(200);

      // Zero visible KaTeX formulas while <Deep> drawers are collapsed
      const visibleKatex = await page.evaluate(() => {
        return Array.from(document.querySelectorAll('.katex')).filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        }).length;
      });
      expect(visibleKatex).toBe(0);

      // Expand first <Deep> and verify formula renders
      const firstDeep = page.locator('details.ptp-deep > summary').first();
      await firstDeep.scrollIntoViewIfNeeded();
      await firstDeep.click();
      const revealed = await page.evaluate(() => {
        return Array.from(document.querySelectorAll('details.ptp-deep[open] .katex')).filter(
          (el) => el.getBoundingClientRect().width > 0,
        ).length;
      });
      expect(revealed).toBeGreaterThan(0);
    }

    // Verify Ch.9 -> References link resolves cleanly
    await page.goto(`${baseUrl}/ch09-codec-display/`, { waitUntil: 'networkidle' });
    await page.locator('details.ptp-deep > summary').first().click();
    const cite = page.locator('details.ptp-deep[open] sup.ptp-cite a').first();
    const href = await cite.getAttribute('href');
    expect(href).toMatch(/\/references\/#ref-/);
    await cite.click();
    await page.waitForLoadState('networkidle');
    const hashId = (href || '').split('#')[1];
    expect(await page.locator(`#${hashId}`).count()).toBe(1);

    expect(errors).toEqual([]);
    await context.close();
  }, 45000);

  it('exercises all 12 M4 labs (presets, reset, live readouts, fig94-subpixel, Strategy B 1-context cap, zero NaN/errors)', async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const { errors } = attachErrorCollectors(page);

    const chapters: Array<{ route: string; labs: string[] }> = [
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

    for (const ch of chapters) {
      await page.goto(`${baseUrl}${ch.route}`, { waitUntil: 'networkidle' });
      await page.waitForFunction(() => Boolean(window.__ptp));

      for (const labId of ch.labs) {
        const lab = page.locator(`[data-lab-id="${labId}"]`);
        expect(await lab.count()).toBe(1);
        await lab.scrollIntoViewIfNeeded();
        await page.waitForFunction(
          (id) => (document.querySelector(`[data-lab-id="${id}"]`) as HTMLElement | null)?.dataset.state === 'active',
          labId,
          { timeout: 12000 },
        );
        await page.waitForTimeout(220);

        const readValues = () => lab.locator('[data-readout-id]').allTextContents();
        const initial = await readValues();
        expect(initial.length).toBe(4);
        for (const v of initial) {
          expect(v).not.toMatch(/NaN|Infinity|undefined/);
        }

        const presets = lab.locator('[data-preset-id]');
        const count = await presets.count();
        expect(count).toBe(3);
        let changed = false;
        for (let i = 0; i < count; i += 1) {
          await presets.nth(i).click();
          await page.waitForTimeout(100);
          const after = await readValues();
          for (const v of after) {
            expect(v).not.toMatch(/NaN|Infinity|undefined/);
          }
          if (after.join('|') !== initial.join('|')) changed = true;
        }
        expect(changed, `${labId} presets should update readouts`).toBe(true);

        // Reset restores initial readouts
        await lab.locator('[data-lab-reset]').click();
        await page.waitForTimeout(100);
        expect(await readValues()).toEqual(initial);
      }

      const stats = await page.evaluate(() => window.__ptp?.stats());
      expect(stats?.strategy).toBe('shared-2d');
      expect(stats?.contexts).toBeLessThanOrEqual(1);
    }

    // Verify fig94-subpixel SVG is mounted inside ch9.display-microscope
    expect(await page.locator('[data-iso-figure="fig94-subpixel"] svg').count()).toBe(1);
    expect(await page.locator('[data-iso-figure="fig94-subpixel"] [data-part]').count()).toBeGreaterThanOrEqual(40);

    expect(errors).toEqual([]);
    await context.close();
  }, 90000);

  it('verifies Ch.1 <-> Ch.9 REFERENCE_SHOT photon loop consistency', async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const { errors } = attachErrorCollectors(page);

    await page.goto(`${baseUrl}/ch01-light-vision/`, { waitUntil: 'networkidle' });
    const ch1Focal = await page.locator('[data-val-ref="shot.focalLength_mm"]').first().textContent();
    const ch1Wb = await page.locator('[data-val-ref="shot.wbK"]').first().textContent();

    await page.goto(`${baseUrl}/ch09-codec-display/`, { waitUntil: 'networkidle' });
    const ch9Focal = await page.locator('[data-val-ref="shot.focalLength_mm"]').first().textContent();
    const ch9Wb = await page.locator('[data-val-ref="shot.wbK"]').first().textContent();
    expect(ch9Focal).toBe(ch1Focal);
    expect(ch9Wb).toBe(ch1Wb);

    // ReferenceShotCard echoed in full at the closing section of Ch.9
    const refCard = page.locator('[data-reference-shot]');
    expect(await refCard.count()).toBe(1);
    expect(await refCard.locator('[data-ref-field]').count()).toBe(9);
    expect(await refCard.locator('[data-ref-field="lens"]').textContent()).toContain('50 mm');
    expect(await refCard.locator('[data-ref-field="color"]').textContent()).toContain('sRGB');

    expect(errors).toEqual([]);
    await context.close();
  }, 30000);

  it('enforces dual themes, zh/en zero overflow & zero [data-fit] clipping at 1440px and 390px', async () => {
    const routes = [
      '/ch07-color-reconstruction/',
      '/en/ch07-color-reconstruction/',
      '/ch08-computational-hdr/',
      '/en/ch08-computational-hdr/',
      '/ch09-codec-display/',
      '/en/ch09-codec-display/',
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
        const check = await page.evaluate(() => {
          const overflow = document.documentElement.scrollWidth - window.innerWidth;
          const clipped: string[] = [];
          for (const el of Array.from(document.querySelectorAll<HTMLElement>('[data-fit]'))) {
            if (el.scrollWidth > el.clientWidth + 2) {
              clipped.push(`${el.tagName}:${el.textContent?.trim().slice(0, 28)} (${el.scrollWidth}>${el.clientWidth})`);
            }
          }
          return { overflow, clipped };
        });
        expect(check.overflow, `${route} @ ${vp.width}px horizontal overflow`).toBeLessThanOrEqual(1);
        expect(check.clipped, `${route} @ ${vp.width}px [data-fit] clipped`).toEqual([]);
      }

      // Toggle Light theme on Ch.9 and verify persistence & zero errors
      await page.locator('[data-theme-toggle]').click();
      await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');
      expect(errors).toEqual([]);
      await context.close();
    }
  }, 60000);

  it('degrades gracefully without WebGL2 on L7.4: shows AVIF poster and keeps live CPU probe readouts', async () => {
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
    await page.goto(`${baseUrl}/ch07-color-reconstruction/`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean(window.__ptp));

    const lab = page.locator('[data-lab-id="ch7.lut-isp-pipeline"]');
    await lab.scrollIntoViewIfNeeded();
    await page.waitForFunction(
      () => (document.querySelector('[data-lab-id="ch7.lut-isp-pipeline"]') as HTMLElement)?.dataset.state === 'fallback',
      { timeout: 10000 },
    );

    const poster = await lab.locator('.ptp-lab-poster').evaluate((img: HTMLImageElement) => ({
      complete: img.complete,
      naturalWidth: img.naturalWidth,
      src: img.getAttribute('src'),
    }));
    expect(poster.complete).toBe(true);
    expect(poster.naturalWidth).toBeGreaterThan(0);
    expect(poster.src).toContain('ch7.lut-isp-pipeline-dark.avif');

    // Preset click still updates CPU readouts live in fallback mode
    const before = await lab.locator('[data-readout-id]').allTextContents();
    await lab.locator('[data-preset-id="trilinear-drift"]').click();
    await page.waitForTimeout(80);
    const after = await lab.locator('[data-readout-id]').allTextContents();
    expect(after).not.toEqual(before);

    expect(errors).toEqual([]);
    await context.close();
  }, 30000);
});
