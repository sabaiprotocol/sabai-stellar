import { Address, Contract, Keypair, nativeToScVal, type rpc, xdr } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';
import { DEPLOYMENT } from '@/config/deployment';
import {
  activityOf,
  allFilters,
  batchNotice,
  buyFilters,
  type ContractEvent,
  decodeContractEvent,
  decodeRawActivity,
  EventDecodeError,
  type EventSource,
  fetchActivity,
  fetchAllActivity,
  fetchRecentBuys,
  LOOKBACK_LEDGERS,
  ledgerOfCursor,
  MAX_EVENTS,
  MAX_REQUESTS,
  PAGE_LIMIT,
  readEvents,
  retainedRange,
  walletFilters,
} from './events';

const { assetSale: SALE, exchange: EXCHANGE, rewards: REWARDS } = DEPLOYMENT.contracts;

const ALICE = Keypair.random().publicKey();
const BOB = Keypair.random().publicKey();
const CAROL = Keypair.random().publicKey();

const sym = (name: string) => xdr.ScVal.scvSymbol(name);
const addr = (address: string) => Address.fromString(address).toScVal();
const i128 = (value: bigint) => nativeToScVal(value, { type: 'i128' });
const u64 = (value: bigint) => nativeToScVal(value, { type: 'u64' });
const vec = (...values: xdr.ScVal[]) => xdr.ScVal.scvVec(values);

/** toid-style id for the n-th event of a ledger, as RPC prints it. */
function eventId(ledger: number, index = 0): string {
  return `${(BigInt(ledger) << 32n).toString().padStart(19, '0')}-${String(index).padStart(10, '0')}`;
}

let nextLedger = 1_000;

/** An event as `rpc.Server.getEvents` hands it over, built with the SDK. */
function event(
  contractId: string,
  topic: xdr.ScVal[],
  value: xdr.ScVal,
  ledger = nextLedger++,
): rpc.Api.EventResponse {
  return {
    id: eventId(ledger),
    type: 'contract',
    ledger,
    ledgerClosedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, ledger)).toISOString(),
    transactionIndex: 0,
    operationIndex: 0,
    inSuccessfulContractCall: true,
    txHash: ledger.toString(16).padStart(64, '0'),
    contractId: new Contract(contractId),
    topic,
    value,
  };
}

const buy = (buyer: string, amount: bigint, cost: bigint, commission: bigint) =>
  event(SALE, [sym('buy'), addr(buyer)], vec(i128(amount), i128(cost), i128(commission)));
const sell = (seller: string, amount: bigint, payout: bigint) =>
  event(SALE, [sym('sell'), addr(seller)], vec(i128(amount), i128(payout)));
const claim = (user: string, amount: bigint) =>
  event(REWARDS, [sym('claim'), addr(user)], vec(i128(amount)));
const orderAdded = (seller: string, id: bigint, amount: bigint, rate: bigint) =>
  event(EXCHANGE, [sym('order_added'), addr(seller)], vec(u64(id), i128(amount), i128(rate)));
const orderSwap = (
  buyer: string,
  seller: string,
  id: bigint,
  amount: bigint,
  cost: bigint,
  payout: bigint,
) =>
  event(
    EXCHANGE,
    [sym('order_swap'), addr(buyer), addr(seller)],
    vec(u64(id), i128(amount), i128(cost), i128(payout)),
  );
const orderClosed = (seller: string, id: bigint, byAdmin: boolean) =>
  event(EXCHANGE, [sym('order_closed'), addr(seller)], vec(u64(id), xdr.ScVal.scvBool(byAdmin)));

function decoded(events: rpc.Api.EventResponse[]): ContractEvent[] {
  return events.map((e) => {
    const value = decodeContractEvent(e);
    if (value === null) throw new Error(`fixture ${e.id} is not a modelled event`);
    return value;
  });
}

/** Does an RPC topic filter match this event? Same length, segment by segment. */
function matches(filters: rpc.Api.EventFilter[], e: rpc.Api.EventResponse): boolean {
  const contract = e.contractId?.contractId();
  const topics = e.topic.map((t) => t.toXDR('base64'));
  return filters.some(
    (f) =>
      (f.contractIds === undefined ||
        (contract !== undefined && f.contractIds.includes(contract))) &&
      (f.topics === undefined ||
        f.topics.some(
          (segments) =>
            segments.length === topics.length &&
            segments.every((segment, i) => segment === '*' || segment === topics[i]),
        )),
  );
}

