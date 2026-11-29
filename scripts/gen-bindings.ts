/**
 * Generates TypeScript bindings for every contract from the built wasm.
 * Output is committed under packages/bindings/ so the frontend builds without
 * a Rust toolchain. Re-run after ANY contract interface change:
 *
 *   npm run bindings
 *
 * The contracts are built first, as the testnet set (`npm run build:contracts`),
 * so the registry's bindings include the demo-only `register` the dApp calls.
 *
 * Four things are fixed up after generation. Every one of them is a property of
 * the CLI's template rather than of this project, so they come back on every
 * regeneration and have to be reapplied here rather than by hand.
 *
 * 1. The CLI pins its own @stellar/stellar-sdk version in the generated
 *    package.json. We re-pin it to the repo-wide version so npm dedupes to a
 *    single SDK copy; two copies mean duplicate XDR types in the bundle and
 *    instanceof checks that quietly fail.
 * 2. It pins its own TypeScript too, and that range does not include the one
 *    the repo uses. npm would then install a second compiler under each package
 *    and the committed dist/ would be built by a different tsc than the rest of
 *    the repo typechecks with - the same problem rust-toolchain.toml solves for
 *    wasm.
 * 3. Its tsconfig omits `rootDir` while emitting to dist/, which TypeScript 6
 *    reports as an error. It also carries ~90 lines of commented-out template
 *    options; five copies of that is 450 lines of noise in a repo a reviewer
 *    reads.
 * 4. It writes a boilerplate README about publishing to npm and futurenet. It
 *    is not about this project, so it goes.
 *
 * Nothing is installed. The bindings are workspaces whose dependencies are
 * already in package-lock.json; if a regeneration asks for anything the lock
 * file does not record, this stops and says so instead of rewriting the lock
 * file behind the reviewer's back. Each package is then compiled to dist/ with
 * the repository's own tsc - no npm subprocess, no shell.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import {
  bindingsPackage,
  buildContracts,
  CONTRACTS,
  ROOT,
  runScript,
  stellar,
  wasmPath,
} from './lib.ts';

/** A JSON object, as far as this script needs to know. */
type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A JSON file that has to hold an object. */
export function readJsonObject(path: string): JsonObject {
  const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
  if (!isObject(parsed)) throw new Error(`${path} does not hold a JSON object`);
  return parsed;
}

/** A dependency map (`{ name: range }`) inside a manifest; empty when absent. */
export function dependencyMap(manifest: JsonObject, field: string): Record<string, string> {
  const value = manifest[field];
  if (value === undefined) return {};
  if (!isObject(value)) throw new Error(`"${field}" is not an object`);
  const map: Record<string, string> = {};
  for (const [name, range] of Object.entries(value)) {
    if (typeof range !== 'string') throw new Error(`"${field}.${name}" is not a version range`);
    map[name] = range;
  }
  return map;
}

/** One version range a manifest has to declare. */
function requiredRange(manifest: JsonObject, field: string, name: string, file: string): string {
  const range = dependencyMap(manifest, field)[name];
  if (!range) throw new Error(`${file} declares no ${field}.${name}`);
  return range;
}

/**
 * Where a generated package's dependencies disagree with what package-lock.json
 * records for that workspace, as one line each. Empty when they agree.
 */
export function lockDrift(
  name: string,
  manifest: JsonObject,
  lockEntry: JsonObject | undefined,
): string[] {
  if (!lockEntry) return [`${name} is not in package-lock.json`];
  const drift: string[] = [];
  for (const field of ['dependencies', 'devDependencies']) {
    const wanted = dependencyMap(manifest, field);
    const locked = dependencyMap(lockEntry, field);
    for (const dep of new Set([...Object.keys(wanted), ...Object.keys(locked)])) {
      if (wanted[dep] !== locked[dep]) {
        drift.push(
          `${name} ${field}.${dep}: package.json asks for ${wanted[dep] ?? 'nothing'}, ` +
            `package-lock.json records ${locked[dep] ?? 'nothing'}`,
        );
      }
    }
  }
  return drift;
}

