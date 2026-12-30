import { describe, expect, it } from 'vitest';
import { errorText, redactUrls } from './redact.ts';

describe('redactUrls', () => {
  it.each([
    [
      'connect postgresql://u:p%40ss@db.example.com:5432/x failed',
      'connect postgresql://db.example.com:5432 failed',
    ],
    ['GET https://rpc.example.com/v1/KEY?token=KEY', 'GET https://rpc.example.com'],
    [
      '("https://a.example.com/KEY") and https://b.example.com/KEY',
      '("https://a.example.com") and https://b.example.com',
    ],
    ['at postgresql://u:pa)"s@cret@db.example.com/x', 'at postgresql://db.example.com'],
    // No sign ends a URL too early: the rest can be a key.
    ['[https://[::1]:8000/KEY]', '[https://[::1]:8000'],
    ['GET https://u:p)w@a.example.com/K]EY)EY', 'GET https://a.example.com'],
    ['x_https://a.example.com/KEY', 'x_https://a.example.com'],
    ['1https://a.example.com/KEY', '<url>'],
    ['file:///srv/a.js,https://a.example.com/KEY', 'file:///srv/a.js,https://a.example.com'],
    ['https:\\/\\/a.example.com\\/KEY', 'https://a.example.com'],
    ['postgresql:\\/\\/u:pw@a.example.com\\/x', 'postgresql://a.example.com'],
    ['no url here: 12:30', 'no url here: 12:30'],
    ['at run (file:///srv/app/main.js:3:5)', 'at run (file:///srv/app/main.js:3:5)'],
    [
      'at run (file:///srv/node_modules/@prisma/orm/main.js:3:5)',
      'at run (file:///srv/node_modules/@prisma/orm/main.js:3:5)',
    ],
    ['GET https://rpc.example.com/v1/a@KEY', 'GET https://rpc.example.com'],
    [
      '"https://rpc.example.com/KEY","postgresql://u:pw@db.example.com/x"',
      '"https://rpc.example.com","postgresql://db.example.com"',
    ],
  ])('%s', (text, expected) => {
    expect(redactUrls(text)).toBe(expected);
  });
});

it('redactUrls is fast on a very long text', () => {
  const start = performance.now();
  redactUrls('postgres://'.repeat(100_000));
  redactUrls('file://'.repeat(100_000));
  expect(performance.now() - start).toBeLessThan(1_000);
});

it('errorText takes anything that was thrown', () => {
  expect(errorText(new Error('at https://x.example.com/KEY'))).toBe('at https://x.example.com');
  expect(errorText('text')).toBe('text');
  expect(errorText(undefined)).toBe('undefined');
});
