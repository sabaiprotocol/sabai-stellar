import { Address, type rpc, scValToNative, xdr } from '@stellar/stellar-sdk';
import { formatXlm, plural } from './format';
import { DEPLOYMENT, rpcServer } from './stellar';

/**
 * On-chain activity read straight from Soroban RPC (`getEvents`). The dApp
 * has no backend: contract events are the history.
 *
 * Event shapes (see each contract's src/events.rs). The `#[contractevent]`
 * macro puts the struct name in snake_case as topic[0], then every
 * `#[topic]` field, and the remaining fields go into the data vec:
 *
 *   asset-sale   buy         [buy, buyer]           -> [amount, cost, commission]
 *                sell        [sell, seller]         -> [amount, payout]
 *   exchange     order_added [order_added, seller]  -> [order_id, amount, rate]
 *                order_swap  [order_swap, buyer, seller] -> [order_id, amount, cost, payout]
 *                order_closed[order_closed, seller] -> [order_id, by_admin]
 *   rewards      claim       [claim, user]          -> [amount]
 */

/** 24h of ledgers at a 5s close time. RPC itself retains about seven days. */
export const LOOKBACK_LEDGERS = 17_280;
/** Events asked for per request. */
export const PAGE_LIMIT = 1_000;
/** Newest events kept from one read; anything older is dropped and reported. */
export const MAX_EVENTS = 2_000;
/**
 * Hard stop for the cursor walk. A quiet day takes two or three requests, so
 * running into this means the window holds more than a browser should page
 * through - and that is reported as a failure, never as a shorter history.
 */
export const MAX_REQUESTS = 20;

/** The slice of `rpc.Server` the reader needs, so tests can stand in for it. */
export type EventSource = Pick<rpc.Server, 'getHealth' | 'getEvents'>;

/** What a read returns besides the rows, so the UI can say what is missing. */
export interface EventBatch<T> {
  /** Newest first. */
  items: T[];
  /** Older events inside the window were dropped to stay within MAX_EVENTS. */
  truncated: boolean;
  /** Events that came back but did not have the shape their name promises. */
  undecoded: number;
}

/**
 * What a batch leaves out, in one sentence for under the list it fills - or
 * null when it is complete. Every view of events says it the same way.
 */
export function batchNotice(
  batch: Pick<EventBatch<unknown>, 'truncated' | 'undecoded'>,
): string | null {
  const parts: string[] = [];
  if (batch.truncated) {
    parts.push('The oldest events in the window were left out to keep the read small.');
  }
  if (batch.undecoded > 0) {
    parts.push(
      `${plural(batch.undecoded, 'event')} could not be read and ${batch.undecoded === 1 ? 'is' : 'are'} not listed.`,
    );
  }
  return parts.length > 0 ? parts.join(' ') : null;
}

/* ───────────────────────────── decoding ───────────────────────────── */

export class EventDecodeError extends Error {}

function fail(event: rpc.Api.EventResponse, what: string): never {
  throw new EventDecodeError(`event ${event.id}: ${what}`);
}

function asString(event: rpc.Api.EventResponse, value: unknown, what: string): string {
  return typeof value === 'string' ? value : fail(event, `${what} is not a string`);
}

function asInt(event: rpc.Api.EventResponse, value: unknown, what: string): bigint {
  if (typeof value === 'bigint') return value;
  // u32 and i32 arrive as plain numbers.
  if (typeof value === 'number' && Number.isInteger(value)) return BigInt(value);
  return fail(event, `${what} is not an integer`);
}

function asBool(event: rpc.Api.EventResponse, value: unknown, what: string): boolean {
  return typeof value === 'boolean' ? value : fail(event, `${what} is not a boolean`);
}

/** Where an event came from, kept on everything decoded from it. */
export interface EventMeta {
  /** RPC's id for the event: unique, and ordered the way the ledger is. */
  id: string;
  /** Emitting contract - two contracts publish an `availability_changed`. */
  contractId: string;
  txHash: string;
  closedAt: string;
}

