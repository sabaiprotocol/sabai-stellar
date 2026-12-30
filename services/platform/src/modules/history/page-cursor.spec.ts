import { describe, expect, it } from 'vitest';
import { decodeCursor, encodeCursor } from './page-cursor.ts';

const ID = '0005368709120004096-0000000002';

describe('the page cursor', () => {
  it('comes back', () => {
    expect(decodeCursor(3, encodeCursor(3, ID))).toBe(ID);
  });

  it('is refused after a new deployment', () => {
    expect(() => decodeCursor(4, encodeCursor(3, ID))).toThrow(/earlier deployment/);
  });

  it.each(['', 'x', ID, Buffer.from(`3:${ID}' OR 1=1`).toString('base64url')])(
    'refuses %j',
    (cursor) => {
      expect(() => decodeCursor(3, cursor)).toThrow(/not valid/);
    },
  );
});
