import { describe, expect, it } from 'vitest';
import { CONNECTING, NO_SESSION, type Session, sessionAfter, sessionFor } from './session';

const ALICE = 'GALICE';
const BOB = 'GBOB';

const connected = (address: string): Session => ({
  status: 'connected',
  address,
  network: 'TESTNET',
});
const wrongNetwork: Session = { status: 'wrong-network', address: null, network: 'PUBLIC' };

const seen = (address: string, network = 'TESTNET', failed = false) => ({
  address,
  network,
  failed,
});

describe('sessionFor', () => {
  it('connects an account on testnet', () => {
    expect(sessionFor(ALICE, 'TESTNET')).toEqual(connected(ALICE));
  });

  it('keeps no address on any other network', () => {
    expect(sessionFor(ALICE, 'PUBLIC')).toEqual(wrongNetwork);
    expect(sessionFor(ALICE, 'FUTURENET').address).toBeNull();
  });
});

describe('sessionAfter', () => {
  it('follows the wallet to another account', () => {
    expect(sessionAfter(connected(ALICE), seen(BOB))).toEqual(connected(BOB));
  });

  it('drops the address when the wallet leaves testnet', () => {
    expect(sessionAfter(connected(ALICE), seen(ALICE, 'PUBLIC'))).toEqual(wrongNetwork);
  });

  it('reconnects when the wallet comes back to testnet', () => {
    expect(sessionAfter(wrongNetwork, seen(BOB))).toEqual(connected(BOB));
  });

  it('returns the same object when nothing changed, so nothing re-renders', () => {
    const current = connected(ALICE);
    expect(sessionAfter(current, seen(ALICE))).toBe(current);
    expect(sessionAfter(wrongNetwork, seen(ALICE, 'PUBLIC'))).toBe(wrongNetwork);
  });

  it('leaves the session alone when the extension is locked or unreadable', () => {
    const current = connected(ALICE);
    expect(sessionAfter(current, seen('', ''))).toBe(current);
    expect(sessionAfter(current, seen('', '', true))).toBe(current);
    expect(sessionAfter(current, seen(BOB, 'TESTNET', true))).toBe(current);
    expect(sessionAfter(current, seen(BOB, ''))).toBe(current);
  });

  it('never connects a user who is not in a session', () => {
    expect(sessionAfter(NO_SESSION, seen(ALICE))).toBe(NO_SESSION);
    expect(sessionAfter(CONNECTING, seen(ALICE))).toBe(CONNECTING);
  });
});
