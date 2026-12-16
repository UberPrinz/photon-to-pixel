import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const dir = path.join(process.cwd(), 'tests/e2e');
if (!existsSync(dir)) {
  console.log('[test:e2e] E2E suite directory tests/e2e/ will be populated in M2-M5.');
  process.exit(0);
}
const run = spawnSync('npx', ['vitest', 'run', 'tests/e2e', ...process.argv.slice(2)], {
  stdio: 'inherit',
  shell: true,
});
process.exit(run.status ?? 1);
