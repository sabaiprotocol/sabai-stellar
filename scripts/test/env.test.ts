/**
 * How the scripts read keys from the environment.
 *
 * Everything here runs against plain objects: no `.env` is read, and no key
 * that exists anywhere outside this process is involved.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Keypair } from '@stellar/stellar-sdk';
import {
  ADMIN_SIGNER_COUNT,
  type EnvSource,
  envFrom,
  envValue,
  keypairFrom,
  publicKeyFrom,
  upsertEnvText,
} from '../lib.ts';

/** A complete, self-consistent environment made of throwaway keys. */
function completeEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const role of ['DEPLOYER', 'ADMIN', 'OPERATOR', 'TREASURY', 'KYC_PROVIDER']) {
    const keypair = Keypair.random();
    env[`${role}_SECRET`] = keypair.secret();
    env[`${role}_PUBLIC`] = keypair.publicKey();
  }
  for (let i = 1; i <= ADMIN_SIGNER_COUNT; i++) {
    env[`ADMIN_SIGNER_${i}_SECRET`] = Keypair.random().secret();
  }
  return env;
}

/** What `envFrom` throws for this source, as text. */
function problemsOf(source: EnvSource): string {
  try {
    envFrom(source);
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
  assert.fail('envFrom accepted an environment it should have refused');
}

describe('envValue', () => {
  it('reads a set variable, trimmed', () => {
    assert.equal(envValue({ A: '  value \r' }, 'A'), 'value');
  });

  it('treats unset and blank as not set', () => {
    assert.equal(envValue({}, 'A'), undefined);
    assert.equal(envValue({ A: '' }, 'A'), undefined);
    assert.equal(envValue({ A: '   ' }, 'A'), undefined);
  });

  it('treats the template placeholders as not set', () => {
    for (const placeholder of ['S...', 'G...', 'S…', 'G…']) {
      assert.equal(envValue({ A: placeholder }, 'A'), undefined, placeholder);
    }
  });

  it('does not mistake a real key for a placeholder', () => {
    const keypair = Keypair.random();
    assert.equal(envValue({ A: keypair.secret() }, 'A'), keypair.secret());
    assert.equal(envValue({ A: keypair.publicKey() }, 'A'), keypair.publicKey());
  });
});

describe('keypairFrom and publicKeyFrom', () => {
  it('load a valid key', () => {
    const keypair = Keypair.random();
    assert.equal(keypairFrom({ K: keypair.secret() }, 'K').publicKey(), keypair.publicKey());
    assert.equal(publicKeyFrom({ K: keypair.publicKey() }, 'K'), keypair.publicKey());
  });

  it('name the variable when it is missing or a placeholder', () => {
    assert.throws(() => keypairFrom({}, 'ADMIN_SECRET'), /^Error: ADMIN_SECRET is not set$/);
    assert.throws(
      () => keypairFrom({ ADMIN_SECRET: 'S...' }, 'ADMIN_SECRET'),
      /^Error: ADMIN_SECRET is not set$/,
    );
    assert.throws(
      () => publicKeyFrom({ ADMIN_PUBLIC: 'G...' }, 'ADMIN_PUBLIC'),
      /^Error: ADMIN_PUBLIC is not set$/,
    );
  });

  it('name the variable, and never the value, when it is malformed', () => {
    // One character short of a real seed: most of a secret, which is exactly
    // what must not be echoed.
    const broken = Keypair.random().secret().slice(0, -1);
    assert.throws(
      () => keypairFrom({ OPERATOR_SECRET: broken }, 'OPERATOR_SECRET'),
      (e: Error) => {
        assert.match(e.message, /^OPERATOR_SECRET is not a valid Stellar secret seed/);
        assert.ok(!e.message.includes(broken), 'the message contains the value');
        assert.ok(!e.message.includes(broken.slice(0, 12)), 'the message contains part of it');
        return true;
      },
    );
    assert.throws(
      () => publicKeyFrom({ OPERATOR_PUBLIC: 'GNOTANADDRESS' }, 'OPERATOR_PUBLIC'),
      (e: Error) => {
        assert.match(e.message, /^OPERATOR_PUBLIC is not a valid Stellar address/);
        assert.ok(!e.message.includes('GNOTANADDRESS'));
        return true;
      },
    );
  });

  it('refuse a secret where an address belongs, and the reverse', () => {
    const keypair = Keypair.random();
    assert.throws(
      () => publicKeyFrom({ K: keypair.secret() }, 'K'),
      /K is not a valid Stellar address/,
    );
    assert.throws(
      () => keypairFrom({ K: keypair.publicKey() }, 'K'),
      /K is not a valid Stellar secret/,
    );
  });
});

describe('envFrom', () => {
  it('accepts a complete environment', () => {
    const source = completeEnv();
    const env = envFrom(source);
    assert.equal(env.deployerPublic, source.DEPLOYER_PUBLIC);
    assert.equal(env.adminSignerSecrets.length, ADMIN_SIGNER_COUNT);
    assert.equal(env.kycProviderPublic, source.KYC_PROVIDER_PUBLIC);
    assert.equal(env.kycProviderSecret, source.KYC_PROVIDER_SECRET);
  });

  it('lets the KYC provider fall back to the deployer when neither variable is set', () => {
    const source = completeEnv();
    delete source.KYC_PROVIDER_SECRET;
    delete source.KYC_PROVIDER_PUBLIC;
    const env = envFrom(source);
    assert.equal(env.kycProviderPublic, source.DEPLOYER_PUBLIC);
    assert.equal(env.kycProviderSecret, null);
  });

  it('reports every problem at once, each by variable name', () => {
    const source = completeEnv();
    const secrets = Object.entries(source)
      .filter(([name]) => name.endsWith('_SECRET'))
      .map(([, value]) => value);
    source.DEPLOYER_SECRET = 'S...';
    source.ADMIN_SIGNER_2_SECRET = 'not-a-seed';
    delete source.TREASURY_PUBLIC;

    const message = problemsOf(source);
    assert.match(message, /DEPLOYER_SECRET is not set/);
    assert.match(message, /ADMIN_SIGNER_2_SECRET is not a valid Stellar secret seed/);
    assert.match(message, /TREASURY_PUBLIC is not set/);
    assert.ok(!message.includes('not-a-seed'), 'the message contains a malformed value');
    for (const secret of secrets) assert.ok(!message.includes(secret), 'the message has a secret');
  });

  it('refuses a secret and an address that are not the same key', () => {
    const source = completeEnv();
    source.OPERATOR_PUBLIC = Keypair.random().publicKey();
    assert.match(problemsOf(source), /OPERATOR_PUBLIC is not the address of OPERATOR_SECRET/);
  });

  it('refuses a KYC provider secret that would be shadowed by the deployer fallback', () => {
    const source = completeEnv();
    delete source.KYC_PROVIDER_PUBLIC;
    assert.match(problemsOf(source), /KYC_PROVIDER_SECRET is set without KYC_PROVIDER_PUBLIC/);
  });

  it('refuses the shipped template as it stands', () => {
    // What a reviewer gets from `cp .env.example .env` before running
    // `setup-multisig`: a clear list, not a base32 decoder error.
    const blank = Object.fromEntries(Object.keys(completeEnv()).map((name) => [name, '']));
    const message = problemsOf(blank);
    assert.match(message, /npm run setup-multisig/);
    assert.match(message, /DEPLOYER_SECRET is not set/);
    assert.match(message, /ADMIN_SIGNER_3_SECRET is not set/);
    assert.ok(!/KYC_PROVIDER/.test(message), 'the optional role is reported as missing');
  });
});

describe('upsertEnvText', () => {
  it('fills a blank assignment in where it stands', () => {
    const text = '# admin\nADMIN_SECRET=\nADMIN_PUBLIC=\n# end\n';
    assert.equal(
      upsertEnvText(text, [
        ['ADMIN_SECRET', 'SAAA'],
        ['ADMIN_PUBLIC', 'GAAA'],
      ]),
      '# admin\nADMIN_SECRET=SAAA\nADMIN_PUBLIC=GAAA\n# end\n',
    );
  });

  it('replaces a placeholder', () => {
    assert.equal(upsertEnvText('A=S...\n', [['A', 'SAAA']]), 'A=SAAA\n');
  });

  it('appends a variable the file does not mention', () => {
    assert.equal(upsertEnvText('A=1\n', [['B', '2']]), 'A=1\nB=2\n');
    assert.equal(upsertEnvText('A=1', [['B', '2']]), 'A=1\nB=2\n');
    assert.equal(upsertEnvText('', [['B', '2']]), 'B=2\n');
  });

  it('edits the last assignment of a name, the one dotenv reads', () => {
    assert.equal(upsertEnvText('A=old\nA=\n', [['A', 'new']]), 'A=old\nA=new\n');
  });

  it('leaves comments and similarly named variables alone', () => {
    const text = '# A=commented\nAA=keep\nA_B=keep\n';
    assert.equal(upsertEnvText(text, [['A', '1']]), `${text}A=1\n`);
  });
});
