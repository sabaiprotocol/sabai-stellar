// The Prisma CLI without its telemetry: `node prisma.mjs <arguments>`.
import { spawnSync } from 'node:child_process';

const { status } = spawnSync('npx', ['--no-install', 'prisma', ...process.argv.slice(2)], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: { ...process.env, DO_NOT_TRACK: '1' },
});
process.exit(status ?? 1);