interface Envelope extends EventMeta {
  name: string;
  topics: unknown[];
  data: unknown;
}

function open(event: rpc.Api.EventResponse): Envelope {
  let topics: unknown[];
  let data: unknown;
  try {
    topics = event.topic.map((t) => scValToNative(t));
    data = scValToNative(event.value);
  } catch (e) {
    return fail(event, `not decodable (${e instanceof Error ? e.message : String(e)})`);
  }
  return {
    id: event.id,
    contractId: event.contractId?.contractId() ?? fail(event, 'no contract id'),
    txHash: event.txHash,
    closedAt: event.ledgerClosedAt,
    name: asString(event, topics[0], 'topic[0]'),
    topics: topics.slice(1),
    data,
  };
}

/** The data vec of a `data_format = "vec"` event, checked for its length. */
function fields(event: rpc.Api.EventResponse, data: unknown, count: number): unknown[] {
  // Longer is tolerated: a field appended in a later contract version does not
  // change the meaning of the ones in front of it.
  if (!Array.isArray(data) || data.length < count) {
    return fail(event, `expected ${count} data fields`);
  }
  return data;
}

/** The events this app gives a meaning to, with their fields named. */
export type ContractEvent = EventMeta &
  (
    | { name: 'buy'; buyer: string; amount: bigint; cost: bigint; commission: bigint }
    | { name: 'sell'; seller: string; amount: bigint; payout: bigint }
    | { name: 'claim'; user: string; amount: bigint }
    | { name: 'order_added'; seller: string; orderId: bigint; amount: bigint; rate: bigint }
    | {
        name: 'order_swap';
        buyer: string;
        seller: string;
        orderId: bigint;
        amount: bigint;
        cost: bigint;
        payout: bigint;
      }
    | { name: 'order_closed'; seller: string; orderId: bigint; byAdmin: boolean }
  );

/**
 * Decode one event into its named shape. Returns null for an event this app
 * has no use for; throws `EventDecodeError` when a known event does not look
 * the way its contract declares it, so a changed layout cannot pass as data.
 */
export function decodeContractEvent(event: rpc.Api.EventResponse): ContractEvent | null {
  const { name, topics, data, ...meta } = open(event);
  const topic = (i: number, what: string) => asString(event, topics[i], what);

  switch (name) {
    case 'buy': {
      const [amount, cost, commission] = fields(event, data, 3);
      return {
        ...meta,
        name,
        buyer: topic(0, 'buyer'),
        amount: asInt(event, amount, 'amount'),
        cost: asInt(event, cost, 'cost'),
        commission: asInt(event, commission, 'commission'),
      };
    }
    case 'sell': {
      const [amount, payout] = fields(event, data, 2);
      return {
        ...meta,
        name,
        seller: topic(0, 'seller'),
        amount: asInt(event, amount, 'amount'),
        payout: asInt(event, payout, 'payout'),
      };
    }
    case 'claim': {
      const [amount] = fields(event, data, 1);
      return { ...meta, name, user: topic(0, 'user'), amount: asInt(event, amount, 'amount') };
    }
    case 'order_added': {
      const [orderId, amount, rate] = fields(event, data, 3);
      return {
        ...meta,
        name,
        seller: topic(0, 'seller'),
        orderId: asInt(event, orderId, 'order_id'),
        amount: asInt(event, amount, 'amount'),
        rate: asInt(event, rate, 'rate'),
      };
    }
    case 'order_swap': {
      const [orderId, amount, cost, payout] = fields(event, data, 4);
      return {
        ...meta,
        name,
        buyer: topic(0, 'buyer'),
        seller: topic(1, 'seller'),
        orderId: asInt(event, orderId, 'order_id'),
        amount: asInt(event, amount, 'amount'),
        cost: asInt(event, cost, 'cost'),
        payout: asInt(event, payout, 'payout'),
      };
    }
    case 'order_closed': {
      const [orderId, byAdmin] = fields(event, data, 2);
      return {
        ...meta,
        name,
        seller: topic(0, 'seller'),
        orderId: asInt(event, orderId, 'order_id'),
        byAdmin: asBool(event, byAdmin, 'by_admin'),
      };
    }
    default:
      return null;
  }
}

