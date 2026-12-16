import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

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

// Verify zh/en MDX chapter skeleton parity: components (with & without id) + heading hierarchy sequence
const zhDir = path.join(ROOT, 'site/src/content/chapters/zh');
const enDir = path.join(ROOT, 'site/src/content/chapters/en');
if (existsSync(zhDir) && existsSync(enDir)) {
  const zhFiles = readdirSync(zhDir).filter((f) => f.endsWith('.mdx')).sort();
  const enFiles = readdirSync(enDir).filter((f) => f.endsWith('.mdx')).sort();
  if (zhFiles.join(',') !== enFiles.join(',')) {
    errors.push(`Chapter MDX file list mismatch: zh=[${zhFiles.join(',')}] en=[${enFiles.join(',')}]`);
  } else {
    const stripFrontmatter = (src) => src.replace(/^---[\s\S]*?---\s*/, '');
    const extractStructural = (src) => {
      const body = stripFrontmatter(src);
      const out = [];
      const tagRx = /<(Lab|Deep|Formula|Cite|Figure|section)\b([^>]*?)>/g;
      for (const m of body.matchAll(tagRx)) {
        const tag = m[1];
        const attrs = m[2] ?? '';
        const idMatch = attrs.match(/\bid=["']([^"']+)["']/);
        out.push(idMatch ? `${tag}:${idMatch[1]}` : `${tag}:*`);
      }
      return out;
    };
    const extractTermsSorted = (src) => {
      const body = stripFrontmatter(src);
      return Array.from(body.matchAll(/<Term\b([^>]*?)>/g))
        .map((m) => {
          const idMatch = (m[1] ?? '').match(/\bid=["']([^"']+)["']/);
          return idMatch ? `Term:${idMatch[1]}` : 'Term:*';
        })
        .sort();
    };
    const extractHeadingLevels = (src) => {
      const body = stripFrontmatter(src);
      const levels = [];
      let inCode = false;
      for (const line of body.split(/\r?\n/)) {
        if (/^```/.test(line.trim())) {
          inCode = !inCode;
          continue;
        }
        if (inCode) continue;
        const hm = line.match(/^(#{1,6})\s+\S/);
        if (hm) levels.push(`h${hm[1].length}`);
      }
      return levels;
    };

    for (const file of zhFiles) {
      const zhSrc = readFileSync(path.join(zhDir, file), 'utf8');
      const enSrc = readFileSync(path.join(enDir, file), 'utf8');
      const zc = extractStructural(zhSrc);
      const ec = extractStructural(enSrc);
      if (zc.join('|') !== ec.join('|')) {
        errors.push(`MDX structural skeleton mismatch in ${file}: zh(${zc.length})=[${zc.join(',')}] vs en(${ec.length})=[${ec.join(',')}]`);
      }
      const zt = extractTermsSorted(zhSrc);
      const et = extractTermsSorted(enSrc);
      if (zt.join('|') !== et.join('|')) {
        errors.push(`MDX Term set mismatch in ${file}: zh=[${zt.join(',')}] vs en=[${et.join(',')}]`);
      }
      const zhHeadings = extractHeadingLevels(zhSrc);
      const enHeadings = extractHeadingLevels(enSrc);
      if (zhHeadings.join('|') !== enHeadings.join('|')) {
        errors.push(`MDX heading hierarchy mismatch in ${file}: zh=[${zhHeadings.join(',')}] vs en=[${enHeadings.join(',')}]`);
      }
      // Also guard against stray CJK inside English MDX chapters
      if (/[\u4e00-\u9fff]/.test(enSrc)) {
        errors.push(`Untranslated CJK characters found in English MDX chapter: ${file}`);
      }
    }
  }
}

// Verify generated readout outputs across all 30 lab manifests (default + presets) contain zero untranslated English labels in zh
const LABS_DIR = path.join(ROOT, 'site/src/labs');
const labDirs = readdirSync(LABS_DIR)
  .filter((d) => d !== 'shared' && existsSync(path.join(LABS_DIR, d, 'manifest.ts')))
  .sort();
const allManifests = [];
for (const dir of labDirs) {
  const mod = await import(pathToFileURL(path.join(LABS_DIR, dir, 'manifest.ts')).href);
  if (mod.manifest) allManifests.push(mod.manifest);
}
let checkedReadoutCount = 0;
// Scientific unit / technical terms that are legitimately Latin in zh readouts (e.g. "lp/mm", "cd/m²", "stops", "bits")
const ALLOWED_LATIN_READOUT_UNITS = new Set([
  'nm', 'um', 'mm', 'cm', 'm', 'km', 'deg', 'rad', 'sr', 'k', 'ev', 'pct', 'stops', 'stop',
  's', 'ms', 'us', 'ns', 'hz', 'khz', 'mhz', 'fps', 'dn', 'db', 'lp', 'cd', 'lx', 'x', 'px',
  'bit', 'bits', 'kb', 'mb', 'iso', 'f', 'r', 'g', 'b', 'y', 'cb', 'cr', 'rgb', 'srgb', 'xyz',
  'p3', 'cie', 'd65', 'cct', 'psnr', 'rmse', 'snr', 'dr', 'mtf', 'otf', 'psf', 'rms', 'opd',
  'fwc', 'qe', 'rn', 'rggb', 'cmos', 'lcd', 'oled', 'hdr', 'sdr', 'agx', 'aces', 'lut', 'ccm',
  'awb', 'blc', 'dpc', 'lsc', 'gic', 'gat', 'efcs', 'pdaf', 'cdaf', 'ibis', 'ois', 'usm', 'dct',
  'jpeg', 'hss', 'xsync', 'e', 'e-', 'na', 'inf', 'std', 'tiles', 'tile', 'zones', 'lines', 'nits',
]);

for (const manifest of allManifests) {
  const defaults = {};
  for (const [k, spec] of Object.entries(manifest.params)) {
    defaults[k] = spec.default;
  }
  const paramSets = [
    { label: 'default', params: defaults },
    ...manifest.presets
      .filter(Boolean)
      .map((preset) => ({ label: `preset:${preset.id}`, params: { ...defaults, ...preset.values } })),
  ];
  for (const { label, params } of paramSets) {
    const derived = manifest.derive(params);
    for (const r of manifest.readouts) {
      const raw = r.format(derived[r.id]);
      checkedReadoutCount += 1;
      let zhOut = raw;
      let enOut = raw;
      if (raw.startsWith('@i18n:')) {
        const payload = raw.slice(6);
        const sep = payload.indexOf('|');
        const key = sep >= 0 ? payload.slice(0, sep) : payload;
        const arg = sep >= 0 ? payload.slice(sep + 1) : '';
        if (!zh.has(key)) errors.push(`Missing zh i18n key "${key}" used in ${manifest.id}.${r.id} (${label})`);
        if (!en.has(key)) errors.push(`Missing en i18n key "${key}" used in ${manifest.id}.${r.id} (${label})`);
        zhOut = sep >= 0 ? (zh.get(key) ?? raw).replace('{v}', arg) : (zh.get(key) ?? raw);
        enOut = sep >= 0 ? (en.get(key) ?? raw).replace('{v}', arg) : (en.get(key) ?? raw);
      }
      if (/[\u4e00-\u9fff]/.test(enOut)) {
        errors.push(`Untranslated CJK in en readout ${manifest.id}.${r.id} (${label}): "${enOut}"`);
      }
      // Flag any non-unit Latin words (3+ consecutive letters) in zh readouts unless in scientific allowlist
      const latinWords = zhOut.match(/[A-Za-z]{3,}/g) ?? [];
      for (const word of latinWords) {
        if (!ALLOWED_LATIN_READOUT_UNITS.has(word.toLowerCase())) {
          errors.push(`Untranslated English word "${word}" in zh readout ${manifest.id}.${r.id} (${label}): "${zhOut}"`);
        }
      }
    }
  }
}

if (errors.length > 0) {
  for (const e of errors) console.error(`[check:i18n] FAIL ${e}`);
  process.exit(1);
}

console.log(
  `[check:i18n] PASS (${zh.size} aligned keys across zh/en + MDX components/headings + ${checkedReadoutCount} generated lab readouts verified)`,
);
