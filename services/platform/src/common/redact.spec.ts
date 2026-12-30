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

it('errorText takes anything that was thrown', () => {
  expect(errorText(new Error('at https://x.example.com/KEY'))).toBe('at https://x.example.com');
  expect(errorText('text')).toBe('text');
  expect(errorText(undefined)).toBe('undefined');
});
