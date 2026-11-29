/**
 * The deployment record and its checkpoint. Every file here is in a temporary
 * directory; `deployments/` in the repository is never touched.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it, type TestContext } from 'node:test';
import {
  CONTRACTS,
  completeDeployment,
  type Deployment,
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
