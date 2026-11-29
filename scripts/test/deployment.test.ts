/**
 * The deployment record and its checkpoint. Every file here is in a temporary
 * directory; `deployments/` in the repository is never touched.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterEach, beforeEach, describe, it, type TestContext } from 'node:test';
import {
  atomicTempPath,
  bindingsPackage,
  CONTRACT_BUILDS,
  CONTRACTS,
  type ContractKey,
  completeDeployment,
  contractFor,
  type Deployment,
  missingArtifacts,
  type PendingDeployment,
  ROOT,
  readDeployment,
  readPendingDeployment,
  sourceCommit,
  writeDeployment,
  writeFileAtomic,
  writePendingDeployment,
} from '../lib.ts';

/** The record of the public demo, as committed: a real one to test against. */
const committed = JSON.parse(
  readFileSync(join(ROOT, 'deployments', 'testnet.json'), 'utf8'),
) as Deployment;

const pending = (done: string[] = []): PendingDeployment => ({
  startedAt: '2026-11-29T00:00:00.000Z',
  contracts: { registry: 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM' },
  wasmHashes: { registry: 'ab'.repeat(32) },
  wasmCommits: { registry: 'cd'.repeat(20) },
  done,
});

let dir: string;
let file: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'sabai-deployment-'));
  file = join(dir, 'testnet.json');
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('the contract table', () => {
  it('covers exactly the contracts the deployment record has', () => {
    const { nativeSac: _native, ...deployed } = committed.contracts;
    assert.deepEqual(CONTRACTS.map((c) => c.key).sort(), Object.keys(deployed).sort());
    assert.deepEqual(CONTRACTS.map((c) => c.key).sort(), Object.keys(committed.wasmHashes).sort());
  });

  it('names an artifact and a bindings directory for each, without repeats', () => {
    for (const field of ['key', 'name', 'wasm', 'bindings'] as const) {
      const values = CONTRACTS.map((c) => c[field]);
      assert.equal(new Set(values).size, values.length, field);
    }
    for (const { wasm } of CONTRACTS) assert.match(wasm, /^[a-z_]+\.wasm$/);
  });

  it('names each artifact after its crate, the way cargo does', () => {
    for (const { name, wasm } of CONTRACTS) assert.equal(wasm, `${name.replaceAll('-', '_')}.wasm`);
  });

  it('matches the committed bindings packages, directory and npm name', () => {
    for (const contract of CONTRACTS) {
      const manifest: unknown = JSON.parse(
        readFileSync(join(ROOT, 'packages', 'bindings', contract.bindings, 'package.json'), 'utf8'),
      );
      assert.ok(typeof manifest === 'object' && manifest !== null && 'name' in manifest);
      assert.equal(manifest.name, bindingsPackage(contract));
    }
    assert.deepEqual(
      readdirSync(join(ROOT, 'packages', 'bindings')).sort(),
      CONTRACTS.map((c) => c.bindings).sort(),
    );
  });

  it('looks a contract up by key, and refuses one it does not have', () => {
    assert.equal(contractFor('rewards').name, 'rewards-distributor');
    assert.throws(() => contractFor('nope' as ContractKey), /unknown contract nope/);
  });

  it('reports a missing artifact by its path in the repository', () => {
    const expected = CONTRACTS.map((c) => `contracts/target/wasm32v1-none/release/${c.wasm}`);
    for (const path of missingArtifacts()) assert.ok(expected.includes(path), path);
  });
});

describe('the contract build', () => {
  it('builds the same set as `npm run build:contracts`, demo registry last', (t: TestContext) => {
    const manifest: unknown = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    const scripts =
      typeof manifest === 'object' && manifest !== null && 'scripts' in manifest
        ? (manifest.scripts as Record<string, string>)
        : {};
    const script = scripts['build:contracts'];
    if (script === undefined) {
      t.skip('the root package.json defines no build:contracts script to compare against');
      return;
    }
    const expected = `cd contracts && ${CONTRACT_BUILDS.map((args) => `stellar ${args.join(' ')}`).join(' && ')}`;
    assert.equal(script, expected);
    assert.deepEqual(CONTRACT_BUILDS.at(-1)?.slice(-4), [
      '--package',
      'compliance-registry',
      '--features',
      'demo',
    ]);
  });

  it('never builds without the lockfile', () => {
    for (const args of CONTRACT_BUILDS) assert.ok(args.includes('--locked'), args.join(' '));
  });
});

