import * as sale from '@sabai/bindings-asset-sale';
import * as exchange from '@sabai/bindings-exchange';
import * as registry from '@sabai/bindings-registry';
import * as rewards from '@sabai/bindings-rewards';
import * as shareToken from '@sabai/bindings-share-token';
import { describe, expect, it } from 'vitest';
import {
  amountToStroops,
  batchNotice,
  CONTRACT_ERRORS,
  clampAmount,
  declinedMessage,
  externalHref,
  formatAmount,
  formatBalance,
  formatBps,
  formatDate,
  formatDateTime,
  formatPayment,
  formatStroops,
  formatTime,
  ledgerTime,
  plural,
  shortAddress,
  stroopsToAmount,
  txErrorMessage,
} from './format';
import { SigningError } from './wallet/port';

describe('stroopsToAmount', () => {
  it.each([
    [0n, '0'],
    [1n, '0.0000001'],
    [1_234_567n, '0.1234567'],
    [10_000_000n, '1'],
    [1_000_000_000n, '100'],
    [1_205_000_000n, '120.5'],
    [10_000_001n, '1.0000001'],
    [123_456_789_012_345_678_901_234n, '12345678901234567.8901234'],
  ])('%d stroops -> %s', (stroops, xlm) => {
    expect(stroopsToAmount(stroops)).toBe(xlm);
  });

  it('keeps the sign in front of the whole number', () => {
    expect(stroopsToAmount(-1_234_567n)).toBe('-0.1234567');
    expect(stroopsToAmount(-1_205_000_000n)).toBe('-120.5');
    expect(stroopsToAmount(-10_000_000n)).toBe('-1');
  });
});

describe('amountToStroops', () => {
  it.each([
    ['1', 10_000_000n],
    ['120.5', 1_205_000_000n],
    ['0.0000001', 1n],
    ['  50  ', 500_000_000n],
    ['007', 70_000_000n],
    ['922337203685.4775807', 2n ** 63n - 1n],
  ])('%j -> %d', (input, stroops) => {
    expect(amountToStroops(input)).toBe(stroops);
  });

  it.each([
    ['', 'empty'],
    ['   ', 'blank'],
    ['0', 'zero'],
    ['0.0', 'zero with decimals'],
    ['0.0000000', 'zero at full precision'],
    ['-5', 'negative'],
    ['+5', 'explicit sign'],
    ['1.12345678', 'eight decimals'],
    ['120,5', 'comma decimal'],
    ['1,000', 'comma thousands'],
    ['1.', 'dangling point'],
    ['.5', 'missing whole part'],
    ['1e3', 'exponent'],
    ['1 000', 'inner space'],
    ['abc', 'not a number'],
    ['0x10', 'hex'],
    ['12345678901234567.8901234', 'more than any XLM balance can hold'],
  ])('rejects %j (%s)', (input) => {
    expect(amountToStroops(input)).toBeNull();
  });

  it('refuses an amount no XLM balance (an i64 of stroops) can hold', () => {
    const max = 2n ** 63n - 1n;
    expect(amountToStroops(stroopsToAmount(max))).toBe(max);
    expect(amountToStroops(stroopsToAmount(max + 1n))).toBeNull();
    // Inside i128, which the argument encoder would take, but never payable.
    expect(amountToStroops(stroopsToAmount(2n ** 127n - 1n))).toBeNull();
  });

  it('round-trips through stroopsToAmount', () => {
    for (const stroops of [1n, 9_999_999n, 10_000_000n, 1_205_000_000n, 987_654_321_987n]) {
      expect(amountToStroops(stroopsToAmount(stroops))).toBe(stroops);
    }
  });
});

describe('formatAmount / formatStroops', () => {
  it('groups thousands and leaves the fraction alone', () => {
    expect(formatAmount('100000')).toBe('100,000');
    expect(formatAmount('1234.5678')).toBe('1,234.5678');
    expect(formatAmount(999)).toBe('999');
    expect(formatAmount(1_000_000n)).toBe('1,000,000');
    expect(formatAmount('-100000')).toBe('-100,000');
  });

  it('formats stroops as grouped XLM', () => {
    expect(formatStroops(1_000_000_000_000n)).toBe('100,000');
    expect(formatStroops(12_345_678_900n)).toBe('1,234.56789');
    expect(formatPayment(12_345_678_900n)).toBe('1,234.56789 XLM');
  });
});

