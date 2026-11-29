/**
 * Amounts: XLM typed on a command line, stroops printed back, and share counts.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { formatXlm, parseCount, parseXlm, STROOPS_PER_XLM } from '../lib.ts';

describe('parseXlm', () => {
  it('reads whole and fractional XLM exactly, in stroops', () => {
    assert.equal(parseXlm('x', '25'), 25n * STROOPS_PER_XLM);
    assert.equal(parseXlm('x', '0.5'), 5_000_000n);
    assert.equal(parseXlm('x', '0.0000001'), 1n);
    assert.equal(parseXlm('x', '120.1234567'), 1_201_234_567n);
    assert.equal(parseXlm('x', ' 7 '), 7n * STROOPS_PER_XLM);
  });

  it('refuses what is not a plain decimal, naming the argument', () => {
    for (const raw of ['', 'abc', '1e3', '-5', '+5', '1,5', '1.', '.5', '0x10', '1.12345678']) {
      assert.throws(() => parseXlm('set-price', raw), /^Error: set-price needs an amount in XLM/);
    }
    assert.throws(() => parseXlm('set-price', undefined), /set-price needs an amount in XLM/);
  });

  it('refuses zero, and more than the network can hold', () => {
    assert.throws(() => parseXlm('deposit-round', '0'), /above zero/);
    assert.throws(() => parseXlm('deposit-round', '0.0000000'), /above zero/);
    assert.throws(
      () => parseXlm('deposit-round', '922337203685.4775808'),
      /more XLM than can exist/,
    );
    assert.equal(parseXlm('deposit-round', '922337203685.4775807'), 2n ** 63n - 1n);
  });
});

describe('formatXlm', () => {
  it('prints stroops as XLM with all seven decimals', () => {
    assert.equal(formatXlm(0n), '0.0000000');
    assert.equal(formatXlm(1n), '0.0000001');
    assert.equal(formatXlm(1_234_500_000n), '123.4500000');
    assert.equal(formatXlm(-15_000_000n), '-1.5000000');
  });

  it('is exact where a float is not', () => {
    const large = 2n ** 62n + 1n;
    assert.equal(parseXlm('x', formatXlm(large)), large);
  });

  it('round-trips with parseXlm', () => {
    for (const stroops of [1n, 9_999_999n, 10_000_000n, 1_201_234_567n]) {
      assert.equal(parseXlm('x', formatXlm(stroops)), stroops);
    }
  });
});

describe('parseCount', () => {
  it('reads a whole number in range', () => {
    assert.equal(parseCount('n', '0', 0n, 10n), 0n);
    assert.equal(parseCount('n', '10', 0n, 10n), 10n);
  });

  it('refuses anything else before it reaches BigInt', () => {
    for (const raw of ['', 'ten', '1.5', '-1', '1e2']) {
      assert.throws(() => parseCount('seed-demo', raw, 0n, 10n), /seed-demo needs a whole number/);
    }
    assert.throws(() => parseCount('seed-demo', '11', 0n, 10n), /between 0 and 10/);
  });
});
