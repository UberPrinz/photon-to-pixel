import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import subsetFont from 'subset-font';

const ROOT = process.cwd();
const FONT_CACHE_PATH = path.join(ROOT, '.cache/fonts/NotoSerifCJKsc-SemiBold.otf');
const FONT_SOURCE_URL = 'https://github.com/notofonts/noto-cjk/raw/main/Serif/OTF/SimplifiedChinese/NotoSerifCJKsc-SemiBold.otf';
const OUT_DIR = path.join(ROOT, 'site/public/fonts');

async function ensureSourceFont() {
  if (existsSync(FONT_CACHE_PATH)) {
    return readFileSync(FONT_CACHE_PATH);
  }
  mkdirSync(path.dirname(FONT_CACHE_PATH), { recursive: true });
  console.log(`[build-fonts] Fetching NotoSerifCJKsc-SemiBold.otf into .cache/fonts/...`);
  const res = await fetch(FONT_SOURCE_URL);
  if (!res.ok) {
    throw new Error(`Failed to fetch NotoSerifCJKsc-SemiBold.otf: HTTP ${res.status}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  writeFileSync(FONT_CACHE_PATH, buf);
  return buf;
}

function extractZhStrings(filePath, matchers) {
  if (!existsSync(filePath)) return '';
  const src = readFileSync(filePath, 'utf8');
  const out = [];
  const rx = /['"]([^'"]+)['"]\s*:\s*['"]([^'"]+)['"]/g;
  for (const [, key, value] of src.matchAll(rx)) {
    if (matchers.some((m) => (m instanceof RegExp ? m.test(key) : key === m || key.startsWith(m)))) {
      out.push(value);
    }
  }
  return out.join('');
}

function extractMdxHeadings(filePath) {
  if (!existsSync(filePath)) return '';
  const src = readFileSync(filePath, 'utf8');
  const lines = src.split('\n');
  const out = [];
  for (const line of lines) {
    const heading = line.match(/^#{1,3}\s+(.+)$/);
    if (heading) out.push(heading[1]);
    const fm = line.match(/^(?:title|subtitle)\s*:\s*['"]?(.+?)['"]?$/);
    if (fm) out.push(fm[1]);
  }
  return out.join('');
}

function uniqueChars(text) {
  const baseLatin = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789·—–-/:,.()[]µλνf ';
  return Array.from(new Set(Array.from(`${baseLatin}${text}`))).sort().join('');
}

async function main() {
  mkdirSync(OUT_DIR, { recursive: true });
  const fontBuf = await ensureSourceFont();
  const zhDictPath = path.join(ROOT, 'site/src/i18n/zh.ts');

  const bundles = new Map();
  bundles.set(
    'cover',
    extractZhStrings(zhDictPath, [
      'site.title',
      'site.subtitle',
      'cover.atlasTitle',
      'cover.refShotTitle',
      /^ch\.\d+\.title$/,
    ]),
  );
  bundles.set(
    'specimen',
    extractZhStrings(zhDictPath, [
      'site.title',
      'specimen.title',
      'specimen.s1Title',
      'specimen.s2Title',
      'specimen.s3Title',
      'specimen.deepTitle',
      'lab.specimen.title',
    ]),
  );
  bundles.set(
    'references',
    extractZhStrings(zhDictPath, ['site.title', 'refs.title', 'notFound.title']),
  );

  const zhChaptersDir = path.join(ROOT, 'site/src/content/chapters/zh');
  if (existsSync(zhChaptersDir)) {
    for (const file of readdirSync(zhChaptersDir).sort()) {
      if (!file.endsWith('.mdx')) continue;
      const key = file.replace(/\.mdx$/, '');
      const headings = extractMdxHeadings(path.join(zhChaptersDir, file));
      const siteTitle = extractZhStrings(zhDictPath, ['site.title']);
      bundles.set(key, `${siteTitle}${headings}`);
    }
  }

  const manifest = {};
  for (const [name, rawText] of bundles.entries()) {
    const chars = uniqueChars(rawText);
    const woff2 = await subsetFont(fontBuf, chars, { targetFormat: 'woff2' });
    const fileName = `noto-serif-sc-${name}.woff2`;
    writeFileSync(path.join(OUT_DIR, fileName), woff2);
    manifest[name] = {
      file: fileName,
      uniqueChars: chars.length,
      bytes: woff2.byteLength,
    };
  }

  writeFileSync(path.join(OUT_DIR, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`[build-fonts] Built ${Object.keys(manifest).length} Noto Serif SC heading subsets:`);
  for (const [name, info] of Object.entries(manifest)) {
    console.log(`  - ${name}: ${info.file} (${info.uniqueChars} glyphs, ${(info.bytes / 1024).toFixed(1)} KB)`);
  }
}

await main();