describe('formatBalance', () => {
  it.each([
    ['99.9960000', '99.99'],
    ['99.9999999', '99.99'],
    ['100.0000000', '100.00'],
    ['10000.0000000', '10,000.00'],
    ['0.0050000', '0.00'],
    ['1234567.8912345', '1,234,567.89'],
    ['7', '7.00'],
    ['007.5', '7.50'],
  ])('%j -> %j, never rounding up', (balance, shown) => {
    expect(formatBalance(balance)).toBe(shown);
  });

  it('does not show a balance just short of a price as that price', () => {
    // 99.996 XLM rounded to nearest is "100.00", beside a 100 XLM share.
    expect(formatBalance('99.9960000')).not.toBe('100.00');
  });

  it('shows anything that is not a plain decimal as it came', () => {
    expect(formatBalance('n/a')).toBe('n/a');
  });
});

describe('shortAddress', () => {
  it('keeps the first and last four characters', () => {
    expect(shortAddress('GDGDXKNKTBLG7Q6AXIVPXY7VAUB4BQDLQS7CPBKDRPJPDWFMQPD43B4D')).toBe(
      'GDGD…3B4D',
    );
  });
});

describe('formatBps', () => {
  it.each([
    [0, '0'],
    [200, '2'],
    [250, '2.5'],
    [125, '1.25'],
    [5, '0.05'],
    [10_000, '100'],
  ])('%d bps -> %s%%', (bps, text) => {
    expect(formatBps(bps)).toBe(text);
  });
});

describe('plural', () => {
  it('agrees with numbers and bigints alike', () => {
    expect(plural(1, 'share')).toBe('1 share');
    expect(plural(1n, 'share')).toBe('1 share');
    expect(plural(0, 'share')).toBe('0 shares');
    expect(plural(3n, 'order')).toBe('3 orders');
  });
});

describe('dates', () => {
  // Built from local fields, so the expectation holds in any time zone.
  const when = new Date(2026, 7, 4, 13, 59, 30);

  it('prints one style everywhere', () => {
    expect(formatDate(when)).toBe('04 Aug 2026');
    expect(formatDateTime(when)).toBe('04 Aug 2026, 13:59');
    expect(formatTime(when)).toBe('13:59');
  });

  it('reads the ISO strings RPC returns', () => {
    expect(formatDate(when.toISOString())).toBe('04 Aug 2026');
  });

  it('turns a ledger timestamp in seconds into a date', () => {
    expect(ledgerTime(1_785_000_000n).getTime()).toBe(1_785_000_000_000);
  });
});

describe('externalHref', () => {
  it.each([
    ['https://example.org/terms.pdf', 'https://example.org/terms.pdf'],
    ['  https://example.org/a b  ', 'https://example.org/a%20b'],
    [
      'ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi',
      'ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi',
    ],
  ])('links %j', (uri, href) => {
    expect(externalHref(uri)).toBe(href);
  });

  it.each([
    'javascript:alert(1)',
    'JavaScript:alert(1)',
    ' javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'http://example.org/terms.pdf',
    'file:///etc/passwd',
    'vbscript:msgbox(1)',
    '/relative/path',
    'not a uri',
    '',
  ])('refuses %j', (uri) => {
    expect(externalHref(uri)).toBeNull();
  });
});

describe('clampAmount', () => {
  it('holds what was dialled inside 1..max', () => {
    expect(clampAmount(5, 10)).toBe(5);
    expect(clampAmount(12, 10)).toBe(10);
    expect(clampAmount(0, 10)).toBe(1);
    expect(clampAmount(-3, 10)).toBe(1);
  });

  it('follows a maximum that shrank under the form', () => {
    // The user dialled 7, then someone else bought most of the inventory:
    // the form shows, quotes and signs for 2, not 7.
    expect(clampAmount(7, 2)).toBe(2);
  });

  it('is zero when there is nothing to choose from', () => {
    expect(clampAmount(1, 0)).toBe(0);
    expect(clampAmount(4, 0)).toBe(0);
  });
});