/** One event with nothing assumed about it beyond a name - the admin feed. */
export interface RawActivity extends EventMeta {
  /** Event name, e.g. 'buy', 'order_swap'. */
  name: string;
  /** The remaining topics, printed: addresses, or a hash in hex. */
  actors: string[];
  /** Data fields as strings, ready to print. */
  data: string[];
  /**
   * The event's layout is known, so its payment amounts are printed in XLM.
   * When false every value is printed as the contract emitted it, and an
   * amount of XLM is a count of stroops.
   */
  inUnits: boolean;
}

/**
 * The data fields of every event the feed's three contracts publish, in order,
 * with the ones that are amounts of XLM marked. Share counts, order ids, flags
 * and addresses print as they are. Kept in step with each contract's
 * `src/events.rs`; the names are unique across the three.
 */
const FEED_FIELDS = new Map<string, readonly ('xlm' | 'as-is')[]>([
  // asset-sale
  ['buy', ['as-is', 'xlm', 'xlm']], // amount, cost, commission
  ['sell', ['as-is', 'xlm']], // amount, payout
  ['price_changed', ['xlm', 'xlm']], // old, new
  ['availability_changed', ['as-is']], // available
  ['shares_withdrawn', ['as-is']], // amount
  ['buyback_funded', ['as-is', 'xlm']], // from, amount
  ['buyback_withdrawn', ['as-is', 'xlm']], // to, amount
  // asset-exchange
  ['order_added', ['as-is', 'as-is', 'xlm']], // order_id, amount, rate
  ['order_swap', ['as-is', 'as-is', 'xlm', 'xlm']], // order_id, amount, cost, payout
  ['order_closed', ['as-is', 'as-is']], // order_id, by_admin
  ['escrow_held', ['as-is', 'as-is']], // order_id, amount (shares)
  ['held_withdrawn', ['as-is']], // amount (shares)
  // rewards-distributor
  ['deposit', ['xlm']], // amount
  ['settled', ['as-is', 'xlm']], // earning, owed
  ['claim', ['xlm']], // amount
  // governance, in all three
  ['admin_transfer_started', ['as-is']], // to
  ['admin_transferred', ['as-is']], // to
  ['admin_transfer_cancelled', ['as-is']], // cancelled
  ['operator_changed', ['as-is']], // to
  ['upgraded', []],
]);

/**
 * A value as text. Bytes - a wasm hash in `upgraded`, a document hash in
 * `terms_set` - are printed as hex: `String` would decode them as characters.
 */
function printed(value: unknown): string {
  if (value instanceof Uint8Array) {
    return Array.from(value, (byte) => byte.toString(16).padStart(2, '0')).join('');
  }
  return String(value);
}

export function decodeRawActivity(event: rpc.Api.EventResponse): RawActivity {
  const { topics, data, ...rest } = open(event);
  const values = Array.isArray(data) ? data : data === null || data === undefined ? [] : [data];
  const fields = FEED_FIELDS.get(rest.name);
  return {
    ...rest,
    actors: topics.map(printed),
    data: values.map((value, i) =>
      fields?.[i] === 'xlm' && typeof value === 'bigint'
        ? `${formatXlm(value)} XLM`
        : printed(value),
    ),
    inUnits: fields !== undefined,
  };
}

/** Run a decoder over a page of events, counting what it refuses. */
function decodeAll<T>(
  events: rpc.Api.EventResponse[],
  decode: (event: rpc.Api.EventResponse) => T | null,
): { decoded: T[]; undecoded: number } {
  const decoded: T[] = [];
  let undecoded = 0;
  for (const event of events) {
    try {
      const value = decode(event);
      if (value !== null) decoded.push(value);
    } catch (e) {
      if (!(e instanceof EventDecodeError)) throw e;
      undecoded++;
    }
  }
  return { decoded, undecoded };
}

