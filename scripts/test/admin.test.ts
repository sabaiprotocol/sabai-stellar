/**
 * `npm run admin` sending one role change to five contracts: what a rerun
 * skips, and what a failure part-way says. Offline: nothing is sent.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Keypair } from '@stellar/stellar-sdk';
import { alreadyInPlace, fanOut, fanOutSummary, type Roles } from '../admin.ts';

const admin = Keypair.random().publicKey();
const operator = Keypair.random().publicKey();
const successor = Keypair.random().publicKey();
const roles = (over: Partial<Roles> = {}): Roles => ({
  admin,
  operator,
  pendingAdmin: null,
  ...over,
});

describe('alreadyInPlace', () => {
  it('skips a contract whose operator is already the one asked for', () => {
    assert.equal(alreadyInPlace('set_operator', operator, roles()), true);
    assert.equal(alreadyInPlace('set_operator', successor, roles()), false);
  });

  it('skips a handover already named, or already accepted', () => {
    assert.equal(alreadyInPlace('transfer_admin', successor, roles()), false);
    assert.equal(
      alreadyInPlace('transfer_admin', successor, roles({ pendingAdmin: successor })),
      true,
    );
    assert.equal(alreadyInPlace('transfer_admin', successor, roles({ admin: successor })), true);
    assert.equal(
      alreadyInPlace('transfer_admin', successor, roles({ pendingAdmin: operator })),
      false,
    );
  });

  it('skips a cancellation where nothing is pending', () => {
    assert.equal(alreadyInPlace('cancel_transfer_admin', undefined, roles()), true);
    assert.equal(
      alreadyInPlace('cancel_transfer_admin', undefined, roles({ pendingAdmin: successor })),
      false,
    );
  });

  it('never skips a command that is not a role change', () => {
    assert.equal(alreadyInPlace('set_price', undefined, roles()), false);
  });
});

describe('fanOut', () => {
  const five = ['registry', 'token', 'sale', 'exchange', 'rewards'].map((name) => ({ name }));

  it('sends to each contract not yet in place, in order', async () => {
    const sent: string[] = [];
    const { outcomes, error } = await fanOut(
      five,
      async ({ name }) => name === 'token',
      async ({ name }) => {
        sent.push(name);
      },
    );
    assert.equal(error, undefined);
    assert.deepEqual(sent, ['registry', 'sale', 'exchange', 'rewards']);
    assert.deepEqual(outcomes, [
      ['registry', 'sent'],
      ['token', 'already in place'],
      ['sale', 'sent'],
      ['exchange', 'sent'],
      ['rewards', 'sent'],
    ]);
  });

  it('stops at the first failure and accounts for every contract', async () => {
    const failure = new Error('txBadSeq');
    const sent: string[] = [];
    const { outcomes, error } = await fanOut(
      five,
      async ({ name }) => name === 'registry',
      async ({ name }) => {
        if (name === 'sale') throw failure;
        sent.push(name);
      },
    );
    assert.equal(error, failure);
    assert.deepEqual(sent, ['token']);
    assert.deepEqual(outcomes, [
      ['registry', 'already in place'],
      ['token', 'sent'],
      ['sale', 'failed'],
      ['exchange', 'not attempted'],
      ['rewards', 'not attempted'],
    ]);
  });

  it('counts a failed read of the current state as a failure of that contract', async () => {
    const { outcomes, error } = await fanOut(
      five.slice(0, 2),
      async () => {
        throw new Error('RPC unavailable');
      },
      async () => {},
    );
    assert.match(String(error), /RPC unavailable/);
    assert.deepEqual(outcomes, [
      ['registry', 'failed'],
      ['token', 'not attempted'],
    ]);
  });
});

describe('fanOutSummary', () => {
  it('names what has the change, what does not, and the command to run again', () => {
    const lines = fanOutSummary(
      [
        ['compliance-registry', 'already in place'],
        ['share-token', 'sent'],
        ['asset-sale', 'failed'],
        ['asset-exchange', 'not attempted'],
        ['rewards-distributor', 'not attempted'],
      ],
      `npm run admin -- set-operator ${operator}`,
    );
    assert.deepEqual(lines, [
      'Done on 2 of 5: compliance-registry (already in place), share-token (sent)',
      'NOT done on 3: asset-sale (failed), asset-exchange (not attempted), ' +
        'rewards-distributor (not attempted)',
      `Fix the cause and run \`npm run admin -- set-operator ${operator}\` again: it skips ` +
        'the contracts already in place.',
    ]);
  });

  it('says "none" rather than leave a list empty', () => {
    const [done] = fanOutSummary([['compliance-registry', 'failed']], 'npm run admin -- resume');
    assert.equal(done, 'Done on 0 of 1: none');
  });
});
