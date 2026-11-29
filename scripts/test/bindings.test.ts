/**
 * The manifest handling of `npm run bindings`: what it reads from a
 * package.json, and how it tells a regeneration that needs a lock file change
 * from one that does not. Nothing is generated and nothing is installed.
 */
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { dependencyMap, lockDrift, readJsonObject } from '../gen-bindings.ts';
import { bindingsPackage, CONTRACTS, ROOT } from '../lib.ts';

describe('dependencyMap', () => {
  it('reads a map of version ranges, and an absent one as empty', () => {
    assert.deepEqual(dependencyMap({ dependencies: { a: '^1.0.0' } }, 'dependencies'), {
      a: '^1.0.0',
    });
    assert.deepEqual(dependencyMap({}, 'devDependencies'), {});
  });

  it('refuses a field that is not a map of strings', () => {
    assert.throws(() => dependencyMap({ dependencies: ['a'] }, 'dependencies'), /not an object/);
    assert.throws(
      () => dependencyMap({ dependencies: { a: 1 } }, 'dependencies'),
      /"dependencies.a" is not a version range/,
    );
  });
});

describe('lockDrift', () => {
  const manifest = {
    dependencies: { '@stellar/stellar-sdk': '^16.2.0', buffer: '6.0.3' },
    devDependencies: { typescript: '~6.0.3' },
  };

  it('is empty when the lock file records exactly what the package asks for', () => {
    assert.deepEqual(lockDrift('@sabai/x', manifest, { ...manifest, name: '@sabai/x' }), []);
  });

  it('names every dependency that was changed, added or dropped', () => {
    const drift = lockDrift('@sabai/x', manifest, {
      dependencies: { '@stellar/stellar-sdk': '^16.2.0', buffer: '6.0.2', extra: '1.0.0' },
      devDependencies: {},
    });
    assert.equal(drift.length, 3);
    assert.match(drift.join('\n'), /dependencies\.buffer: package\.json asks for 6\.0\.3/);
    assert.match(drift.join('\n'), /dependencies\.extra: package\.json asks for nothing/);
    assert.match(drift.join('\n'), /devDependencies\.typescript: .* records nothing/);
  });

  it('reports a package the lock file has never heard of', () => {
    assert.deepEqual(lockDrift('@sabai/x', manifest, undefined), [
      '@sabai/x is not in package-lock.json',
    ]);
  });

  it('finds no drift in the bindings as committed', () => {
    const lock = readJsonObject(join(ROOT, 'package-lock.json')).packages;
    assert.ok(typeof lock === 'object' && lock !== null);
    for (const contract of CONTRACTS) {
      const dir = `packages/bindings/${contract.bindings}`;
      const entry: unknown = Object.entries(lock).find(([path]) => path === dir)?.[1];
      assert.ok(typeof entry === 'object' && entry !== null && !Array.isArray(entry), dir);
      const committed = readJsonObject(join(ROOT, dir, 'package.json'));
      assert.deepEqual(
        lockDrift(bindingsPackage(contract), committed, Object.fromEntries(Object.entries(entry))),
        [],
        dir,
      );
    }
  });
});
