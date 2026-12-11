import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ESLint } from 'eslint';

function* filesIn(dir) {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== 'node_modules') {
      yield* filesIn(path);
    } else if (entry.isFile()) {
      yield path;
    }
  }
}

const lint = new ESLint();
const results = await lint.lintFiles(['packages/physics']);
const report = await (await lint.loadFormatter()).format(results);
if (report) console.error(report);

const failures = [];
const stubAllowlist = new Set();
const sourceFile = /\.(?:[cm]?[jt]sx?|astro|mdx|glsl|ya?ml|css|svg)$/;
for (const dir of ['packages', 'site/src', 'scripts', 'tests']) {
  for (const file of filesIn(dir)) {
    if (file === 'scripts/lint-arch.mjs' || !sourceFile.test(file) || stubAllowlist.has(file)) continue;
    if (readFileSync(file, 'utf8').includes('__stub__')) failures.push(`${file}: prohibited __stub__ marker`);
  }
}

const svgPaint = /\b(?:fill|stroke|color|stop-color|flood-color|lighting-color)\s*(?:=\s*["']([^"']*)["']|:\s*([^;{}<>"']+))/gi;
for (const dir of ['site/src/figures', 'site/public/figures']) {
  for (const file of filesIn(dir)) {
    if (!file.endsWith('.svg')) continue;
    for (const [, attribute, declaration] of readFileSync(file, 'utf8').matchAll(svgPaint)) {
      const paint = (attribute ?? declaration).trim();
      if (!/^(?:none|inherit|context-fill|context-stroke|currentColor|url\(#[\w.-]+\)|var\(--anatomy-[\w-]+\))$/i.test(paint)) {
        failures.push(`${file}: SVG paint must use an Anatomy token: ${paint}`);
      }
    }
  }
}

for (const failure of failures) console.error(failure);
if (failures.length || results.some(result => result.errorCount || result.warningCount)) {
  process.exitCode = 1;
} else {
  console.log('Architecture checks passed.');
}
