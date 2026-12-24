import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = path.resolve(import.meta.dirname, '../src');

const files = fs
  .readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((file) => file.endsWith('.ts'))
  .map((file) => ({ file, code: fs.readFileSync(path.join(SRC, file), 'utf8') }));

describe('what the package may use', () => {
  it('reads every source file', () => {
    expect(files.length).toBeGreaterThan(10);
  });

  it('imports only the SDK, the bindings, @sabai/chain and its own files', () => {
    const allowed = /^(@stellar\/stellar-sdk(\/|$)|@sabai\/(chain|bindings-[a-z-]+)$|\.\.?\/)/;
    const wrong = files.flatMap(({ file, code }) =>
      [...code.matchAll(/\bfrom '([^']+)'/g)]
        .map((match) => match[1] ?? '')
        .filter((from) => !allowed.test(from))
        .map((from) => `${file} -> ${from}`),
    );
    expect(wrong).toEqual([]);
  });

  it('reads no environment, no page and no key', () => {
    const banned = /\b(process\.env|window\.|document\.|localStorage|Keypair)\b/;
    expect(files.filter(({ code }) => banned.test(code)).map(({ file }) => file)).toEqual([]);
  });
});
