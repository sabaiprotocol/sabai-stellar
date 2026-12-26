import { type rpc, scValToNative } from '@stellar/stellar-sdk';
import { bytesToHex } from '../bytes.ts';

/**
 * Contract events, decoded into named shapes.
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
   * The event's layout is known, so its payment amounts are printed in units of the asset.
   * When false every value is printed as the contract emitted it, and an
   * payment is a count of stroops.
   */
  inUnits: boolean;
}

/**
 * The data fields of every event the feed's three contracts publish, in order,
 * with the ones that are payments marked. Share counts, order ids, flags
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
  return value instanceof Uint8Array ? bytesToHex(value) : String(value);
}

/**
 * `printPayment` writes a payment amount the way the caller shows money.
 */
export function decodeRawActivity(
  event: rpc.Api.EventResponse,
  printPayment: (stroops: bigint) => string,
): RawActivity {
  const { topics, data, ...rest } = open(event);
  const values = Array.isArray(data) ? data : data === null || data === undefined ? [] : [data];
  const fields = FEED_FIELDS.get(rest.name);
  return {
    ...rest,
    actors: topics.map(printed),
    data: values.map((value, i) =>
      fields?.[i] === 'xlm' && typeof value === 'bigint' ? printPayment(value) : printed(value),
    ),
    inUnits: fields !== undefined,
  };
}

/** Run a decoder over a page of events, counting what it refuses. */
export function decodeAll<T>(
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
