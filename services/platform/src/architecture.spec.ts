import { globSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = import.meta.dirname;
const REPO = path.resolve(SRC, '../../..');
const unix = (file: string) => file.replaceAll('\\', '/');

interface Source {
  file: string;
  text: string;
  /** The files that it imports, relative to `src`, and the names of packages. */
  imports: string[];
}

function read(root: string, pattern: string): Source[] {
  return globSync(pattern, { cwd: root, exclude: (f) => /node_modules|\.next|dist/.test(f) }).map(
    (name) => {
      const file = path.join(root, name);
      const text = readFileSync(file, 'utf8');
      const imports = [...text.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)].map(
        ([, target = '']) =>
          target.startsWith('.')
            ? unix(path.relative(root, path.resolve(path.dirname(file), target)))
            : target,
      );
      return { file: unix(name), text, imports };
    },
  );
}

const sources = read(SRC, '**/*.ts').filter(({ file }) => !file.endsWith('.spec.ts'));
const moduleOf = (file: string) => /^modules\/([^/]+)\//.exec(file)?.[1];

describe('the structure of the service', () => {
  it('finds the sources', () => {
    expect(sources.length).toBeGreaterThan(25);
    expect(sources.flatMap((s) => s.imports)).toContain('infra/database/database.ts');
  });

  it('has modules without cycles', () => {
    const uses = new Map<string, Set<string>>();
    for (const { file, imports } of sources) {
      const from = moduleOf(file);
      if (!from) continue;
      const targets = uses.get(from) ?? new Set<string>();
      for (const target of imports.map(moduleOf))
        if (target && target !== from) targets.add(target);
      uses.set(from, targets);
    }
    const visit = (name: string, trail: string[]): void => {
      expect(trail, 'a cycle of modules').not.toContain(name);
      for (const next of uses.get(name) ?? []) visit(next, [...trail, name]);
    };
    for (const name of uses.keys()) visit(name, []);
  });

  it('uses the database only in the stores', () => {
    const outside = sources.filter(
      ({ file, imports }) =>
        !file.startsWith('infra/database/') &&
        !file.endsWith('.store.ts') &&
        imports.some((i) => i === 'infra/database/database.ts' || i === 'pg' || /prisma/.test(i)),
    );
    expect(outside.map((s) => s.file)).toEqual([]);
  });

  it('lets a controller use only services and contracts', () => {
    const wrong = sources
      .filter(({ file }) => file.endsWith('.controller.ts'))
      .filter(({ imports }) => imports.some((i) => i.endsWith('.store.ts') || /^infra\//.test(i)));
    expect(wrong.map((s) => s.file)).toEqual([]);
  });

  it('reads the environment only in config', () => {
    const wrong = sources.filter(
      ({ file, text }) => !file.startsWith('config/') && text.includes('process.env'),
    );
    expect(wrong.map((s) => s.file)).toEqual([]);
  });

  it('keeps the code of web, scripts and services apart', () => {
    const wrong = ['web', 'scripts', 'services'].flatMap((area) =>
      read(path.join(REPO, area), '**/*.{ts,tsx}').flatMap(({ file, imports }) =>
        imports
          .filter((i) => !i.endsWith('.json'))
          .filter((i) =>
            /^(\.\.\/)+(web|scripts|services)\/|^@sabai\/(platform|web|scripts)\b/.test(i),
          )
          .map((i) => `${area}/${file} -> ${i}`),
      ),
    );
    expect(wrong).toEqual([]);
  });
});
