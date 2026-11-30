/**
 * What the drills are allowed to count as proof, and how they clean up.
 *
 * The drills themselves run against a live network and are not run here. What
 * is tested is the judgement they delegate: which failures prove a control,
 * and that a section's clean-up runs whatever the section did.
 */
import assert from 'node:assert/strict';
import { describe, it, type TestContext } from 'node:test';
import { Keypair } from '@stellar/stellar-sdk';
import { custodyFor } from '../compliance-drill.ts';
import { ERR, errorCode } from '../errors.ts';
import { noOpUpgradeHash } from '../governance-drill.ts';
import { MASKED_SEED } from '../lib.ts';
import { CallFailed, hintFor, mustFail, mustFailForLackOfAuthority, withRestore } from '../tx.ts';

const quiet = (t: TestContext): void => {
  t.mock.method(console, 'log', () => {});
};
const noWait = { sleep: async () => {} };

const throwing = (error: unknown) => async () => {
  throw error;
};
const rejectedInSimulation = (hostError: string) =>
  new CallFailed(
    `buy rejected: HostError: ${hostError}\n\nEvent log (newest first): ...`,
    'simulation',
  );

describe('contract error codes', () => {
  it('come from the generated bindings, by name', () => {
    // The numbers the contracts assign today. If a contract renumbers, the
    // bindings change with it and this is the one place that says so.
    assert.deepEqual(ERR, {
      access: { NotAuthorized: 901 },
      registry: { ProtocolContract: 104 },
      sale: { NotWhitelisted: 306 },
      exchange: { NotWhitelisted: 408 },
      rewards: { HolderFrozen: 504 },
      token: { AlreadyIssued: 209, NotAllowed: 205 },
    });
  });

  it('fail loudly for a name the bindings do not have', () => {
    assert.throws(
      () => errorCode({ 1: { message: 'Something' } }, 'SomethingElse'),
      /no error named SomethingElse.*npm run bindings/s,
    );
  });
});

describe('mustFail', () => {
  it('accepts exactly the expected contract error', async (t) => {
    quiet(t);
    await mustFail(
      'buying during a halt',
      throwing(rejectedInSimulation('Error(Contract, #306)')),
      ERR.sale.NotWhitelisted,
    );
  });

  it('refuses a different contract error', async () => {
    await assert.rejects(
      mustFail(
        'buying during a halt',
        throwing(rejectedInSimulation('Error(Contract, #302)')),
        ERR.sale.NotWhitelisted,
      ),
      /buying during a halt failed with #302, expected #306/,
    );
  });

  it('refuses a failure that is not a contract error at all', async () => {
    await assert.rejects(
      mustFail('buying during a halt', throwing(new Error('fetch failed')), 306),
      /failed, but not with a contract error: fetch failed/,
    );
  });

  it('refuses a call that went through', async () => {
    await assert.rejects(
      mustFail('buying during a halt', async () => {}, 306),
      /went through, and it must not have/,
    );
  });

  it('reads the code of a failure that happened on-chain', async (t) => {
    quiet(t);
    await mustFail(
      'a second issuance',
      throwing(
        new CallFailed(
          'mint failed on-chain: txFailed / invokeHostFunctionTrapped [Error(Contract, #209)]',
          'ledger',
          { operationCode: 'invokeHostFunctionTrapped', hostErrors: ['Error(Contract, #209)'] },
        ),
      ),
      ERR.token.AlreadyIssued,
    );
  });
});

describe('mustFailForLackOfAuthority', () => {
  const onChain = (operationCode: string, hostErrors: string[]) =>
    new CallFailed('set_price failed on-chain', 'ledger', {
      resultCode: 'txFailed',
      operationCode,
      hostErrors,
    });

  it('accepts an authorization error raised in simulation', async (t) => {
    quiet(t);
    await mustFailForLackOfAuthority(
      'the operator repricing',
      throwing(rejectedInSimulation('Error(Auth, InvalidAction)')),
    );
  });

  it('accepts an on-chain trap the host attributes to authorization', async (t) => {
    quiet(t);
    await mustFailForLackOfAuthority(
      'the operator repricing',
      throwing(onChain('invokeHostFunctionTrapped', ['Error(Auth, InvalidAction)'])),
    );
  });

  it('accepts a bare on-chain trap only when the RPC gave no diagnostics, and says so', async (t) => {
    const log = t.mock.method(console, 'log', () => {});
    await mustFailForLackOfAuthority(
      'the operator repricing',
      throwing(onChain('invokeHostFunctionTrapped', [])),
    );
    assert.match(String(log.mock.calls[0]?.arguments[0]), /no diagnostic events/);
  });

  it('refuses an on-chain trap that the host attributes to something else', async () => {
    await assert.rejects(
      mustFailForLackOfAuthority(
        'the operator repricing',
        throwing(onChain('invokeHostFunctionTrapped', ['Error(Contract, #304)'])),
      ),
      /failed, but not for want of authority/,
    );
  });

  it('refuses an on-chain failure that is not a trap', async () => {
    for (const code of [
      'invokeHostFunctionResourceLimitExceeded',
      'invokeHostFunctionInsufficientRefundableFee',
      'invokeHostFunctionEntryArchived',
    ]) {
      await assert.rejects(
        mustFailForLackOfAuthority('the operator repricing', throwing(onChain(code, []))),
        /failed, but not for want of authority/,
        code,
      );
    }
  });

  it('refuses a refusal at submission, a contract error and a plain failure', async () => {
    const others = [
      new CallFailed('refused', 'submission', { resultCode: 'txBadAuth' }),
      rejectedInSimulation('Error(Contract, #901)'),
      new Error('fetch failed: Error(Auth, InvalidAction) appears in this text and proves nothing'),
    ];
    for (const failure of others) {
      await assert.rejects(
        mustFailForLackOfAuthority('the operator repricing', throwing(failure)),
        /failed, but not for want of authority/,
      );
    }
  });
});

