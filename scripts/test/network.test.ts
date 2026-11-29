/** Network configuration and the retry helper. Offline: no request is made. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Asset, NetworkError, Networks, NotFoundError, type rpc } from '@stellar/stellar-sdk';
import { errorMessage, networkFrom, TESTNET, withRetry, withTimeout } from '../lib.ts';
import { isMissingAccount } from '../setup-multisig.ts';
import { networkProtocolVersion } from '../tx.ts';

const LOCAL = {
  STELLAR_NETWORK: 'local',
  STELLAR_RPC_URL: 'http://localhost:8000/rpc',
  STELLAR_NETWORK_PASSPHRASE: Networks.STANDALONE,
};

describe('networkFrom', () => {
  it('is the public testnet when nothing is set', () => {
    assert.deepEqual(networkFrom({}), TESTNET);
    assert.equal(TESTNET.rpcUrl, 'https://soroban-testnet.stellar.org');
    assert.equal(TESTNET.passphrase, 'Test SDF Network ; September 2015');
  });

  it('ignores blank variables', () => {
    assert.deepEqual(networkFrom({ STELLAR_RPC_URL: '', STELLAR_NETWORK: '  ' }), TESTNET);
  });

  it('can be pointed at a local network', () => {
    const local = networkFrom({
      ...LOCAL,
      STELLAR_HORIZON_URL: 'http://localhost:8000',
      STELLAR_FRIENDBOT_URL: 'http://localhost:8000/friendbot',
    });
    assert.equal(local.name, 'local');
    assert.equal(local.rpcUrl, 'http://localhost:8000/rpc');
    assert.equal(local.passphrase, Networks.STANDALONE);
    assert.equal(local.horizonUrl, 'http://localhost:8000');
    assert.equal(local.friendbotUrl, 'http://localhost:8000/friendbot');
  });

  it('refuses an RPC URL without a passphrase, and the reverse', () => {
    assert.throws(() => networkFrom({ STELLAR_RPC_URL: LOCAL.STELLAR_RPC_URL }), /set together/);
    assert.throws(
      () => networkFrom({ STELLAR_NETWORK_PASSPHRASE: Networks.STANDALONE }),
      /set together/,
    );
  });

  it('refuses to record another network under the name testnet', () => {
    const { STELLAR_NETWORK: _label, ...unnamed } = LOCAL;
    assert.throws(() => networkFrom(unnamed), /deployments\/testnet\.json would be overwritten/);
  });

  it('refuses the public network', () => {
    assert.throws(
      () =>
        networkFrom({
          STELLAR_NETWORK: 'mainnet',
          STELLAR_RPC_URL: 'https://rpc.example',
          STELLAR_NETWORK_PASSPHRASE: Networks.PUBLIC,
        }),
      /refuse to run against mainnet/,
    );
  });

  it('refuses a label that would not be a safe file name', () => {
    assert.throws(() => networkFrom({ ...LOCAL, STELLAR_NETWORK: '../etc' }), /lower-case label/);
  });

  it('refuses a value that is not a URL', () => {
    assert.throws(
      () => networkFrom({ ...LOCAL, STELLAR_RPC_URL: 'localhost:8000' }),
      /STELLAR_RPC_URL is not an http\(s\) URL/,
    );
  });

  it('derives the native asset contract the testnet deployment records', () => {
    // deploy computes this instead of asking the CLI; the value is the one in
    // deployments/testnet.json.
    assert.equal(
      Asset.native().contractId(TESTNET.passphrase),
      'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC',
    );
  });
});

describe('withRetry', () => {
  const waits: number[] = [];
  const sleep = async (ms: number) => {
    waits.push(ms);
  };

  it('returns the first success without waiting', async () => {
    waits.length = 0;
    assert.equal(await withRetry('read', async () => 7, { sleep }), 7);
    assert.deepEqual(waits, []);
  });

  it('retries with a doubling pause', async () => {
    waits.length = 0;
    let calls = 0;
    const result = await withRetry(
      'read',
      async () => {
        if (++calls < 4) throw new Error('ECONNRESET');
        return 'ok';
      },
      { sleep, baseDelayMs: 100 },
    );
    assert.equal(result, 'ok');
    assert.deepEqual(waits, [100, 200, 400]);
  });

  it('stops after the configured number of attempts and keeps the cause', async () => {
    waits.length = 0;
    let calls = 0;
    const cause = new Error('ECONNRESET');
    await assert.rejects(
      withRetry(
        'getTransaction',
        async () => {
          calls++;
          throw cause;
        },
        { sleep, attempts: 3 },
      ),
      (e: Error) => {
        assert.equal(e.message, 'getTransaction failed after 3 attempts: ECONNRESET');
        assert.equal(e.cause, cause);
        return true;
      },
    );
    assert.equal(calls, 3);
    assert.equal(waits.length, 2);
  });

  it('does not retry a failure marked as permanent', async () => {
    let calls = 0;
    const permanent = new Error('Account not found: G...');
    await assert.rejects(
      withRetry(
        'getAccount',
        async () => {
          calls++;
          throw permanent;
        },
        { sleep, retryable: () => false },
      ),
      (e: unknown) => e === permanent,
    );
    assert.equal(calls, 1);
  });

  it('gives up on a try that hangs', async () => {
    waits.length = 0;
    const never = new Promise<never>(() => {});
    await assert.rejects(
      withRetry('simulate', () => never, { sleep, attempts: 2, timeoutMs: 5 }),
      /simulate failed after 2 attempts: simulate timed out after 5 ms/,
    );
  });
});

describe('withTimeout', () => {
  it('passes a prompt result through', async () => {
    assert.equal(await withTimeout('read', Promise.resolve(1), 1000), 1);
  });
});

describe('errorMessage', () => {
  it('reads an Error', () => {
    assert.equal(errorMessage(new Error('boom')), 'boom');
  });

  it('reads the bare JSON-RPC error object the SDK rejects with', () => {
    assert.equal(
      errorMessage({ code: -32602, message: 'invalid parameters' }),
      'invalid parameters (RPC error -32602)',
    );
  });

  it('falls back to a string', () => {
    assert.equal(errorMessage('plain'), 'plain');
    assert.equal(errorMessage(undefined), 'undefined');
  });
});

describe('isMissingAccount (setup-multisig)', () => {
  it('is a Horizon 404, and only that', () => {
    assert.equal(isMissingAccount(new NotFoundError('Not Found', { status: 404 })), true);
    assert.equal(isMissingAccount({ response: { status: 404 } }), true);
  });

  it('is not a rate limit, an outage or a connection that never answered', () => {
    for (const status of [429, 500, 503]) {
      assert.equal(isMissingAccount(new NetworkError('Horizon trouble', { status })), false);
    }
    assert.equal(isMissingAccount(new Error('fetch failed')), false);
    assert.equal(isMissingAccount(undefined), false);
  });
});

describe('networkProtocolVersion', () => {
  const versionInfo = (protocolVersion: number): rpc.Api.GetVersionInfoResponse => ({
    version: '23.0.0',
    commitHash: 'c0ffee',
    buildTimestamp: '2026-11-29T00:00:00Z',
    captiveCoreVersion: 'stellar-core 23.0.0',
    protocolVersion,
    commit_hash: 'c0ffee',
    build_timestamp: '2026-11-29T00:00:00Z',
    captive_core_version: 'stellar-core 23.0.0',
    protocol_version: protocolVersion,
  });
  const noWait = { sleep: async () => {} };

  it('is the version the network reports', async () => {
    const rpcServer = { getVersionInfo: async () => versionInfo(30) };
    assert.equal(await networkProtocolVersion(rpcServer, noWait), 30);
  });

  it('throws when the read fails, rather than return a stand-in', async () => {
    let calls = 0;
    const rpcServer = {
      getVersionInfo: async (): Promise<rpc.Api.GetVersionInfoResponse> => {
        calls++;
        throw new Error('ECONNRESET');
      },
    };
    await assert.rejects(networkProtocolVersion(rpcServer, noWait), /ECONNRESET/);
    assert.equal(calls, 4);
  });

  it('refuses a version that is not one', async () => {
    for (const reported of [0, -1, 30.5]) {
      const rpcServer = { getVersionInfo: async () => versionInfo(reported) };
      await assert.rejects(networkProtocolVersion(rpcServer, noWait), /which is not one/);
    }
  });
});
