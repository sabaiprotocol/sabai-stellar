import { spawnSync } from 'node:child_process';
import path from 'node:path';

/** The database of the integration tests. They delete its rows, so its name must end in `_int`. */
export function intDatabaseUrl(): string {
  const url = process.env.INT_DATABASE_URL;
  if (!url) throw new Error('INT_DATABASE_URL is not set');
  const name = new URL(url).pathname.slice(1);
  if (!name.endsWith('_int')) throw new Error(`refusing "${name}": the name must end in _int`);
  return url;
}

/** Applies the migrations, and checks that the database is what the contract says. */
export default function setup(): void {
  const cwd = path.resolve(import.meta.dirname, '..');
  const env = { ...process.env, DATABASE_URL: intDatabaseUrl() };
  for (const args of [
    ['db', 'migrate', '--no-advance-ref'],
    ['db', 'verify', '--strict'],
  ]) {
    const { status, stdout, stderr } = spawnSync('node', ['prisma.mjs', ...args], {
      cwd,
      env,
      encoding: 'utf8',
    });
    if (status !== 0) throw new Error(`prisma ${args.join(' ')} failed:\n${stdout}\n${stderr}`);
  }
}
