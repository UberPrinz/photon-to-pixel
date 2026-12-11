import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';

const ROOT = process.cwd();
const CONTENT_DIR = path.join(ROOT, 'site/src/content');

function loadAllReferences() {
  const files = [
    path.join(CONTENT_DIR, 'references.yaml'),
    path.join(CONTENT_DIR, 'refs/m2.yaml'),
    path.join(CONTENT_DIR, 'refs/m3.yaml'),
    path.join(CONTENT_DIR, 'refs/m4.yaml'),
  ];
  const byId = new Map();
  for (const file of files) {
    if (!existsSync(file)) continue;
    const parsed = parse(readFileSync(file, 'utf8'));
    if (!Array.isArray(parsed)) continue;
    for (const entry of parsed) {
      if (entry && typeof entry.id === 'string') {
        byId.set(entry.id, entry);
      }
    }
  }
  return Array.from(byId.values());
}

const refs = loadAllReferences();
const refIds = new Set(refs.map((r) => r.id));

function* walk(dir) {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else if (/\.(?:mdx|astro)$/.test(entry.name)) yield full;
  }
}

const errors = [];
let citeCount = 0;
let formulaCount = 0;

for (const file of walk(path.join(ROOT, 'site/src'))) {
  const rel = path.relative(ROOT, file);
  const src = readFileSync(file, 'utf8');

  // Check every <Cite id="..."> resolves in references registry
  for (const [, id] of src.matchAll(/<Cite\b[^>]*\bid=["']([^"']+)["']/g)) {
    citeCount += 1;
    if (!refIds.has(id)) {
      errors.push(`${rel}: unresolved <Cite id="${id}" />`);
    }
  }

  // Check every <Formula ...> is strictly inside <Deep ...>...</Deep>
  if (!rel.endsWith('Formula.astro')) {
    const formulaMatches = Array.from(src.matchAll(/<Formula\b/g));
    if (formulaMatches.length > 0) {
      const deepRanges = [];
      for (const m of src.matchAll(/<Deep\b[\s\S]*?<\/Deep>/g)) {
        deepRanges.push([m.index, m.index + m[0].length]);
      }
      for (const fm of formulaMatches) {
        formulaCount += 1;
        const pos = fm.index;
        const insideDeep = deepRanges.some(([start, end]) => pos >= start && pos <= end);
        if (!insideDeep) {
          errors.push(`${rel}: <Formula> must only be placed inside <Deep> (AGENTS.md §5.5)`);
        }
      }
    }
  }
}

// Enforce >= 40 references once all 9 chapters exist (M4/M5); in M0-M3 allow seeded refs > 0
const zhChaptersDir = path.join(ROOT, 'site/src/content/chapters/zh');
const chapterFiles = existsSync(zhChaptersDir)
  ? readdirSync(zhChaptersDir).filter((f) => f.endsWith('.mdx'))
  : [];
if (chapterFiles.length >= 9 && refs.length < 40) {
  errors.push(`references registry has ${refs.length} entries; >= 40 required when all 9 chapters are present.`);
}

if (errors.length > 0) {
  for (const e of errors) console.error(`[check:cites] FAIL ${e}`);
  process.exit(1);
}

console.log(`[check:cites] PASS (${refs.length} references, ${citeCount} citations resolved, ${formulaCount} formulas inside <Deep>)`);
