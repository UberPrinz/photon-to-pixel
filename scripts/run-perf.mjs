import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const dir = path.join(process.cwd(), 'tests/perf');
if (!existsSync(dir)) {
  console.log('[bench:perf] Full 30-lab / 22-page perf suite runs in M5 final closeout.');
  process.exit(0);
}
const run = spawnSync('npx', ['playwright', 'test', 'tests/perf', ...process.argv.slice(2)], {
  stdio: 'inherit',
  shell: true,
});
process.exit(run.status ?? 1);
