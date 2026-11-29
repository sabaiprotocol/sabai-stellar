import { Networks } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';
import {
  CONNECTING,
  NO_SESSION,
  type Session,
  sessionAfter,
  sessionFor,
  type WalletNetwork,
} from './session';

const ALICE = 'GALICE';
const BOB = 'GBOB';

const TESTNET: WalletNetwork = { name: 'TESTNET', passphrase: Networks.TESTNET };
const PUBLIC: WalletNetwork = { name: 'PUBLIC', passphrase: Networks.PUBLIC };
const FUTURENET: WalletNetwork = { name: 'FUTURENET', passphrase: Networks.FUTURENET };

const connected = (address: string): Session => ({
  status: 'connected',
  address,
  network: 'TESTNET',
});
const wrongNetwork: Session = { status: 'wrong-network', address: null, network: 'PUBLIC' };

const seen = (address: string, network: WalletNetwork = TESTNET, failed = false) => ({
  address,
  network,
  failed,
});

describe('sessionFor', () => {
  it('connects an account on testnet', () => {
    expect(sessionFor(ALICE, TESTNET)).toEqual(connected(ALICE));
  });

  it('keeps no address on any other network', () => {
    expect(sessionFor(ALICE, PUBLIC)).toEqual(wrongNetwork);
    expect(sessionFor(ALICE, FUTURENET).address).toBeNull();
  });

  it('decides by the passphrase a signature commits to, not by the name', () => {
    // A custom network can be called anything, TESTNET included.
    const impostor = { name: 'TESTNET', passphrase: 'Some Other Network ; 2026' };
    expect(sessionFor(ALICE, impostor)).toEqual({
      status: 'wrong-network',
      address: null,
      network: 'TESTNET',
    });
    // And the real testnet under a name of the user's choosing is testnet.
    const renamed = { name: 'My testnet RPC', passphrase: Networks.TESTNET };
    expect(sessionFor(ALICE, renamed)).toEqual({
      status: 'connected',
      address: ALICE,
      network: 'My testnet RPC',
    });
  });
});

describe('sessionAfter', () => {
  it('follows the wallet to another account', () => {
    expect(sessionAfter(connected(ALICE), seen(BOB))).toEqual(connected(BOB));
  });

  it('drops the address when the wallet leaves testnet', () => {
    expect(sessionAfter(connected(ALICE), seen(ALICE, PUBLIC))).toEqual(wrongNetwork);
  });

  it('reconnects when the wallet comes back to testnet', () => {
    expect(sessionAfter(wrongNetwork, seen(BOB))).toEqual(connected(BOB));
  });

  it('returns the same object when nothing changed, so nothing re-renders', () => {
    const current = connected(ALICE);
    expect(sessionAfter(current, seen(ALICE))).toBe(current);
    expect(sessionAfter(wrongNetwork, seen(ALICE, PUBLIC))).toBe(wrongNetwork);
  });

  it('leaves the session alone when the extension is locked or unreadable', () => {
    const current = connected(ALICE);
    const blank = { name: '', passphrase: '' };
    expect(sessionAfter(current, seen('', blank))).toBe(current);
    expect(sessionAfter(current, seen('', blank, true))).toBe(current);
    expect(sessionAfter(current, seen(BOB, TESTNET, true))).toBe(current);
    expect(sessionAfter(current, seen(BOB, blank))).toBe(current);
  });

  it('never connects a user who is not in a session', () => {
    expect(sessionAfter(NO_SESSION, seen(ALICE))).toBe(NO_SESSION);
    expect(sessionAfter(CONNECTING, seen(ALICE))).toBe(CONNECTING);
  });
});
