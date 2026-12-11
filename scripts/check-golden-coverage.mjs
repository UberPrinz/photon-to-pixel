import { globSync, readFileSync } from 'node:fs';
import { parse } from 'yaml';

const reportOnly = process.argv.includes('--report-only');
if (process.argv.slice(2).some(arg => arg !== '--report-only')) {
  throw new Error('Usage: node scripts/check-golden-coverage.mjs [--report-only]');
}

const required = new Map();
for (let doc = 1; doc <= 4; doc += 1) {
  const files = globSync(`docs/research/0${doc}_*.md`);
  if (files.length !== 1) throw new Error(`Expected one research document for 0${doc}`);
  const [file] = files;
  let section;
  let fence = null;
  let count = 0;
  for (const [i, line] of readFileSync(file, 'utf8').split(/\r?\n/).entries()) {
    const delimiter = line.match(/^\s*```([\w-]*)\s*$/);
    if (delimiter) {
      fence = fence === null ? delimiter[1] : null;
      continue;
    }
    let id;
    if (doc === 1 && fence === null) {
      // The optics dossier labels suites by heading or by the enclosing subsection.
      const heading = line.match(/^#{1,6}\s+(\d+(?:\.\d+)+)\s+/);
      if (heading) section = heading[1];
      if ((heading && /\bGolden Test Cases\b/.test(line))
          || /^\s*-\s+\*\*Golden Test Case\b/.test(line)) {
        id = section;
      }
    } else if (doc === 2 && fence === 'yaml') {
      id = line.match(/^\s*-\s+id:\s+(CH[3-5]_[A-Z0-9_]+)\s*$/)?.[1];
    } else if (doc === 3 && fence === null) {
      id = line.match(/^#{1,6}\s+(GTC-\d+)\b/)?.[1];
    } else if (doc === 4 && fence === null) {
      id = line.match(/^#{1,6}\s+Golden Test Cases\s+([89]\.\d+)\b/)?.[1];
    }

    if (!id) continue;
    if (required.has(id)) throw new Error(`Duplicate research ID ${id} at ${file}:${i + 1}`);
    required.set(id, `${file}:${i + 1}`);
    count += 1;
  }
  if (count === 0) throw new Error(`No Golden IDs found in ${file}`);
}

const implemented = new Map();
for (let chapter = 1; chapter <= 9; chapter += 1) {
  const file = `packages/physics/golden/ch0${chapter}.yaml`;
  const fixtures = parse(readFileSync(file, 'utf8'));
  if (!Array.isArray(fixtures)) throw new Error(`${file} must contain a list of Golden fixtures`);
  for (const fixture of fixtures) {
    const id = fixture?.id;
    if (typeof id !== 'string' || !id.trim()) throw new Error(`${file}: expected a non-empty string ID`);
    if (implemented.has(id)) throw new Error(`Duplicate Golden ID ${id} in ${implemented.get(id)} and ${file}`);
    implemented.set(id, file);
  }
}

console.log(`Extracted ${required.size} research Golden IDs:`);
for (const [id, source] of required) {
  console.log(`  ${id}  ${source}  [${implemented.has(id) ? 'covered' : 'missing'}]`);
}

const covered = [...required.keys()].filter(id => implemented.has(id)).length;
console.log(`Research Golden coverage: ${covered}/${required.size}${reportOnly ? ' (report only)' : ''}`);
if (covered !== required.size && !reportOnly) process.exitCode = 1;
