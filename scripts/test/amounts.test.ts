/**
 * Amounts: XLM typed on a command line, stroops printed back, share counts,
 * and how `seed-demo` splits a number of shares across its wallets.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { formatXlm, parseCount, parseXlm, SHARE_PRICE_STROOPS, STROOPS_PER_XLM } from '../lib.ts';
import { maxSharesPerWallet, planFor } from '../seed-demo.ts';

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

describe('maxSharesPerWallet (seed-demo)', () => {
  const xlm = (n: bigint): bigint => n * STROOPS_PER_XLM;

  it('is eighty at the price the sale is deployed with', () => {
    assert.equal(SHARE_PRICE_STROOPS, xlm(100n));
    assert.equal(maxSharesPerWallet(SHARE_PRICE_STROOPS), 80n);
  });

  it('follows the live price, so a repriced sale is not overspent', () => {
    assert.equal(maxSharesPerWallet(xlm(120n)), 66n);
    assert.ok(maxSharesPerWallet(xlm(120n)) * xlm(120n) <= xlm(8_000n));
    assert.equal(maxSharesPerWallet(xlm(50n)), 160n);
    assert.equal(maxSharesPerWallet(xlm(8_000n)), 1n);
  });

  it('refuses a price no funded wallet can pay, before any wallet exists', () => {
    assert.throws(() => maxSharesPerWallet(xlm(8_000n) + 1n), /cannot afford one/);
    assert.throws(() => maxSharesPerWallet(0n), /not a price/);
  });
});

describe('planFor (seed-demo)', () => {
  const sum = (plan: bigint[]): bigint => plan.reduce((a, b) => a + b, 0n);

  it('buys exactly the shares asked for, with every wallet holding one to eighty', () => {
    for (let wanted = 1n; wanted <= 1000n; wanted++) {
      const plan = planFor(wanted, 80n);
      assert.equal(sum(plan), wanted, `wanted ${wanted}`);
      for (const shares of plan) assert.ok(shares >= 1n && shares <= 80n, `wanted ${wanted}`);
      assert.ok(plan.length <= 14, `wanted ${wanted}`);
    }
  });

  it('never gives a wallet more than the cap it is handed', () => {
    for (const cap of [1n, 7n, 66n]) {
      for (const wanted of [14n, 100n, 680n, 1000n]) {
        const plan = planFor(wanted, cap);
        assert.ok(
          plan.every((shares) => shares >= 1n && shares <= cap),
          `cap ${cap}, wanted ${wanted}`,
        );
        assert.equal(sum(plan), wanted < 14n * cap ? wanted : 14n * cap);
      }
    }
  });

  it('uses fewer wallets than the shape when there are fewer shares than wallets', () => {
    assert.deepEqual(planFor(5n, 80n), [1n, 1n, 1n, 1n, 1n]);
  });

  it('keeps the shape: the largest holders stay the largest', () => {
    const plan = planFor(680n, 80n);
    assert.equal(plan.length, 14);
    assert.equal(plan[0], 80n);
    assert.ok((plan[0] ?? 0n) >= (plan[13] ?? 0n));
  });

  it('stops at what the wallets can afford rather than overfill one', () => {
    const plan = planFor(5000n, 80n);
    assert.equal(sum(plan), 14n * 80n);
    assert.ok(plan.every((shares) => shares === 80n));
  });

  it('plans nothing for nothing', () => {
    assert.deepEqual(planFor(0n, 80n), []);
    assert.deepEqual(planFor(-3n, 80n), []);
  });
});