/* ───────────────────────────── filters ───────────────────────────── */

const ANY = '*';
const symbol = (name: string) => xdr.ScVal.scvSymbol(name).toXDR('base64');
const account = (address: string) => Address.fromString(address).toScVal().toXDR('base64');

const { assetSale: SALE, exchange: EXCHANGE, rewards: REWARDS } = DEPLOYMENT.contracts;

/**
 * Filters that make RPC return only the events naming `address`.
 *
 * A topic filter matches an event with the same number of topics, segment by
 * segment, which is why a swap needs two: one with the wallet as buyer and one
 * with it as seller. Every order event carries its seller as a topic, so the
 * fills and cancellations that close this wallet's listings match here too.
 */
export function walletFilters(address: string): rpc.Api.EventFilter[] {
  const who = account(address);
  return [
    {
      type: 'contract',
      contractIds: [SALE],
      topics: [
        [symbol('buy'), who],
        [symbol('sell'), who],
      ],
    },
    {
      type: 'contract',
      contractIds: [EXCHANGE],
      topics: [
        [symbol('order_added'), who],
        [symbol('order_closed'), who],
        [symbol('order_swap'), who, ANY],
        [symbol('order_swap'), ANY, who],
      ],
    },
    { type: 'contract', contractIds: [REWARDS], topics: [[symbol('claim'), who]] },
  ];
}

/** Every purchase from the primary sale, whoever made it. */
export function buyFilters(): rpc.Api.EventFilter[] {
  return [{ type: 'contract', contractIds: [SALE], topics: [[symbol('buy'), ANY]] }];
}

/* The three contracts that emit money movement. The registry is left out on
   purpose: admissions are a compliance log, not wallet activity. */
export function allFilters(): rpc.Api.EventFilter[] {
  return [{ type: 'contract', contractIds: [SALE, EXCHANGE, REWARDS] }];
}

/* ───────────────────────────── reading ───────────────────────────── */

/** Ledger a paging cursor points at ("<toid>-<index>", toid = ledger << 32). */
export function ledgerOfCursor(cursor: string): number {
  return Number(BigInt(cursor.split('-')[0] ?? '0') >> 32n);
}

/**
 * The ledgers RPC still holds, read out of the error it answers with when
 * asked to start outside them ("... within the ledger range: 120 - 9000").
 */
export function retainedRange(error: unknown): { oldest: number; latest: number } | null {
  const message =
    typeof error === 'object' && error !== null && 'message' in error
      ? String(error.message)
      : String(error);
  const m = message.match(/ledger range:\s*(\d+)\s*-\s*(\d+)/i);
  return m ? { oldest: Number(m[1]), latest: Number(m[2]) } : null;
}

/**
 * Every event matching `filters` in the lookback window, oldest first.
 *
 * RPC scans a bounded slice of ledgers per request and happily returns an
 * EMPTY page with a cursor when that slice held no matching events - so the
 * walk follows the cursor until it reaches the tip instead of stopping at the
 * first short page. It only pages forward, which is why keeping the newest
 * events means walking all the way and dropping from the old end.
 *
 * The window starts no earlier than the oldest ledger RPC retains: after a
 * testnet reset the chain is younger than the lookback, and a start before
 * its first ledger is an error rather than an empty answer.
 */