describe('decodeContractEvent', () => {
  it('names the fields of every event the app reads', () => {
    expect(decodeContractEvent(buy(ALICE, 3n, 300n, 6n))).toMatchObject({
      name: 'buy',
      contractId: SALE,
      buyer: ALICE,
      amount: 3n,
      cost: 300n,
      commission: 6n,
    });
    expect(decodeContractEvent(sell(ALICE, 2n, 190n))).toMatchObject({
      name: 'sell',
      seller: ALICE,
      amount: 2n,
      payout: 190n,
    });
    expect(decodeContractEvent(claim(ALICE, 55n))).toMatchObject({
      name: 'claim',
      contractId: REWARDS,
      user: ALICE,
      amount: 55n,
    });
    expect(decodeContractEvent(orderAdded(ALICE, 7n, 10n, 120n))).toMatchObject({
      name: 'order_added',
      contractId: EXCHANGE,
      seller: ALICE,
      orderId: 7n,
      amount: 10n,
      rate: 120n,
    });
    expect(decodeContractEvent(orderSwap(BOB, ALICE, 7n, 4n, 480n, 470n))).toMatchObject({
      name: 'order_swap',
      buyer: BOB,
      seller: ALICE,
      orderId: 7n,
      amount: 4n,
      cost: 480n,
      payout: 470n,
    });
    expect(decodeContractEvent(orderClosed(ALICE, 7n, true))).toMatchObject({
      name: 'order_closed',
      seller: ALICE,
      orderId: 7n,
      byAdmin: true,
    });
  });

  it('carries the event id, transaction and close time through', () => {
    const e = buy(ALICE, 1n, 100n, 2n);
    expect(decodeContractEvent(e)).toMatchObject({
      id: e.id,
      txHash: e.txHash,
      closedAt: e.ledgerClosedAt,
    });
  });

  it('returns null for an event it has no use for', () => {
    const e = event(SALE, [sym('availability_changed')], xdr.ScVal.scvBool(false));
    expect(decodeContractEvent(e)).toBeNull();
  });

  it('tolerates a field appended by a later contract version', () => {
    const e = event(SALE, [sym('sell'), addr(ALICE)], vec(i128(2n), i128(190n), i128(1n)));
    expect(decodeContractEvent(e)).toMatchObject({ amount: 2n, payout: 190n });
  });

  it.each([
    ['too few data fields', event(SALE, [sym('buy'), addr(ALICE)], vec(i128(1n), i128(100n)))],
    ['data that is not a vec', event(SALE, [sym('buy'), addr(ALICE)], i128(1n))],
    ['a missing topic', event(SALE, [sym('buy')], vec(i128(1n), i128(100n), i128(2n)))],
    [
      'an amount of the wrong type',
      event(SALE, [sym('sell'), addr(ALICE)], vec(xdr.ScVal.scvBool(true), i128(1n))),
    ],
    [
      'a flag of the wrong type',
      event(EXCHANGE, [sym('order_closed'), addr(ALICE)], vec(u64(1n), i128(1n))),
    ],
    ['a name that is not a symbol', event(SALE, [i128(1n), addr(ALICE)], vec())],
    ['no topics at all', event(SALE, [], vec())],
  ])('refuses %s', (_, e) => {
    expect(() => decodeContractEvent(e)).toThrow(EventDecodeError);
  });

  it('refuses an event with no contract id', () => {
    const { contractId: _dropped, ...e } = buy(ALICE, 1n, 100n, 2n);
    expect(() => decodeContractEvent(e)).toThrow(EventDecodeError);
  });
});