describe('txErrorMessage', () => {
  const simulationFailure = (code: number) =>
    new Error(
      `Simulation failed: HostError: Error(Contract, #${code})\n\nEvent log (newest first):`,
    );

  it.each(Object.keys(CONTRACT_ERRORS).map(Number))(
    'turns contract error #%d into its own sentence',
    (code) => {
      expect(txErrorMessage(simulationFailure(code))).toBe(CONTRACT_ERRORS[code]);
    },
  );

  it('has a sentence for every code the generated bindings declare', () => {
    const declared = [sale, exchange, registry, rewards, shareToken].flatMap((binding) => [
      ...Object.keys(binding.Errors),
      ...Object.keys(binding.AccessError),
    ]);
    expect(declared.length).toBeGreaterThan(0);
    for (const code of declared) {
      expect(CONTRACT_ERRORS[Number(code)], `contract error #${code}`).toEqual(expect.any(String));
    }
  });

  it('covers the codes added with the bounded order book and the rewards hook', () => {
    expect(txErrorMessage(simulationFailure(412))).toBe('The order book is full right now.');
    expect(txErrorMessage(simulationFailure(413))).toBe(
      'You already have the maximum number of open orders.',
    );
    expect(txErrorMessage(simulationFailure(211))).toBe(
      'The rewards distributor is already connected to this token.',
    );
    expect(txErrorMessage(simulationFailure(505))).toBe(
      'Income cannot be distributed until the share token is connected to the distributor.',
    );
  });

  it('lets a contract code win over the loose balance pattern', () => {
    const noisy = new Error(
      'Simulation failed: HostError: Error(Contract, #306)\n' +
        'Event log: ["transfer denied", "insufficient balance", "request rejected"]',
    );
    expect(txErrorMessage(noisy)).toBe(CONTRACT_ERRORS[306]);
  });

  it('reports a declined signature from the signing step', () => {
    expect(
      txErrorMessage(new SigningError('Freighter', 'The user rejected this request.', true)),
    ).toBe(declinedMessage('Freighter'));
  });

  it('does not read "rejected" or "declined" elsewhere as a declined signature', () => {
    for (const text of [
      'The contract rejected the call when it ran on-chain.',
      'The network rejected the resources this transaction declared. Try again.',
      'User declined access',
      'permission denied',
    ]) {
      expect(txErrorMessage(new Error(text))).toBe(text);
    }
  });

  it('reads an unknown contract code as a balance problem only when the text says so', () => {
    // #10 is the native asset contract's "balance is not sufficient", not one of ours.
    expect(
      txErrorMessage(new Error('HostError: Error(Contract, #10) balance is not sufficient')),
    ).toBe('Not enough testnet XLM to complete this transaction.');
    expect(txErrorMessage(new Error('HostError: Error(Contract, #77)'))).toBe(
      'HostError: Error(Contract, #77)',
    );
  });

  it('passes anything else through, truncated', () => {
    expect(txErrorMessage(new Error('RPC unreachable'))).toBe('RPC unreachable');
    const long = 'x'.repeat(500);
    const message = txErrorMessage(long);
    expect(message).toHaveLength(221);
    expect(message.endsWith('…')).toBe(true);
  });
});

describe('batchNotice', () => {
  it('is null for a complete batch', () => {
    expect(batchNotice({ truncated: false, undecoded: 0 })).toBeNull();
  });

  it('says what was left out, and how much', () => {
    expect(batchNotice({ truncated: true, undecoded: 0 })).toBe(
      'The oldest events in the window were left out to keep the read small.',
    );
    expect(batchNotice({ truncated: false, undecoded: 1 })).toBe(
      '1 event could not be read and is not listed.',
    );
    expect(batchNotice({ truncated: true, undecoded: 3 })).toBe(
      'The oldest events in the window were left out to keep the read small. 3 events could not be read and are not listed.',
    );
  });
});