describe('withRestore', () => {
  it('restores after a section that succeeded, and returns its value', async () => {
    const order: string[] = [];
    const value = await withRestore(
      'the halt',
      'npm run admin -- resume',
      async () => {
        order.push('run');
        return 42;
      },
      async () => {
        order.push('restore');
      },
      noWait,
    );
    assert.equal(value, 42);
    assert.deepEqual(order, ['run', 'restore']);
  });

  it('restores after a section that threw, and rethrows what it threw', async (t) => {
    t.mock.method(console, 'error', () => {});
    const failure = new Error('RPC blip in the middle of the section');
    let restored = 0;
    await assert.rejects(
      withRestore(
        'the halt',
        'npm run admin -- resume',
        throwing(failure),
        async () => {
          restored++;
        },
        noWait,
      ),
      (e: unknown) => e === failure,
    );
    assert.equal(restored, 1);
  });

  it('retries a restore that fails, since it meets the same network the section did', async (t) => {
    t.mock.method(console, 'error', () => {});
    let attempts = 0;
    await withRestore(
      'the halt',
      'npm run admin -- resume',
      async () => {},
      async () => {
        if (++attempts < 3) throw new Error('ECONNRESET');
      },
      noWait,
    );
    assert.equal(attempts, 3);
  });

  it('is loud, and names the manual fix, when the restore cannot be done', async (t) => {
    const printed = t.mock.method(console, 'error', () => {});
    let attempts = 0;
    await assert.rejects(
      withRestore(
        'the deployment-wide halt',
        'npm run admin -- resume',
        throwing(new Error('the section failed first')),
        async () => {
          attempts++;
          throw new Error('resume rejected');
        },
        noWait,
      ),
      /could not restore the deployment-wide halt - fix it by hand: npm run admin -- resume/,
    );
    assert.equal(attempts, 4);
    const banner = String(printed.mock.calls.at(-1)?.arguments[0]);
    assert.match(banner, /COULD NOT RESTORE THE DEPLOYMENT-WIDE HALT/);
    assert.match(banner, /resume rejected/);
    assert.match(banner, /Fix it by hand: npm run admin -- resume/);
    assert.match(banner, /The drill had already failed: the section failed first/);
  });

  it('masks a seed in either error before printing the banner', async (t) => {
    const printed = t.mock.method(console, 'error', () => {});
    const seed = Keypair.random().secret();
    await assert.rejects(
      withRestore(
        'the halt',
        'npm run admin -- resume',
        throwing(new Error(`Command failed: stellar ... STELLAR_ACCOUNT=${seed}`)),
        throwing(new Error(`resume rejected for ${seed}`)),
        noWait,
      ),
      /could not restore the halt/,
    );
    const banner = String(printed.mock.calls.at(-1)?.arguments[0]);
    assert.ok(!banner.includes(seed), 'the seed reached the terminal');
    assert.equal(banner.split(MASKED_SEED).length - 1, 2);
  });
});

describe('noOpUpgradeHash (governance-drill)', () => {
  const running = 'ab'.repeat(32);

  it('is the hash the registry is running when the record agrees', () => {
    assert.equal(noOpUpgradeHash(running, running), running);
  });

  it('refuses a record that has fallen behind the ledger, and says what to run', () => {
    // Upgrading to the recorded hash here would put the registry back on the
    // older code; the drill must send nothing at all.
    assert.throws(
      () => noOpUpgradeHash('cd'.repeat(32), running),
      new RegExp(`running wasm ${running}.*npm run verify-wasm`, 's'),
    );
  });

  it('refuses a registry that is not on the network', () => {
    assert.throws(() => noOpUpgradeHash(running, null), /no instance/);
  });
});

describe('custodyFor (compliance-drill)', () => {
  const treasury = Keypair.random();

  it('is the treasury key when it is the one the token sends confiscations to', () => {
    assert.equal(custodyFor(treasury.publicKey(), treasury), treasury);
  });

  it('refuses a different key, before anything is confiscated', () => {
    const other = Keypair.random();
    assert.throws(
      () => custodyFor(treasury.publicKey(), other),
      new RegExp(`${treasury.publicKey()}.*${other.publicKey()}.*nothing here can sign`),
    );
  });
});

describe('hintFor', () => {
  it('explains the two rewards-hook errors', () => {
    assert.match(hintFor('deposit rejected: Error(Contract, #505)'), /set-rewards-hook/);
    assert.match(hintFor('set_rewards_hook rejected: Error(Contract, #211)'), /set once/);
  });

  it('adds nothing to any other failure', () => {
    assert.equal(hintFor('buy rejected: Error(Contract, #306)'), '');
    assert.equal(hintFor('fetch failed'), '');
  });
});
