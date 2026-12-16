import { spawnSync } from 'node:child_process';
import path from 'node:path';

const ROOT = process.cwd();
const scripts = [
  path.join(ROOT, 'tests/perf/load.mjs'),
  path.join(ROOT, 'tests/perf/fps.mjs'),
];

for (const script of scripts) {
  const run = spawnSync(process.execPath, [script, ...process.argv.slice(2)], {
    cwd: ROOT,
    stdio: 'inherit',
  });
  if (run.status !== 0) {
    process.exit(run.status ?? 1);
  }
}
