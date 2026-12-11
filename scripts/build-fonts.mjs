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

function loadAllZhStrings() {
  const dir = path.join(ROOT, 'site/src/i18n');
  const files = [path.join(dir, 'zh.ts')];
  const batches = path.join(dir, 'batches');
  if (existsSync(batches)) {
    for (const f of readdirSync(batches).sort()) {
      if (f.endsWith('.zh.ts')) files.push(path.join(batches, f));
    }
  }
  const map = new Map();
  const rx = /['"]([^'"]+)['"]\s*:\s*['"]([^'"]+)['"]/g;
  for (const file of files) {
    if (!existsSync(file)) continue;
    for (const [, k, v] of readFileSync(file, 'utf8').matchAll(rx)) {
      map.set(k, v);
    }
  }
  return map;
}

function pickZh(dict, matchers) {
  const out = [];
  for (const [key, value] of dict.entries()) {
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
    const hTag = line.match(/<h[1-3][^>]*>([^<]+)<\/h[1-3]>/);
    if (hTag) out.push(hTag[1]);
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
  const zhDict = loadAllZhStrings();

  const bundles = new Map();
  bundles.set(
    'cover',
    pickZh(zhDict, [
      'site.title',
      'site.subtitle',
      'cover.atlasTitle',
      'cover.refShotTitle',
      /^ch\.\d+\.title$/,
    ]),
  );
  bundles.set(
    'specimen',
    pickZh(zhDict, [
      'site.title',
      'specimen.title',
      'specimen.s1Title',
      'specimen.s2Title',
      'specimen.s3Title',
      'specimen.deepTitle',
      'lab.specimen.title',
      'lab.ch2.airy.title',
    ]),
  );
  bundles.set(
    'references',
    pickZh(zhDict, ['site.title', 'refs.title', 'notFound.title']),
  );

  const zhChaptersDir = path.join(ROOT, 'site/src/content/chapters/zh');
  if (existsSync(zhChaptersDir)) {
    const siteTitle = pickZh(zhDict, ['site.title', 'nav.atlas', 'nav.references']);
    for (const file of readdirSync(zhChaptersDir).sort()) {
      if (!file.endsWith('.mdx')) continue;
      const key = file.replace(/\.mdx$/, '');
      const chMatch = key.match(/^ch0?(\d+)/);
      const chNum = chMatch ? Number(chMatch[1]) : 0;
      const neighborTitles = chNum > 0
        ? pickZh(zhDict, [
            `ch.${chNum - 1}.title`,
            `ch.${chNum}.title`,
            `ch.${chNum + 1}.title`,
          ])
        : '';
      const labTitles = chNum > 0
        ? pickZh(zhDict, [new RegExp(`^lab\\.ch${chNum}\\.[^.]+\\.title$`)])
        : '';
      const headings = extractMdxHeadings(path.join(zhChaptersDir, file));
      bundles.set(key, `${siteTitle}${neighborTitles}${labTitles}${headings}`);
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
