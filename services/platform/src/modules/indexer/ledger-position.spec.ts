import { describe, expect, it } from 'vitest';
import { completedLedger, decideRange, FRESH_SECONDS, RESET_LEDGERS } from './ledger-position.ts';

/** A cursor from RPC, 2026-12-30: the end of the ledger 1_249_999. */
const endOf = (ledger: number) =>
  `${((BigInt(ledger) << 32n) | 0xffff_ffffn).toString().padStart(19, '0')}-4294967295`;
const inside = (ledger: number) =>
  `${((BigInt(ledger) << 32n) | (3n << 12n) | 1n).toString().padStart(19, '0')}-0000000002`;

describe('completedLedger', () => {
  it('is the ledger of a cursor at the end of a ledger', () => {
    expect(completedLedger(endOf(1_249_999))).toBe(1_249_999);
  });

  it('is the ledger before for a cursor on an event', () => {
    expect(completedLedger(inside(1_250_000))).toBe(1_249_999);
  });
});

describe('decideRange', () => {
  const check = {
    next: 500,
    oldest: 100,
    latest: 400,
    healthLatest: 400,
    healthAgeSeconds: 5,
  };

  it('skips the ledgers that RPC no longer has, and names them', () => {
    expect(decideRange({ ...check, next: 50 })).toEqual({
      action: 'skip',
      startLedger: 100,
      gap: { from: 50, to: 99 },
    });
  });

  it('loses nothing if the next ledger is the oldest one', () => {
    expect(decideRange({ ...check, next: 100 })).toEqual({
      action: 'skip',
      startLedger: 100,
      gap: null,
    });
  });

  it('waits for a node that is behind', () => {
    expect(decideRange(check)).toEqual({ action: 'wait' });
    expect(decideRange({ ...check, next: 400 + RESET_LEDGERS })).toEqual({ action: 'wait' });
  });

  it('sees a reset only on a node that follows the network', () => {
    const far = { ...check, next: 401 + RESET_LEDGERS };
    expect(decideRange(far)).toEqual({ action: 'reset' });
    expect(decideRange({ ...far, healthLatest: 450 })).toEqual({ action: 'wait' });
    expect(decideRange({ ...far, healthAgeSeconds: FRESH_SECONDS })).toEqual({ action: 'wait' });
  });
});