export async function readEvents(
  source: EventSource,
  filters: rpc.Api.EventFilter[],
): Promise<{ events: rpc.Api.EventResponse[]; truncated: boolean }> {
  const health = await source.getHealth();
  const startLedger = Math.max(health.latestLedger - LOOKBACK_LEDGERS, health.oldestLedger, 1);

  let events: rpc.Api.EventResponse[] = [];
  let truncated = false;
  let request: rpc.Api.GetEventsRequest = { startLedger, filters, limit: PAGE_LIMIT };
  let cursor: string | undefined;

  for (let sent = 0; ; sent++) {
    if (sent === MAX_REQUESTS) {
      throw new Error(
        'There is more contract activity in the last 24 hours than can be read without an indexer.',
      );
    }

    let page: rpc.Api.GetEventsResponse;
    try {
      page = await source.getEvents(request);
    } catch (e) {
      // The oldest retained ledger moves on every close, so a start clamped
      // to it can fall out of range between the two calls. Once.
      const range = sent === 0 ? retainedRange(e) : null;
      if (!range || range.oldest <= startLedger) throw e;
      request = { startLedger: range.oldest, filters, limit: PAGE_LIMIT };
      continue;
    }

    events = events.concat(page.events);
    if (events.length > MAX_EVENTS) {
      events = events.slice(events.length - MAX_EVENTS);
      truncated = true;
    }

    const next = page.cursor;
    if (!next || next === cursor) break;
    cursor = next;
    if (ledgerOfCursor(next) >= page.latestLedger - 1) break;
    request = { cursor: next, filters, limit: PAGE_LIMIT };
  }
  return { events, truncated };
}

/* ───────────────────────────── views ───────────────────────────── */

export interface RecentBuy {
  id: string;
  buyer: string;
  amount: bigint;
  cost: bigint;
  txHash: string;
  closedAt: string;
}

/** Live Buy events for the market feed, newest first. */
export async function fetchRecentBuys(
  limit = 8,
  source: EventSource = rpcServer(),
): Promise<EventBatch<RecentBuy>> {
  const { events, truncated } = await readEvents(source, buyFilters());
  const { decoded, undecoded } = decodeAll(events, decodeContractEvent);
  const buys: RecentBuy[] = [];
  for (const e of decoded) {
    if (e.name !== 'buy') continue;
    // `cost` is what the buyer paid in full; the commission inside it is the
    // issuer's business, not something a public feed needs to show.
    buys.push({
      id: e.id,
      buyer: e.buyer,
      amount: e.amount,
      cost: e.cost,
      txHash: e.txHash,
      closedAt: e.closedAt,
    });
  }
  return { items: buys.reverse().slice(0, limit), truncated, undecoded };
}

/** Every event the sale, exchange and rewards contracts emitted - the admin feed. */
export async function fetchAllActivity(
  source: EventSource = rpcServer(),
): Promise<EventBatch<RawActivity>> {
  const { events, truncated } = await readEvents(source, allFilters());
  const { decoded, undecoded } = decodeAll(events, decodeRawActivity);
  return { items: decoded.reverse(), truncated, undecoded };
}

export type ActivityKind =
  | 'buy'
  | 'sell'
  | 'claim'
  /** A listing that still has shares on offer, as far as the window shows. */
  | 'list'
  /** A listing that was cancelled or filled in full. */
  | 'list-closed'
  | 'unlist'
  | 'p2p-buy'
  | 'p2p-sell';

export interface ActivityRecord {
  /** Unique per row: the event id, plus the side for a swap seen from both. */
  id: string;
  kind: ActivityKind;
  /** Shares moved (0 for claims). */
  amount: bigint;
  /** Stroops paid (buy/list ask) or received (sell/claim/p2p-sell). */
  stroops: bigint;
  /**
   * The price per share the trade was struck at, or null where there is none
   * (claims, cancellations). For a P2P sale this is the order's price, not
   * `stroops / amount`: the seller receives the price less the commission.
   */
  priceStroops: bigint | null;
  /** Counterparty address for P2P rows, null otherwise. */
  counterparty: string | null;
  /** Exchange order this row belongs to, for the ones that have one. */
  orderId: bigint | null;
  txHash: string;
  closedAt: string;
}

/**
 * A total over a number of shares, per share. The contracts refuse a zero
 * amount, but a decoded event is not trusted to have come from them.
 */
