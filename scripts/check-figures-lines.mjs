import { createServer } from 'node:http';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { chromium } from 'playwright';
import { LINE_ENDS } from '../vendor/anatomy-kit/scripts/line-ends.mjs';

const ROOT = process.cwd();
const FIGURES_DIR = path.join(ROOT, 'site/src/figures');
const DIST_DIR = path.join(ROOT, 'dist');
const LINES_SCRIPT = path.join(ROOT, 'vendor/anatomy-kit/scripts/lines.mjs');

const FIGURE_LAB_POSES = [
  { figure: 'fig21-bench', labId: 'ch2.pinhole-lens', route: '/ch02-lens-optics/' },
  { figure: 'fig31-iris', labId: 'ch3.iris-bokeh', route: '/ch03-aperture-af-is/' },
  { figure: 'fig32-pdaf', labId: 'ch3.pdaf-cdaf', route: '/ch03-aperture-af-is/' },
  { figure: 'fig33-ibis', labId: 'ch3.ibis-stage', route: '/ch03-aperture-af-is/' },
  { figure: 'fig42-shutter', labId: 'ch4.focal-plane-shutter', route: '/ch04-exposure-shutter/' },
  { figure: 'fig51-cmos', labId: 'ch5.pixel-stack-cds', route: '/ch05-cmos-sensor/' },
  { figure: 'fig94-subpixel', labId: 'ch9.display-microscope', route: '/ch09-codec-display/' },
];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.avif': 'image/avif',
  '.png': 'image/png',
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
      resolve({ server, port: server.address().port });
    });
  });
}

const figureDirs = existsSync(FIGURES_DIR)
  ? readdirSync(FIGURES_DIR, { withFileTypes: true })
      .filter((e) => e.isDirectory() && existsSync(path.join(FIGURES_DIR, e.name, 'build.mjs')))
      .map((e) => e.name)
      .sort()
  : [];

if (figureDirs.length === 0) {
  console.error('[figures:lines] No figure build.mjs scripts found.');
  process.exit(1);
}

let failed = false;
let posePassCount = 0;

// 1. Official Anatomy Kit `lines.mjs` check on all 7 figures x Dark/Light static previews
for (const name of figureDirs) {
  const buildPath = path.join(FIGURES_DIR, name, 'build.mjs');
  for (const theme of ['dark', 'light']) {
    const args = [buildPath, '--preview', ...(theme === 'light' ? ['--light'] : [])];
    const buildRun = spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8' });
    if (buildRun.status !== 0) {
      console.error(`[figures:lines] FAIL preview build ${name} (${theme}):\n${buildRun.stderr}`);
      failed = true;
      continue;
    }
    const htmlPath = path.join(ROOT, '.figures-preview', `${name}${theme === 'light' ? '-light' : ''}.html`);
    const linesRun = spawnSync(process.execPath, [LINES_SCRIPT, htmlPath], { cwd: ROOT, encoding: 'utf8' });
    const out = `${linesRun.stdout ?? ''}${linesRun.stderr ?? ''}`.trim();
    if (linesRun.status !== 0 || !out.includes('line ends: 0')) {
      console.error(`[figures:lines] FAIL ${name} (${theme}):\n${out}`);
      failed = true;
    } else {
      console.log(`[figures:lines] PASS ${name} (${theme}, preview): ${out.split('\n')[0]}`);
      posePassCount += 1;
    }
  }
}

// 2. Full actuated preset-pose check across all 7 figures x Dark/Light on live built pages
//    (pure headless Metal Chrome; applies every lab preset so live SVG transforms are checked for line ends: 0)
if (existsSync(DIST_DIR)) {
  const { server, port } = await startStaticServer(DIST_DIR);
  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--headless=new', '--use-gl=angle', '--use-angle=metal', '--ignore-gpu-blocklist'],
  });
  try {
    for (const theme of ['dark', 'light']) {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        reducedMotion: 'reduce',
      });
      await context.addInitScript((t) => {
        localStorage.setItem('ptp:theme', t);
      }, theme);
      const page = await context.newPage();

      let currentRoute = '';
      for (const item of FIGURE_LAB_POSES) {
        if (currentRoute !== item.route) {
          await page.goto(`http://127.0.0.1:${port}${item.route}`, { waitUntil: 'networkidle' });
          await page.waitForFunction(() => Boolean(window.__ptp));
          currentRoute = item.route;
        }
        const lab = page.locator(`[data-lab-id="${item.labId}"]`);
        await lab.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
        await page.waitForFunction(
          (id) => {
            const el = document.querySelector(`[data-lab-id="${id}"]`);
            return el && (el.dataset.state === 'active' || el.dataset.state === 'ready');
          },
          item.labId,
          { timeout: 10000 },
        );
        await page.waitForTimeout(120);

        const presetIds = await lab.locator('[data-preset-id]').evaluateAll((els) =>
          els.map((el) => el.getAttribute('data-preset-id')).filter(Boolean),
        );
        const poses = ['default', ...presetIds];

        for (const pose of poses) {
          if (pose === 'default') {
            await lab.locator('[data-lab-reset]').click();
          } else {
            await lab.locator(`[data-preset-id="${pose}"]`).click();
          }
          await page.waitForTimeout(100);

          const res = await page.evaluate(
            ({ labId, lineEndsSrc }) => {
              const fn = new Function(`return (${lineEndsSrc});`)();
              const root = document.querySelector(`[data-lab-id="${labId}"]`);
              const svgs = Array.from(root?.querySelectorAll('.ptp-iso-stage svg') ?? []);
              if (svgs.length === 0) return { error: 'no svg found', bad: 1 };
              let totalBad = 0;
              const details = [];
              for (const svg of svgs) {
                const r = fn(svg, { tolerance: 1 });
                if (r?.error) return { error: r.error, bad: 1 };
                const bad = r?.bad?.length ?? 0;
                totalBad += bad;
                if (bad > 0) details.push(...r.bad);
              }
              return { error: null, bad: totalBad, details };
            },
            { labId: item.labId, lineEndsSrc: LINE_ENDS },
          );

          if (res.error || res.bad > 0) {
            console.error(
              `[figures:lines] FAIL ${item.figure} (${theme}, pose=${pose}): line ends: ${res.bad} ${res.error ?? JSON.stringify(res.details?.slice(0, 3))}`,
            );
            failed = true;
          } else {
            console.log(`[figures:lines] PASS ${item.figure} (${theme}, pose=${pose}): line ends: 0`);
            posePassCount += 1;
          }
        }
      }
      await context.close();
    }
  } finally {
    await browser.close();
    server.close();
  }
} else {
  console.error('[figures:lines] dist/ missing; run npm run build before full pose line-ends verification.');
  failed = true;
}

if (failed) process.exit(1);
console.log(`[figures:lines] PASS — all ${posePassCount} preview & actuated preset poses passed with line ends: 0.`);
