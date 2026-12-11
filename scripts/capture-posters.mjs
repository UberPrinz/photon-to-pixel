import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const DIST_DIR = path.join(ROOT, 'dist');
const POSTERS_DIR = path.join(ROOT, 'site/public/posters');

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
  console.error('[posters:capture] dist/ missing. Run npm run build first.');
  process.exit(1);
}

mkdirSync(POSTERS_DIR, { recursive: true });
const { server, port } = await startStaticServer(DIST_DIR);

// Pure headless Metal Chrome (AGENTS.md §6.1: never headless: false!)
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--headless=new', '--use-gl=angle', '--use-angle=metal', '--ignore-gpu-blocklist'],
});

try {
  const targets = [
    { labId: 'ch2.airy-mtf', route: '/specimen/' },
  ];

  for (const theme of ['dark', 'light']) {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
    });
    await context.addInitScript((t) => {
      localStorage.setItem('ptp:theme', t);
    }, theme);
    const page = await context.newPage();

    for (const target of targets) {
      await page.goto(`http://127.0.0.1:${port}${target.route}`, { waitUntil: 'networkidle' });
      await page.waitForFunction(() => Boolean(window.__ptp));
      const canvas = page.locator(`[data-lab-id="${target.labId}"] [data-lab-canvas]`);
      await canvas.scrollIntoViewIfNeeded();
      await page.waitForTimeout(350);

      // Capture PNG then transcode to genuine compact AVIF via ffmpeg
      const tmpPng = path.join(POSTERS_DIR, `.${target.labId}-${theme}.tmp.png`);
      const outPath = path.join(POSTERS_DIR, `${target.labId}-${theme}.avif`);
      const pngBuf = await canvas.screenshot({ type: 'png' });
      writeFileSync(tmpPng, pngBuf);
      try {
        execFileSync(
          'ffmpeg',
          [
            '-y', '-i', tmpPng,
            '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
            '-frames:v', '1',
            '-c:v', 'libsvtav1',
            '-pix_fmt', 'yuv420p',
            '-crf', '30',
            '-f', 'avif',
            outPath,
          ],
          { stdio: 'pipe' },
        );
      } catch {
        // Fallback if ffmpeg/libsvtav1 is unavailable
        writeFileSync(outPath, pngBuf);
      } finally {
        rmSync(tmpPng, { force: true });
      }
      const bytes = statSync(outPath).size;
      console.log(`[posters:capture] Wrote ${path.relative(ROOT, outPath)} (${(bytes / 1024).toFixed(1)} KB)`);
    }
    await context.close();
  }
} finally {
  await browser.close();
  server.close();
}
