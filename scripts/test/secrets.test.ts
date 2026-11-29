/**
 * Where secrets may and may not go: the masking applied to everything the
 * scripts print, the environment the CLI is started with, and the loaders a
 * single-role script reads its one key through.
 *
 * Every key here is generated for the test; no `.env` is read.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Keypair } from '@stellar/stellar-sdk';
import {
  ADMIN_QUORUM,
  adminSignerFrom,
  cliEnvironment,
  keypairFrom,
  MASKED_SEED,
  maskSeeds,
  roleKeypairFrom,
} from '../lib.ts';

const NET = { rpcUrl: 'https://rpc.example', passphrase: 'Test SDF Network ; September 2015' };

describe('maskSeeds', () => {
  it('masks a seed standing on its own, wherever it is in the text', () => {
    const seed = Keypair.random().secret();
    for (const text of [
      seed,
      `--source-account ${seed}`,
      `Command failed: stellar contract deploy --source-account ${seed} -- --admin`,
      `{"secret":"${seed}"}`,
      `DEPLOYER_SECRET=${seed}\n`,
    ]) {
      const masked = maskSeeds(text, []);
      assert.ok(!masked.includes(seed), text);
      assert.ok(masked.includes(MASKED_SEED), text);
    }
  });

  it('masks a seed directly after an underscore, which `\\b` does not see as an edge', () => {
    const seed = Keypair.random().secret();
    const text = `ADMIN_SIGNER_1_${seed}`;
    assert.equal(maskSeeds(text, []), `ADMIN_SIGNER_1_${MASKED_SEED}`);
  });

  it('masks a loaded secret by value, even glued to other base32 text', () => {
    const seed = Keypair.random().secret();
    const glued = `XYZ${seed}ABC`;
    // Without the value, the shape alone has no edge to find here...
    assert.equal(maskSeeds(glued, []), glued);
    // ...and with it, the secret goes however it is surrounded.
    assert.equal(maskSeeds(glued, [seed]), `XYZ${MASKED_SEED}ABC`);
  });

  it('masks every secret that keypairFrom has loaded, without being told', () => {
    const seed = Keypair.random().secret();
    keypairFrom({ SOME_SECRET: seed }, 'SOME_SECRET');
    assert.equal(maskSeeds(`A${seed}B`), `A${MASKED_SEED}B`);
  });

  it('masks every occurrence, not only the first', () => {
    const seed = Keypair.random().secret();
    assert.equal(maskSeeds(`${seed} ${seed}`, [seed]), `${MASKED_SEED} ${MASKED_SEED}`);
  });

  it('leaves addresses, contract ids and hashes alone', () => {
    const address = Keypair.random().publicKey();
    const contract = 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM';
    const hash = 'ab'.repeat(32);
    const text = `${address} ${contract} ${hash}`;
    assert.equal(maskSeeds(text, []), text);
  });
});

describe('cliEnvironment', () => {
  it('passes the signing key in STELLAR_ACCOUNT, and no other secret', () => {
    const signer = Keypair.random();
    const env = cliEnvironment(
      {
        PATH: '/usr/bin',
        DEPLOYER_SECRET: Keypair.random().secret(),
        ADMIN_SIGNER_1_SECRET: Keypair.random().secret(),
        OPERATOR_PUBLIC: Keypair.random().publicKey(),
      },
      NET,
      signer,
    );
    assert.equal(env.STELLAR_ACCOUNT, signer.secret());
    assert.equal(env.PATH, '/usr/bin');
    assert.ok(env.OPERATOR_PUBLIC);
    assert.deepEqual(
      Object.keys(env).filter((name) => name.endsWith('_SECRET')),
      [],
    );
  });

  it('removes a STELLAR_ACCOUNT left in the shell when the command signs nothing', () => {
    const env = cliEnvironment({ STELLAR_ACCOUNT: Keypair.random().secret() }, NET);
    assert.equal(env.STELLAR_ACCOUNT, undefined);
  });

  it('points the CLI at the same network as the SDK, by URL and passphrase', () => {
    const env = cliEnvironment(
      { STELLAR_NETWORK: 'local', STELLAR_RPC_URL: 'http://elsewhere' },
      NET,
    );
    assert.equal(env.STELLAR_RPC_URL, NET.rpcUrl);
    assert.equal(env.STELLAR_NETWORK_PASSPHRASE, NET.passphrase);
    assert.equal(env.STELLAR_NETWORK, undefined);
  });
});

describe('roleKeypairFrom', () => {
  it('needs only the one key it is asked for', () => {
    const operator = Keypair.random();
    const loaded = roleKeypairFrom(
      { OPERATOR_SECRET: operator.secret() },
      'OPERATOR_SECRET',
      'OPERATOR_PUBLIC',
    );
    assert.equal(loaded.publicKey(), operator.publicKey());
  });

  it('refuses an address variable that is set to a different key', () => {
    assert.throws(
      () =>
        roleKeypairFrom(
          {
            OPERATOR_SECRET: Keypair.random().secret(),
            OPERATOR_PUBLIC: Keypair.random().publicKey(),
          },
          'OPERATOR_SECRET',
          'OPERATOR_PUBLIC',
        ),
      /OPERATOR_PUBLIC is not the address of OPERATOR_SECRET/,
    );
  });

  it('names the variable when the key is missing', () => {
    assert.throws(() => roleKeypairFrom({}, 'OPERATOR_SECRET'), /OPERATOR_SECRET is not set/);
  });
});

describe('adminSignerFrom', () => {
  it('reads the admin account and a quorum of signers, and nothing else', () => {
    const admin = Keypair.random().publicKey();
    const signers = Array.from({ length: ADMIN_QUORUM }, () => Keypair.random());
    const source: Record<string, string> = { ADMIN_PUBLIC: admin };
    signers.forEach((s, i) => {
      source[`ADMIN_SIGNER_${i + 1}_SECRET`] = s.secret();
    });
    const loaded = adminSignerFrom(source);
    assert.equal(loaded.adminPublic, admin);
    assert.deepEqual(
      loaded.quorum.map((k) => k.publicKey()),
      signers.map((s) => s.publicKey()),
    );
  });

  it('reports every missing variable at once, by name', () => {
    assert.throws(
      () => adminSignerFrom({}),
      (e: unknown) => {
        const message = e instanceof Error ? e.message : '';
        return (
          message.includes('ADMIN_PUBLIC is not set') &&
          message.includes('ADMIN_SIGNER_1_SECRET is not set') &&
          message.includes(`ADMIN_SIGNER_${ADMIN_QUORUM}_SECRET is not set`)
        );
      },
    );
  });
});
