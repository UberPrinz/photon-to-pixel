import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const MAX_BYTES_PER_PAGE = 120 * 1024; // 120 KB hard budget (AGENTS.md §5.4)
const FONTS_DIR = path.join(process.cwd(), 'site/public/fonts');
const MANIFEST_PATH = path.join(FONTS_DIR, 'manifest.json');

if (!existsSync(MANIFEST_PATH)) {
  console.error('[check-fonts] Missing site/public/fonts/manifest.json. Run scripts/build-fonts.mjs first.');
  process.exit(1);
}

const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'));
const entries = Object.entries(manifest);
if (entries.length === 0) {
  console.error('[check-fonts] Font manifest is empty.');
  process.exit(1);
}

let failed = false;
for (const [name, info] of entries) {
  const fullPath = path.join(FONTS_DIR, info.file);
  if (!existsSync(fullPath)) {
    console.error(`[check-fonts] Missing font file: ${info.file}`);
    failed = true;
    continue;
  }
  const actualBytes = statSync(fullPath).size;
  const kb = (actualBytes / 1024).toFixed(1);
  if (actualBytes > MAX_BYTES_PER_PAGE) {
    console.error(`[check-fonts] FAIL ${name} (${info.file}): ${kb} KB > 120.0 KB budget`);
    failed = true;
  } else {
    console.log(`[check-fonts] PASS ${name} (${info.file}): ${kb} KB <= 120.0 KB (${info.uniqueChars} glyphs)`);
  }
}

if (failed) process.exit(1);
console.log('[check-fonts] All heading font subsets passed.');