describe('decodeRawActivity', () => {
  it('keeps the emitting contract, so the two availability_changed events differ', () => {
    const fromSale = decodeRawActivity(
      event(SALE, [sym('availability_changed')], xdr.ScVal.scvBool(false)),
    );
    const fromExchange = decodeRawActivity(
      event(EXCHANGE, [sym('availability_changed')], xdr.ScVal.scvBool(true)),
    );
    expect(fromSale).toMatchObject({ name: 'availability_changed', contractId: SALE });
    expect(fromSale.data).toEqual(['false']);
    expect(fromExchange).toMatchObject({ name: 'availability_changed', contractId: EXCHANGE });
    expect(fromExchange.data).toEqual(['true']);
  });

  it('prints actors and data fields, payments in XLM and counts as they are', () => {
    const raw = decodeRawActivity(orderSwap(BOB, ALICE, 7n, 4n, 4_800_000_000n, 4_704_000_000n));
    expect(raw.actors).toEqual([BOB, ALICE]);
    // order id, shares, cost, payout
    expect(raw.data).toEqual(['7', '4', '480 XLM', '470.4 XLM']);
    expect(raw.inUnits).toBe(true);
  });

  it('prints the money in every event the three contracts publish as XLM', () => {
    const printed = (e: rpc.Api.EventResponse) => decodeRawActivity(e).data;
    expect(printed(buy(ALICE, 3n, 3_000_000_000n, 60_000_000n))).toEqual(['3', '300 XLM', '6 XLM']);
    expect(printed(sell(ALICE, 2n, 1_900_000_000n))).toEqual(['2', '190 XLM']);
    expect(printed(claim(ALICE, 5_500_000n))).toEqual(['0.55 XLM']);
    expect(printed(orderAdded(ALICE, 9n, 10n, 1_200_000_000n))).toEqual(['9', '10', '120 XLM']);
    expect(printed(orderClosed(ALICE, 9n, true))).toEqual(['9', 'true']);
    expect(
      printed(event(SALE, [sym('price_changed')], vec(i128(1_000_000_000n), i128(1_200_000_000n)))),
    ).toEqual(['100 XLM', '120 XLM']);
    expect(
      printed(event(SALE, [sym('buyback_funded')], vec(addr(BOB), i128(5_000_000_000n)))),
    ).toEqual([BOB, '500 XLM']);
    expect(printed(event(SALE, [sym('shares_withdrawn'), addr(BOB)], i128(40n)))).toEqual(['40']);
    expect(printed(event(REWARDS, [sym('deposit'), addr(BOB)], vec(i128(500_000_000n))))).toEqual([
      '50 XLM',
    ]);
    expect(
      printed(event(REWARDS, [sym('settled'), addr(BOB)], vec(i128(12n), i128(30_000_000n)))),
    ).toEqual(['12', '3 XLM']);
  });

  it('prints an event it does not know as it came, and says so', () => {
    const raw = decodeRawActivity(
      event(SALE, [sym('something_new')], vec(i128(1_000_000_000n), i128(3n))),
    );
    expect(raw.data).toEqual(['1000000000', '3']);
    expect(raw.inUnits).toBe(false);
    // A name that happens to be an Object.prototype key is still unknown.
    expect(decodeRawActivity(event(SALE, [sym('constructor')], vec(i128(1n)))).inUnits).toBe(false);
  });

  it('prints a hash as hex rather than as characters', () => {
    const hash = new Uint8Array(32).fill(0xab);
    const raw = decodeRawActivity(
      event(SALE, [sym('upgraded'), xdr.ScVal.scvBytes(Buffer.from(hash))], xdr.ScVal.scvVoid()),
    );
    expect(raw.actors).toEqual(['ab'.repeat(32)]);
  });

  it('prints an event without data as an empty list', () => {
    const raw = decodeRawActivity(event(SALE, [sym('ping')], xdr.ScVal.scvVoid()));
    expect(raw.data).toEqual([]);
    expect(raw.actors).toEqual([]);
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

describe('filters', () => {
  const mine = [
    buy(ALICE, 1n, 100n, 2n),
    sell(ALICE, 1n, 95n),
    claim(ALICE, 5n),
    orderAdded(ALICE, 1n, 5n, 120n),
    orderClosed(ALICE, 1n, false),
    orderSwap(ALICE, BOB, 2n, 1n, 120n, 118n),
    orderSwap(BOB, ALICE, 1n, 1n, 120n, 118n),
  ];
  const others = [
    buy(BOB, 1n, 100n, 2n),
    sell(BOB, 1n, 95n),
    claim(BOB, 5n),
    orderAdded(BOB, 2n, 5n, 120n),
    orderClosed(BOB, 2n, false),
    orderSwap(BOB, CAROL, 3n, 1n, 120n, 118n),
    event(SALE, [sym('availability_changed')], xdr.ScVal.scvBool(false)),
  ];

  it('the wallet filter matches every event naming the wallet', () => {
    for (const e of mine) expect(matches(walletFilters(ALICE), e), e.id).toBe(true);
  });

  it('the wallet filter matches nothing else', () => {
    for (const e of others) expect(matches(walletFilters(ALICE), e), e.id).toBe(false);
  });

  it('does not match an event of the right shape from another contract', () => {
    const spoof = event(REWARDS, [sym('buy'), addr(ALICE)], vec(i128(1n), i128(1n), i128(0n)));
    expect(matches(walletFilters(ALICE), spoof)).toBe(false);
    expect(matches(buyFilters(), spoof)).toBe(false);
  });

  it('stays inside what one getEvents request accepts', () => {
    const filters = walletFilters(ALICE);
    expect(filters.length).toBeLessThanOrEqual(5);
    for (const f of filters) {
      expect(f.contractIds?.length).toBeLessThanOrEqual(5);
      expect(f.topics?.length).toBeLessThanOrEqual(5);
    }
  });

  it('the buy filter matches purchases by anyone and only purchases', () => {
    expect(matches(buyFilters(), buy(ALICE, 1n, 100n, 2n))).toBe(true);
    expect(matches(buyFilters(), buy(BOB, 1n, 100n, 2n))).toBe(true);
    expect(matches(buyFilters(), sell(ALICE, 1n, 95n))).toBe(false);
  });

  it('the admin filter takes everything from the three money contracts', () => {
    for (const e of [...mine, ...others]) expect(matches(allFilters(), e)).toBe(true);
    const registryEvent = event(DEPLOYMENT.contracts.registry, [sym('registered')], addr(ALICE));
    expect(matches(allFilters(), registryEvent)).toBe(false);
  });
});

describe('activityOf', () => {
  it('reads a swap from both sides with the right amount of money', () => {
    const swap = orderSwap(BOB, ALICE, 7n, 4n, 480n, 470n);
    const [asSeller] = activityOf(ALICE, decoded([swap]));
    const [asBuyer] = activityOf(BOB, decoded([swap]));
    expect(asSeller).toMatchObject({
      kind: 'p2p-sell',
      amount: 4n,
      stroops: 470n,
      counterparty: BOB,
      orderId: 7n,
    });
    expect(asBuyer).toMatchObject({
      kind: 'p2p-buy',
      amount: 4n,
      stroops: 480n,
      counterparty: ALICE,
    });
    expect(asSeller?.id).not.toBe(asBuyer?.id);
  });

  it('prices a P2P sale at the order price, not at what reached the seller', () => {
    // 4 shares at 120: the buyer pays 480, the seller receives 470 after commission.
    const swap = orderSwap(BOB, ALICE, 7n, 4n, 480n, 470n);
    const [asSeller] = activityOf(ALICE, decoded([swap]));
    const [asBuyer] = activityOf(BOB, decoded([swap]));
    expect(asSeller).toMatchObject({ stroops: 470n, priceStroops: 120n });
    expect(asBuyer).toMatchObject({ stroops: 480n, priceStroops: 120n });
  });

  it('prices every other row from what its event carries', () => {
    const records = activityOf(
      ALICE,
      decoded([
        buy(ALICE, 3n, 300n, 6n),
        sell(ALICE, 2n, 190n),
        claim(ALICE, 55n),
        orderAdded(ALICE, 7n, 10n, 120n),
        orderClosed(ALICE, 7n, false),
      ]),
    );
    expect(records.map((r) => [r.kind, r.priceStroops])).toEqual([
      ['unlist', null],
      ['list-closed', 120n],
      ['claim', null],
      ['sell', 95n],
      ['buy', 100n],
    ]);
  });

  it('maps sale and rewards events to the wallet they name', () => {
    const records = activityOf(
      ALICE,
      decoded([buy(ALICE, 3n, 300n, 6n), sell(ALICE, 1n, 95n), claim(ALICE, 55n)]),
    );
    expect(records.map((r) => [r.kind, r.amount, r.stroops])).toEqual([
      ['claim', 0n, 55n],
      ['sell', 1n, 95n],
      ['buy', 3n, 300n],
    ]);
  });

  it('ignores events that name somebody else', () => {
    const records = activityOf(
      ALICE,
      decoded([
        buy(BOB, 3n, 300n, 6n),
        sell(BOB, 1n, 95n),
        claim(BOB, 55n),
        orderAdded(BOB, 1n, 5n, 120n),
        orderClosed(BOB, 1n, false),
        orderSwap(BOB, CAROL, 2n, 1n, 120n, 118n),
      ]),
    );
    expect(records).toEqual([]);
  });

  it('returns the newest event first', () => {
    const first = buy(ALICE, 1n, 100n, 2n);
    const second = buy(ALICE, 2n, 200n, 4n);
    expect(activityOf(ALICE, decoded([first, second])).map((r) => r.id)).toEqual([
      second.id,
      first.id,
    ]);
  });

  it('keeps a listing open through a partial fill', () => {
    const records = activityOf(
      ALICE,
      decoded([orderAdded(ALICE, 7n, 10n, 120n), orderSwap(BOB, ALICE, 7n, 4n, 480n, 470n)]),
    );
    expect(records.map((r) => r.kind)).toEqual(['p2p-sell', 'list']);
    expect(records[1]).toMatchObject({ amount: 10n, stroops: 1_200n, orderId: 7n });
  });

  it('closes a listing once the fills add up to all of it', () => {
    const records = activityOf(
      ALICE,
      decoded([
        orderAdded(ALICE, 7n, 10n, 120n),
        orderSwap(BOB, ALICE, 7n, 4n, 480n, 470n),
        orderSwap(CAROL, ALICE, 7n, 6n, 720n, 705n),
      ]),
    );
    expect(records.map((r) => r.kind)).toEqual(['p2p-sell', 'p2p-sell', 'list-closed']);
  });

  it('closes a listing that was cancelled, by the seller or by the operator', () => {
    for (const byAdmin of [false, true]) {
      const records = activityOf(
        ALICE,
        decoded([orderAdded(ALICE, 7n, 10n, 120n), orderClosed(ALICE, 7n, byAdmin)]),
      );
      expect(records.map((r) => r.kind)).toEqual(['unlist', 'list-closed']);
    }
  });

  it('does not let another order close this one', () => {
    const records = activityOf(
      ALICE,
      decoded([
        orderAdded(ALICE, 7n, 10n, 120n),
        orderAdded(ALICE, 8n, 2n, 130n),
        orderClosed(ALICE, 8n, false),
      ]),
    );
    expect(records.map((r) => [r.kind, r.orderId])).toEqual([
      ['unlist', 8n],
      ['list-closed', 8n],
      ['list', 7n],
    ]);
  });

  it('gives every row its own id', () => {
    // A wallet that fills its own... cannot (405), but two rows per event must
    // still never share a key.
    const records = activityOf(
      ALICE,
      decoded([
        buy(ALICE, 1n, 100n, 2n),
        orderAdded(ALICE, 7n, 10n, 120n),
        orderSwap(BOB, ALICE, 7n, 4n, 480n, 470n),
        orderSwap(ALICE, BOB, 9n, 1n, 120n, 118n),
      ]),
    );
    expect(new Set(records.map((r) => r.id)).size).toBe(records.length);
  });
});

/* ───────────────────────────── paging ───────────────────────────── */

interface FakeChain {
  latest: number;
  oldest: number;
  events: rpc.Api.EventResponse[];
  /** Ledgers one request scans before it answers. */
  scan?: number;
}

/** An in-memory RPC with the paging behaviour the reader has to cope with. */
function fakeSource(chain: FakeChain) {
  const requests: rpc.Api.GetEventsRequest[] = [];
  const scan = chain.scan ?? 10_000;
  const source: EventSource = {
    getHealth: async () => ({
      status: 'healthy',
      latestLedger: chain.latest,
      oldestLedger: chain.oldest,
      ledgerRetentionWindow: chain.latest - chain.oldest + 1,
    }),
    getEvents: async (request) => {
      requests.push(request);
      const limit = request.limit ?? 100;
      let from: number;
      let afterId = '';
      if (request.cursor !== undefined) {
        from = ledgerOfCursor(request.cursor);
        afterId = request.cursor;
      } else {
        from = request.startLedger;
        if (from < chain.oldest || from > chain.latest) {
          throw {
            code: -32600,
            message: `startLedger must be within the ledger range: ${chain.oldest} - ${chain.latest}`,
          };
        }
      }
      const to = Math.min(from + scan, chain.latest);
      const inRange = chain.events
        .filter((e) => e.ledger >= from && e.ledger <= to && e.id > afterId)
        .filter((e) => matches(request.filters, e));
      const page = inRange.slice(0, limit);
      const last = page[page.length - 1];
      return {
        events: page,
        // A full page stops at its last event; a short one at the end of the scan.
        cursor: last && page.length === limit ? last.id : eventId(to, 4_294_967_295),
        latestLedger: chain.latest,
        oldestLedger: chain.oldest,
        latestLedgerCloseTime: '0',
        oldestLedgerCloseTime: '0',
      };
    },
  };
  return { source, requests };
}

describe('ledgerOfCursor', () => {
  it('reads the ledger out of a paging cursor', () => {
    expect(ledgerOfCursor(eventId(123_456, 3))).toBe(123_456);
    expect(ledgerOfCursor('0000530242871959552-0000000000')).toBe(123_456);
  });
});

describe('retainedRange', () => {
  it('reads the range out of the error RPC answers with', () => {
    expect(
      retainedRange({
        code: -32600,
        message: 'startLedger must be within the ledger range: 120 - 9000',
      }),
    ).toEqual({ oldest: 120, latest: 9000 });
    expect(retainedRange(new Error('startLedger must be within the ledger range: 7 - 8'))).toEqual({
      oldest: 7,
      latest: 8,
    });
  });

  it('returns null for any other failure', () => {
    expect(retainedRange(new Error('socket hang up'))).toBeNull();
    expect(retainedRange(undefined)).toBeNull();
  });
});

describe('readEvents', () => {
  const at = (ledger: number, who = ALICE) => {
    const e = buy(who, 1n, 100n, 2n);
    return { ...e, id: eventId(ledger), ledger };
  };

  it('starts one lookback window behind the tip', async () => {
    const { source, requests } = fakeSource({ latest: 500_000, oldest: 100_000, events: [] });
    await readEvents(source, allFilters());
    expect(requests[0]).toMatchObject({ startLedger: 500_000 - LOOKBACK_LEDGERS });
  });

  it('follows the cursor through empty pages until it reaches the tip', async () => {
    const tip = 500_000;
    const newest = at(tip - 5);
    const { source, requests } = fakeSource({ latest: tip, oldest: 100_000, events: [newest] });
    const { events, truncated } = await readEvents(source, allFilters());
    // The window is wider than one scan, and the only event is in the second.
    expect(requests.length).toBeGreaterThan(1);
    expect(events.map((e) => e.id)).toEqual([newest.id]);
    expect(truncated).toBe(false);
  });

  it('clamps the start to the oldest ledger RPC retains', async () => {
    // A freshly reset testnet: the chain is younger than the lookback.
    const chain = { latest: 900, oldest: 2, events: [at(10), at(800)] };
    const { source, requests } = fakeSource(chain);
    const { events } = await readEvents(source, allFilters());
    expect(requests[0]).toMatchObject({ startLedger: 2 });
    expect(events).toHaveLength(2);
  });

  it('retries once from the retained range when the window moved under it', async () => {
    const chain = { latest: 500_000, oldest: 490_000, events: [at(499_000)] };
    const { source, requests } = fakeSource(chain);
    const health = source.getHealth;
    // Health is one ledger stale by the time the events are asked for.
    source.getHealth = async () => ({ ...(await health()), oldestLedger: 489_999 });
    const { events } = await readEvents(source, allFilters());
    expect(requests.map((r) => r.startLedger)).toEqual([489_999, 490_000]);
    expect(events).toHaveLength(1);
  });

  it('does not swallow a failure that is not about the range', async () => {
    const { source } = fakeSource({ latest: 500_000, oldest: 100_000, events: [] });
    source.getEvents = async () => {
      throw new Error('503 from RPC');
    };
    await expect(readEvents(source, allFilters())).rejects.toThrow('503 from RPC');
  });

  it('keeps the NEWEST events and says so when the window holds too many', async () => {
    const tip = 500_000;
    const total = MAX_EVENTS + PAGE_LIMIT + 7;
    const events = Array.from({ length: total }, (_, i) => at(tip - total + i));
    const { source } = fakeSource({ latest: tip, oldest: 100_000, events });
    const read = await readEvents(source, allFilters());
    expect(read.truncated).toBe(true);
    expect(read.events).toHaveLength(MAX_EVENTS);
    expect(read.events[read.events.length - 1]?.id).toBe(events[total - 1]?.id);
    expect(read.events[0]?.id).toBe(events[total - MAX_EVENTS]?.id);
  });

  it('fails rather than return a stale slice when it cannot reach the tip', async () => {
    const tip = 500_000;
    // One ledger per request never gets through a day of them.
    const { source, requests } = fakeSource({ latest: tip, oldest: 100_000, events: [], scan: 1 });
    await expect(readEvents(source, allFilters())).rejects.toThrow(/without an indexer/);
    expect(requests).toHaveLength(MAX_REQUESTS);
  });

  it('stops if RPC hands the same cursor back', async () => {
    const { source, requests } = fakeSource({ latest: 500_000, oldest: 100_000, events: [] });
    const stuck = eventId(480_000);
    source.getEvents = async (request) => {
      requests.push(request);
      return {
        events: [],
        cursor: stuck,
        latestLedger: 500_000,
        oldestLedger: 100_000,
        latestLedgerCloseTime: '0',
        oldestLedgerCloseTime: '0',
      };
    };
    await readEvents(source, allFilters());
    expect(requests).toHaveLength(2);
  });
});

describe('fetching views', () => {
  it("fetchActivity asks RPC for the wallet's events only, and decodes them", async () => {
    const tip = 500_000;
    const events = [
      { ...buy(ALICE, 3n, 300n, 6n), ledger: tip - 30 },
      { ...buy(BOB, 9n, 900n, 18n), ledger: tip - 20 },
      { ...claim(ALICE, 55n), ledger: tip - 10 },
    ].map((e) => ({ ...e, id: eventId(e.ledger) }));
    const { source, requests } = fakeSource({ latest: tip, oldest: 100_000, events });
    const batch = await fetchActivity(ALICE, source);
    expect(requests[0]?.filters).toEqual(walletFilters(ALICE));
    expect(batch.items.map((r) => r.kind)).toEqual(['claim', 'buy']);
    expect(batch).toMatchObject({ truncated: false, undecoded: 0 });
  });

  it('counts an event it could not decode instead of dropping it silently', async () => {
    const tip = 500_000;
    const good = { ...buy(ALICE, 3n, 300n, 6n), id: eventId(tip - 30), ledger: tip - 30 };
    const bad = {
      ...event(SALE, [sym('buy'), addr(ALICE)], vec(i128(1n))),
      id: eventId(tip - 20),
      ledger: tip - 20,
    };
    const { source } = fakeSource({ latest: tip, oldest: 100_000, events: [good, bad] });
    const batch = await fetchActivity(ALICE, source);
    expect(batch.items).toHaveLength(1);
    expect(batch.undecoded).toBe(1);

    const buys = await fetchRecentBuys(8, source);
    expect(buys.items).toHaveLength(1);
    expect(buys.undecoded).toBe(1);
  });

  it('fetchRecentBuys returns the newest purchases first, capped', async () => {
    const tip = 500_000;
    const events = Array.from({ length: 12 }, (_, i) => ({
      ...buy(i % 2 ? ALICE : BOB, BigInt(i + 1), 100n, 2n),
      id: eventId(tip - 100 + i),
      ledger: tip - 100 + i,
    }));
    const { source, requests } = fakeSource({ latest: tip, oldest: 100_000, events });
    const batch = await fetchRecentBuys(8, source);
    expect(requests[0]?.filters).toEqual(buyFilters());
    expect(batch.items.map((b) => b.amount)).toEqual([12n, 11n, 10n, 9n, 8n, 7n, 6n, 5n]);
  });

  it('fetchAllActivity returns every event of the money contracts, newest first', async () => {
    const tip = 500_000;
    const events = [
      event(SALE, [sym('availability_changed')], xdr.ScVal.scvBool(false), tip - 30),
      event(EXCHANGE, [sym('availability_changed')], xdr.ScVal.scvBool(true), tip - 20),
      event(DEPLOYMENT.contracts.registry, [sym('registered')], addr(ALICE), tip - 10),
    ];
    const { source } = fakeSource({ latest: tip, oldest: 100_000, events });
    const batch = await fetchAllActivity(source);
    expect(batch.items.map((e) => e.contractId)).toEqual([EXCHANGE, SALE]);
  });
});