describe('a deployment in progress', () => {
  it('is not there until something is checkpointed', () => {
    assert.equal(readPendingDeployment(file), null);
    assert.throws(() => readDeployment(file), /not found — run `npm run deploy` first/);
  });

  it('is written after each step and read back by the next run', () => {
    writePendingDeployment(pending(), file);
    writePendingDeployment(pending(['set_operator:registry']), file);
    assert.deepEqual(readPendingDeployment(file), pending(['set_operator:registry']));
  });

  it('is not mistaken for a finished one', () => {
    writePendingDeployment(pending(), file);
    assert.throws(() => readDeployment(file), /started and not finished.*npm run deploy/s);
  });

  it('leaves the last finished deployment in force until it completes', () => {
    writeDeployment(committed, file);
    writePendingDeployment(pending(['mint']), file);
    assert.deepEqual(readDeployment(file), committed);
    assert.deepEqual(readPendingDeployment(file), pending(['mint']));
  });

  it('survives the record being rewritten, as `upgrade` does', () => {
    writeDeployment(committed, file);
    writePendingDeployment(pending(), file);
    const upgraded: Deployment = {
      ...committed,
      wasmHashes: { ...committed.wasmHashes, registry: 'ef'.repeat(32) },
      wasmCommits: { registry: 'cd'.repeat(20) },
    };
    writeDeployment(upgraded, file);
    assert.deepEqual(readDeployment(file), upgraded);
    assert.deepEqual(readPendingDeployment(file), pending());
  });

  it('is replaced by the finished record in one write', (t: TestContext) => {
    t.mock.method(console, 'log', () => {});
    writeDeployment(committed, file);
    writePendingDeployment(pending(), file);
    const finished: Deployment = { ...committed, updatedAt: '2026-11-29T01:00:00.000Z' };
    completeDeployment(finished, file);
    assert.deepEqual(readDeployment(file), finished);
    assert.equal(readPendingDeployment(file), null);
    assert.ok(!('pending' in JSON.parse(readFileSync(file, 'utf8'))));
  });

  it('refuses a file that is not a record', () => {
    writeFileSync(file, '[]\n');
    assert.throws(() => readDeployment(file), /does not contain a deployment record/);
  });
});

describe('writeFileAtomic', () => {
  it('stages beside the file, under a dot-prefixed name ending in .tmp', () => {
    assert.equal(atomicTempPath(join(dir, '.env'), 42), join(dir, '.env.42.tmp'));
    assert.equal(
      atomicTempPath(join(dir, 'demo-wallets.json'), 42),
      join(dir, '.demo-wallets.json.42.tmp'),
    );
    assert.equal(atomicTempPath(file), join(dir, `.testnet.json.${process.pid}.tmp`));
  });

  it('stages where git will not pick it up, and so are the other .env variants', (t: TestContext) => {
    // `git check-ignore` exits 0 for an ignored path and 1 for one that is
    // not; it reads the ignore rules and changes nothing.
    const ignored = (path: string): boolean | null => {
      try {
        execFileSync('git', ['check-ignore', '--quiet', '--no-index', path], {
          cwd: ROOT,
          stdio: 'ignore',
        });
        return true;
      } catch (e) {
        return (e as { status?: unknown }).status === 1 ? false : null;
      }
    };
    const staged = [
      atomicTempPath(join(ROOT, '.env')),
      atomicTempPath(join(ROOT, 'deployments', 'demo-wallets.json')),
      atomicTempPath(join(ROOT, 'deployments', 'testnet.json')),
    ].map((path) => relative(ROOT, path).replaceAll('\\', '/'));
    if (ignored(staged[0] as string) === null) {
      t.skip('not a git checkout, or no git on PATH');
      return;
    }
    for (const path of [...staged, '.env', '.env.production', 'deployments/demo-wallets.json']) {
      assert.equal(ignored(path), true, path);
    }
    for (const path of ['.env.example', 'deployments/testnet.json']) {
      assert.equal(ignored(path), false, path);
    }
  });

  it('replaces the file and leaves nothing beside it', () => {
    writeFileAtomic(file, 'one\n');
    writeFileAtomic(file, 'two\n');
    assert.equal(readFileSync(file, 'utf8'), 'two\n');
    assert.deepEqual(readdirSync(dir), ['testnet.json']);
  });

  it('creates the directory it is asked to write into', () => {
    const nested = join(dir, 'a', 'b', 'record.json');
    writeFileAtomic(nested, '{}\n');
    assert.equal(readFileSync(nested, 'utf8'), '{}\n');
  });

  it('keeps the old contents and cleans up when the write cannot finish', () => {
    writeFileAtomic(file, 'kept\n');
    // A directory where the file should go: the rename fails after the
    // temporary file has been written.
    const blocked = join(dir, 'blocked');
    writeFileAtomic(join(blocked, 'child'), 'x');
    assert.throws(() => writeFileAtomic(blocked, 'never\n'));
    assert.equal(readFileSync(file, 'utf8'), 'kept\n');
    assert.deepEqual(readdirSync(dir).sort(), ['blocked', 'testnet.json']);
  });
});

describe('sourceCommit', () => {
  it('is the checkout commit, marked when contracts/ is dirty', () => {
    assert.match(sourceCommit(), /^([0-9a-f]{40}(-dirty)?|unknown)$/);
  });
});
