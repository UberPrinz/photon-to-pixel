import { existsSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const ROOT = process.cwd();
const FIGURES_DIR = path.join(ROOT, 'site/src/figures');
const LINES_SCRIPT = path.join(ROOT, 'vendor/anatomy-kit/scripts/lines.mjs');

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
      console.log(`[figures:lines] PASS ${name} (${theme}): ${out.split('\n')[0]}`);
    }
  }
}

if (failed) process.exit(1);
