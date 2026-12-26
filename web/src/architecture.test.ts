import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Who may import whom. The folders say what a file is for; this keeps it true.
 *
 *   app -> pages -> shared components -> base components
 *   components -> hooks -> queries -> lib -> config -> @sabai/chain
 *
 * Comments are blanked before the code is read, since they name what they warn
 * against. A rule that has to bend gets an entry in a list here, with the reason.
 */
const SRC = path.resolve(__dirname);

/** Drawn from by everything, and knowing nothing about shares or wallets. */
const BASE = ['UI', 'modals', 'DataTable', 'Tabs', 'buttons', 'toggle'];
/** What the routes open. Something two pages need belongs in a shared folder. */
const PAGES = ['market', 'secondaryMarket', 'portfolio', 'history', 'operator'];
/** The frame every page is drawn in. */
const FRAME = ['Header', 'Sidebar', 'Footer', 'Menu', 'Providers'];
/** Used by more than one page. */
const SHARED = ['wallet', 'tx', 'kyc', 'asset', 'documents', 'trade'];

interface Source {
  file: string;
  code: string;
  /** What it imports: a path under src, or a package name. */
  imports: string[];
}

function filesIn(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return filesIn(full);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

const under = (full: string) => path.relative(SRC, full).split(path.sep).join('/');

const withoutComments = (source: string): string =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

const SOURCES: Source[] = filesIn(SRC).map((full) => {
  const code = withoutComments(fs.readFileSync(full, 'utf8'));
  const specifiers = [
    ...code.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"]([^'"]+)['"]/g),
  ].map((match) => match[1] ?? '');
  return {
    file: under(full),
    code,
    imports: specifiers.map((spec) =>
      spec.startsWith('@/')
        ? spec.slice(2)
        : spec.startsWith('.')
          ? under(path.resolve(path.dirname(full), spec))
          : spec,
    ),
  };
});

/** `file -> import` for every import that `isWrong` names. */
const wrong = (isWrong: (file: string, imported: string) => boolean): string[] =>
  SOURCES.flatMap(({ file, imports }) =>
    imports.filter((to) => isWrong(file, to)).map((to) => `${file} -> ${to}`),
  );

const componentFolder = (file: string) => /^components\/([^/]+)/.exec(file)?.[1];
const isIn = (folders: string[], file: string) => folders.includes(componentFolder(file) ?? '');

describe('the walk itself', () => {
  it('reads the app, and knows every component folder', () => {
    expect(SOURCES.length).toBeGreaterThan(60);
    const folders = new Set(SOURCES.flatMap(({ file }) => componentFolder(file) ?? []));
    expect([...folders].sort()).toEqual([...BASE, ...PAGES, ...FRAME, ...SHARED].sort());
  });
});

describe('who may import whom', () => {
  it('what the components stand on knows no component and no page', () => {
    const below = /^(lib|hooks|queries|constants|config)\//;
    expect(wrong((file, to) => below.test(file) && /^(components|app)(\/|$)/.test(to))).toEqual([]);
  });

  it('lib knows no hook and no query', () => {
    expect(wrong((file, to) => file.startsWith('lib/') && /^(hooks|queries)\//.test(to))).toEqual(
      [],
    );
  });

  it('config stands on @sabai/chain and the deployment records alone', () => {
    const allowed = /^(config\/|@sabai\/chain$|\.\.\/\.\.\/deployments\/)/;
    expect(wrong((file, to) => file.startsWith('config/') && !allowed.test(to))).toEqual([]);
  });

  it('a base component knows no other component, no query and nothing of the chain', () => {
    expect(
      wrong(
        (file, to) =>
          isIn(BASE, file) &&
          (/^(lib|queries)\//.test(to) || (to.startsWith('components/') && !isIn(BASE, to))),
      ),
    ).toEqual([]);
  });

  it('a page takes nothing from another page', () => {
    expect(
      wrong(
        (file, to) =>
          file.startsWith('components/') &&
          isIn(PAGES, to) &&
          componentFolder(file) !== componentFolder(to),
      ),
    ).toEqual([]);
  });

  it('only the root layout opens the frame', () => {
    expect(
      wrong((file, to) => isIn(FRAME, to) && !isIn(FRAME, file) && file !== 'app/layout.tsx'),
    ).toEqual([]);
  });

  it('no two files import each other, not even through a third one', () => {
    const resolve = (to: string) =>
      SOURCES.find(({ file }) =>
        [`${to}.ts`, `${to}.tsx`, `${to}/index.ts`, `${to}/index.tsx`].includes(file),
      )?.file;
    const graph = new Map(
      SOURCES.map(({ file, imports }) => [file, imports.flatMap((to) => resolve(to) ?? [])]),
    );
    const cycles: string[] = [];
    const done = new Set<string>();
    const visit = (file: string, trail: string[]) => {
      if (trail.includes(file)) {
        cycles.push([...trail.slice(trail.indexOf(file)), file].join(' -> '));
        return;
      }
      if (done.has(file)) return;
      for (const next of graph.get(file) ?? []) visit(next, [...trail, file]);
      done.add(file);
    };
    for (const file of graph.keys()) visit(file, []);
    expect(cycles).toEqual([]);
  });
});

describe('one place for each thing', () => {
  it('the Stellar SDK and the contract bindings are reached through lib', () => {
    const chain = /^(@stellar\/|@sabai\/(bindings-|soroban$))/;
    expect(wrong((file, to) => chain.test(to) && !file.startsWith('lib/'))).toEqual([]);
  });

  it('a wallet SDK is reached through its adapter and the registry', () => {
    const sdk = /^(@creit\.tech\/|@stellar\/(freighter-api|varial-sdk))/;
    const allowed = /^lib\/wallet\/(adapters\/|registry\.ts$)/;
    expect(wrong((file, to) => sdk.test(to) && !allowed.test(file))).toEqual([]);
  });

  it('a cache key is written in queries', () => {
    expect(
      SOURCES.filter(
        ({ file, code }) => !file.startsWith('queries/') && /\bqueryKey:/.test(code),
      ).map(({ file }) => file),
    ).toEqual([]);
  });
});