function perShare(total: bigint, shares: bigint): bigint | null {
  return shares > 0n ? total / shares : null;
}

/**
 * What `address` did, out of events in ledger order. Returned newest first.
 *
 * Pure, so it is the part under test: the filters decide what RPC sends, and
 * this decides what it means - including that events naming other wallets
 * mean nothing here, whatever the filter let through.
 */
export function activityOf(address: string, events: ContractEvent[]): ActivityRecord[] {
  const out: ActivityRecord[] = [];
  /** Orders cancelled inside the window. */
  const cancelled = new Set<bigint>();
  /** Shares bought out of each order inside the window. */
  const filled = new Map<bigint, bigint>();

  for (const e of events) {
    const base = { id: e.id, txHash: e.txHash, closedAt: e.closedAt, counterparty: null };
    switch (e.name) {
      case 'buy':
        if (e.buyer !== address) break;
        out.push({
          ...base,
          kind: 'buy',
          orderId: null,
          amount: e.amount,
          stroops: e.cost,
          priceStroops: perShare(e.cost, e.amount),
        });
        break;
      case 'sell':
        if (e.seller !== address) break;
        // What the pool paid per share: the price less the buyback discount.
        out.push({
          ...base,
          kind: 'sell',
          orderId: null,
          amount: e.amount,
          stroops: e.payout,
          priceStroops: perShare(e.payout, e.amount),
        });
        break;
      case 'claim':
        if (e.user !== address) break;
        out.push({
          ...base,
          kind: 'claim',
          orderId: null,
          amount: 0n,
          stroops: e.amount,
          priceStroops: null,
        });
        break;
      case 'order_added':
        if (e.seller !== address) break;
        out.push({
          ...base,
          kind: 'list',
          orderId: e.orderId,
          amount: e.amount,
          stroops: e.amount * e.rate,
          priceStroops: e.rate,
        });
        break;
      case 'order_closed':
        cancelled.add(e.orderId);
        if (e.seller !== address) break;
        out.push({
          ...base,
          kind: 'unlist',
          orderId: e.orderId,
          amount: 0n,
          stroops: 0n,
          priceStroops: null,
        });
        break;
      case 'order_swap': {
        filled.set(e.orderId, (filled.get(e.orderId) ?? 0n) + e.amount);
        // Both sides are topics - one event feeds the buyer's and the
        // seller's history with the right sign.
        const swap = {
          ...base,
          orderId: e.orderId,
          amount: e.amount,
          priceStroops: perShare(e.cost, e.amount),
        };
        if (e.buyer === address) {
          out.push({
            ...swap,
            id: `${e.id}:buy`,
            kind: 'p2p-buy',
            stroops: e.cost,
            counterparty: e.seller,
          });
        }
        if (e.seller === address) {
          out.push({
            ...swap,
            id: `${e.id}:sell`,
            kind: 'p2p-sell',
            stroops: e.payout,
            counterparty: e.buyer,
          });
        }
        break;
      }
    }
  }

  // A listing stays open through a partial fill; it is closed once it was
  // cancelled or the fills add up to all of it. Without this every listing
  // the wallet ever made would read as "Open" forever.
  const isClosed = (r: ActivityRecord) =>
    r.orderId !== null && (cancelled.has(r.orderId) || (filled.get(r.orderId) ?? 0n) >= r.amount);

  return out
    .map(
      (r): ActivityRecord => (r.kind === 'list' && isClosed(r) ? { ...r, kind: 'list-closed' } : r),
    )
    .reverse();
}

/** Everything the given wallet did on-chain in the lookback window, newest first. */
export async function fetchActivity(
  address: string,
  source: EventSource = rpcServer(),
): Promise<EventBatch<ActivityRecord>> {
  const { events, truncated } = await readEvents(source, walletFilters(address));
  const { decoded, undecoded } = decodeAll(events, decodeContractEvent);
  return { items: activityOf(address, decoded), truncated, undecoded };
}