/**
 * The generated tsconfig with the dead template options dropped and `rootDir`
 * made explicit. Every option the CLI actually set is preserved, so the emitted
 * layout is unchanged: src/index.ts -> dist/index.js.
 */
const TSCONFIG = {
  compilerOptions: {
    target: 'ESNext',
    module: 'NodeNext',
    moduleResolution: 'nodenext',
    rootDir: './src',
    outDir: './dist',
    declaration: true,
    strictNullChecks: true,
    skipLibCheck: true,
  },
  include: ['src/*'],
};

const writeJson = (path: string, value: unknown): void =>
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);

async function main(): Promise<void> {
  /** Single source of truth for the SDK range, so a bump in the web app cannot
   *  be undone by the next binding regeneration. */
  const sdkRange = requiredRange(
    readJsonObject(join(ROOT, 'web', 'package.json')),
    'dependencies',
    '@stellar/stellar-sdk',
    'web/package.json',
  );
  /** Likewise for the compiler: one tsc for the whole repo. */
  const typescriptRange = requiredRange(
    readJsonObject(join(ROOT, 'package.json')),
    'devDependencies',
    'typescript',
    'package.json',
  );
  const lockPackages = readJsonObject(join(ROOT, 'package-lock.json')).packages;
  if (!isObject(lockPackages)) throw new Error('package-lock.json has no "packages" map');

  console.log('Building contracts first (the testnet set)...');
  buildContracts();

  const drift: string[] = [];
  for (const contract of CONTRACTS) {
    const name = bindingsPackage(contract);
    const dir = `packages/bindings/${contract.bindings}`;
    const outDir = join(ROOT, dir);
    console.log(`Generating bindings: ${contract.wasm} -> ${dir}`);
    stellar([
      'contract',
      'bindings',
      'typescript',
      '--wasm',
      wasmPath(contract.wasm),
      '--output-dir',
      outDir,
      '--overwrite',
    ]);

    const manifestPath = join(outDir, 'package.json');
    const manifest = readJsonObject(manifestPath);
    manifest.name = name;
    manifest.private = true;
    manifest.dependencies = {
      ...dependencyMap(manifest, 'dependencies'),
      '@stellar/stellar-sdk': sdkRange,
    };
    manifest.devDependencies = {
      ...dependencyMap(manifest, 'devDependencies'),
      typescript: typescriptRange,
    };
    writeJson(manifestPath, manifest);
    writeJson(join(outDir, 'tsconfig.json'), TSCONFIG);
    rmSync(join(outDir, 'README.md'), { force: true });
    console.log(`  patched ${name}: stellar-sdk ${sdkRange}, typescript ${typescriptRange}`);

    const lockEntry = lockPackages[dir];
    drift.push(...lockDrift(name, manifest, isObject(lockEntry) ? lockEntry : undefined));
  }

  if (drift.length > 0) {
    throw new Error(
      `The regenerated bindings depend on something package-lock.json does not record:\n` +
        `${drift.map((line) => `  ${line}`).join('\n')}\n` +
        'Run `npm install` once, review and commit the package-lock.json change, then ' +
        '`npm run bindings` again to compile them.',
    );
  }

  // dist/ is committed so the web app builds without a Rust toolchain.
  const tsc = createRequire(join(ROOT, 'package.json')).resolve('typescript/bin/tsc');
  for (const contract of CONTRACTS) {
    console.log(`Compiling ${bindingsPackage(contract)} to dist/...`);
    execFileSync(
      process.execPath,
      [tsc, '--project', join(ROOT, 'packages', 'bindings', contract.bindings)],
      { cwd: ROOT, stdio: 'inherit' },
    );
  }

  console.log('Done. Review the diff under packages/bindings/ and commit src/ and dist/ together.');
}

// Run only as a script: the tests import the manifest helpers from here.
if (process.argv[1]?.endsWith('gen-bindings.ts')) runScript(main);
