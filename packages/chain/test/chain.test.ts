import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  decimalToStroops,
  forNetwork,
  MAX_STROOPS,
  paymentAssetOf,
  stroopsToDecimal,
  TESTNET,
} from '../src/index.ts';

describe('forNetwork', () => {
  const known = { testnet: 'demo', local: 'sandbox' };

  it('is testnet when nothing is named', () => {
    for (const name of [undefined, '', '  ']) assert.equal(forNetwork(known, name), 'demo');
    assert.equal(forNetwork(known, 'local'), 'sandbox');
  });

  it('refuses a name it does not know instead of falling back to the demo', () => {
    assert.throws(() => forNetwork(known, 'mainnet'), /unknown network "mainnet".*testnet, local/);
    assert.throws(() => forNetwork(known, 'toString'), /unknown network/);
  });
});

describe('amounts', () => {
  it('print exactly, with the sign in front', () => {
    assert.equal(stroopsToDecimal(0n), '0.0000000');
    assert.equal(stroopsToDecimal(1_234_500_000n), '123.4500000');
    assert.equal(stroopsToDecimal(-1_234_567n), '-0.1234567');
  });

  it('read back what they print, up to the largest balance', () => {
    for (const stroops of [1n, 5_000_000n, 1_201_234_567n, MAX_STROOPS]) {
      assert.equal(decimalToStroops(stroopsToDecimal(stroops)), stroops);
    }
  });

  it('refuse anything that is not a plain decimal of at most seven places', () => {
    for (const text of ['', '1,5', '1.', '.5', '-1', '1e3', '0.12345678', '1 000']) {
      assert.equal(decimalToStroops(text), null, text);
    }
  });
});

describe('paymentAssetOf', () => {
  const contracts = { nativeSac: 'CNATIVE' };

  it('is native XLM for a record that names no asset', () => {
    assert.deepEqual(paymentAssetOf({ contracts }), {
      code: 'XLM',
      issuer: null,
      contractId: 'CNATIVE',
    });
  });

  it('is the recorded asset otherwise', () => {
    const paymentAsset = { code: 'USDC', issuer: 'GISSUER', contractId: 'CUSDC' };
    assert.equal(paymentAssetOf({ contracts, paymentAsset }), paymentAsset);
  });
});

describe('TESTNET', () => {
  it('names a record file and https endpoints only', () => {
    assert.equal(TESTNET.name, 'testnet');
    for (const url of [TESTNET.rpcUrl, TESTNET.horizonUrl, TESTNET.friendbotUrl]) {
      assert.equal(new URL(url).protocol, 'https:');
    }
  });
});
