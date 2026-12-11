import { existsSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = process.cwd();
const FIGURES_DIR = path.join(ROOT, 'site/src/figures');
const HERO_FIGURES = new Set(['fig31-iris', 'fig32-pdaf', 'fig33-ibis', 'fig42-shutter', 'fig51-cmos']);
const SVG_PAINT = /\b(?:fill|stroke|color|stop-color|flood-color|lighting-color)\s*(?:=\s*["']([^"']*)["']|:\s*([^;{}<>"']+))/gi;
const ALLOWED_PAINT = /^(?:none|inherit|context-fill|context-stroke|currentColor|url\(#[\w.-]+\)|var\(--anatomy-[\w-]+\))$/i;

const buildOnly = process.argv.includes('--build');

if (!existsSync(FIGURES_DIR)) {
  console.log('[figures:check] No figures directory found.');
  process.exit(0);
}

const figureDirs = readdirSync(FIGURES_DIR, { withFileTypes: true })
  .filter((e) => e.isDirectory() && existsSync(path.join(FIGURES_DIR, e.name, 'build.mjs')))
  .map((e) => e.name)
  .sort();

if (figureDirs.length === 0) {
  console.error('[figures:check] No figure build.mjs scripts found under site/src/figures/.');
  process.exit(1);
}

let failed = false;
for (const name of figureDirs) {
  const buildPath = path.join(FIGURES_DIR, name, 'build.mjs');
  const mod = await import(pathToFileURL(buildPath).href);
  const res = await mod.build();
  const minParts = HERO_FIGURES.has(name) ? 80 : 40;

  if (typeof res?.parts !== 'number' || res.parts < minParts) {
    console.error(`[figures:check] FAIL ${name}: parts=${res?.parts} < required ${minParts}`);
    failed = true;
  }

  for (const [, attr, decl] of String(res?.svg ?? '').matchAll(SVG_PAINT)) {
    const paint = (attr ?? decl).trim();
    if (!ALLOWED_PAINT.test(paint)) {
      console.error(`[figures:check] FAIL ${name}: hardcoded SVG paint "${paint}"`);
      failed = true;
    }
  }

  if (!buildOnly) {
    const run = spawnSync(process.execPath, [buildPath, '--audit'], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    const output = `${run.stdout ?? ''}${run.stderr ?? ''}`;
    const lastLine = output.trim().split('\n').pop()?.trim() ?? '';
    if (run.status !== 0 || lastLine !== 'audit passed') {
      console.error(`[figures:check] FAIL ${name} --audit:\n${output}`);
      failed = true;
    } else {
      console.log(`[figures:check] PASS ${name}: ${res.parts} parts, audit passed, 0 hardcoded paints`);
    }
  } else {
    console.log(`[figures:check] BUILT ${name}: ${res.parts} parts, 0 hardcoded paints`);
  }
}

if (failed) process.exit(1);
