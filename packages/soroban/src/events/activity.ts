import {
  type ContractEvent,
  decodeAll,
  decodeContractEvent,
  decodeRawActivity,
  type RawActivity,
} from './decode.ts';
import { allFilters, buyFilters, type EventContracts, walletFilters } from './filters.ts';
import { type EventSource, readEvents } from './read.ts';

/** What a read returns besides the rows, so the UI can say what is missing. */
export interface EventBatch<T> {
  /** Newest first. */
  items: T[];
  /** Older events inside the window were dropped to stay within MAX_EVENTS. */
  truncated: boolean;
  /** Events that came back but did not have the shape their name promises. */
  undecoded: number;
}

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
  source: EventSource,
  contracts: EventContracts,
  limit = 8,
): Promise<EventBatch<RecentBuy>> {
  const { events, truncated } = await readEvents(source, buyFilters(contracts));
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
  source: EventSource,
  contracts: EventContracts,
  printPayment: (stroops: bigint) => string,
): Promise<EventBatch<RawActivity>> {
  const { events, truncated } = await readEvents(source, allFilters(contracts));
  const { decoded, undecoded } = decodeAll(events, (event) =>
    decodeRawActivity(event, printPayment),
  );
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
  source: EventSource,
  contracts: EventContracts,
  address: string,
): Promise<EventBatch<ActivityRecord>> {
  const { events, truncated } = await readEvents(source, walletFilters(contracts, address));
  const { decoded, undecoded } = decodeAll(events, decodeContractEvent);
  return { items: activityOf(address, decoded), truncated, undecoded };
}
