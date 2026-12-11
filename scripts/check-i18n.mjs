import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const I18N_DIR = path.join(ROOT, 'site/src/i18n');
const BATCHES_DIR = path.join(I18N_DIR, 'batches');

function parseDictKeysFromFiles(filePaths) {
  const keys = new Map();
  const rx = /['"]([^'"]+)['"]\s*:\s*['"]([^'"]*)['"]/g;
  for (const filePath of filePaths) {
    if (!existsSync(filePath)) continue;
    const src = readFileSync(filePath, 'utf8');
    for (const [, k, v] of src.matchAll(rx)) {
      keys.set(k, v);
    }
  }
  return keys;
}

const batchFiles = existsSync(BATCHES_DIR) ? readdirSync(BATCHES_DIR).sort() : [];
const zhFilesList = [
  path.join(I18N_DIR, 'zh.ts'),
  ...batchFiles.filter((f) => f.endsWith('.zh.ts')).map((f) => path.join(BATCHES_DIR, f)),
];
const enFilesList = [
  path.join(I18N_DIR, 'en.ts'),
  ...batchFiles.filter((f) => f.endsWith('.en.ts')).map((f) => path.join(BATCHES_DIR, f)),
];

const zh = parseDictKeysFromFiles(zhFilesList);
const en = parseDictKeysFromFiles(enFilesList);

const errors = [];
for (const key of zh.keys()) {
  if (!en.has(key)) errors.push(`Missing key in en dictionary: ${key}`);
}
for (const key of en.keys()) {
  if (!zh.has(key)) errors.push(`Extra key in en dictionary not in zh: ${key}`);
}

// Verify no accidental CJK strings inside en dictionaries (except language switch labels)
const allowedEnCjkKeys = new Set(['nav.langSwitch', 'nav.langSwitchAria']);
for (const [key, val] of en.entries()) {
  if (allowedEnCjkKeys.has(key)) continue;
  if (/[\u4e00-\u9fff]/.test(val)) {
    errors.push(`Untranslated CJK text in en key "${key}": ${val}`);
  }
}

// Verify zh/en MDX chapter skeleton parity when chapters exist
const zhDir = path.join(ROOT, 'site/src/content/chapters/zh');
const enDir = path.join(ROOT, 'site/src/content/chapters/en');
if (existsSync(zhDir) && existsSync(enDir)) {
  const zhFiles = readdirSync(zhDir).filter((f) => f.endsWith('.mdx')).sort();
  const enFiles = readdirSync(enDir).filter((f) => f.endsWith('.mdx')).sort();
  if (zhFiles.join(',') !== enFiles.join(',')) {
    errors.push(`Chapter MDX file list mismatch: zh=[${zhFiles.join(',')}] en=[${enFiles.join(',')}]`);
  } else {
    const extractComponents = (src) =>
      Array.from(src.matchAll(/<(Lab|Deep|Formula|Cite|Figure)\b[^>]*?\bid=["']([^"']+)["']/g)).map((m) => `${m[1]}:${m[2]}`);
    for (const file of zhFiles) {
      const zc = extractComponents(readFileSync(path.join(zhDir, file), 'utf8'));
      const ec = extractComponents(readFileSync(path.join(enDir, file), 'utf8'));
      if (zc.join('|') !== ec.join('|')) {
        errors.push(`MDX skeleton mismatch in ${file}: zh=[${zc.join(',')}] vs en=[${ec.join(',')}]`);
      }
      // Also guard against stray CJK inside English MDX chapters
      const enSrc = readFileSync(path.join(enDir, file), 'utf8');
      if (/[\u4e00-\u9fff]/.test(enSrc)) {
        errors.push(`Untranslated CJK characters found in English MDX chapter: ${file}`);
      }
    }
  }
}

if (errors.length > 0) {
  for (const e of errors) console.error(`[check:i18n] FAIL ${e}`);
  process.exit(1);
}

console.log(`[check:i18n] PASS (${zh.size} aligned keys across zh/en + MDX skeleton parity verified)`);
