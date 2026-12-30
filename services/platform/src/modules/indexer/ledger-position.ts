/** Where the indexer stopped, as the database has it. */
export interface Position {
  /** The paging cursor of RPC. Null before the first page. */
  cursor: string | null;
  /** The last ledger that was read to its end. Null if the start is not known. */
  lastLedger: number | null;
}

const TOID_LEDGER_BITS = 32n;
const ALL_32_BITS = 0xffff_ffffn;

/** The ledger of an event id or of a cursor. */
export function ledgerOf(pagingId: string): number {
  return Number(BigInt(pagingId.split('-')[0] ?? '') >> TOID_LEDGER_BITS);
}

/**
 * The last ledger that a cursor completes.
 *
 * A cursor is `<toid>-<event index>`, and the high 32 bits of the toid are the
 * ledger. After a scan to the end of a ledger, RPC sets all other bits. After a
 * full page, the cursor is the id of the last event, and more events of the
 * same ledger can follow.
 */
export function completedLedger(cursor: string): number {
  const [toid = '0', index = '0'] = cursor.split('-');
  const ledger = ledgerOf(cursor);
  const isEnd = (BigInt(toid) & ALL_32_BITS) === ALL_32_BITS && BigInt(index) === ALL_32_BITS;
  return isEnd ? ledger : ledger - 1;
}

export interface RangeCheck {
  /** The first ledger that is not completely read. */
  next: number;
  /** The ledgers that RPC has. */
  oldest: number;
  latest: number;
  /** The newest ledger from `getHealth`, and the seconds since it closed. */
  healthLatest: number;
  healthAgeSeconds: number;
}

export type RangeDecision =
  /** RPC no longer has some ledgers. Continue at `startLedger`. */
  | { action: 'skip'; startLedger: number; gap: { from: number; to: number } | null }
  /** This RPC node is behind. Ask again later. */
  | { action: 'wait' }
  /** The network started again from ledger 1. */
  | { action: 'reset' };

/** More than this many ledgers ahead of the network is not a late node (about 80 minutes). */
export const RESET_LEDGERS = 1_000;
/** The network closes a ledger in about 5 seconds. A node that stopped is older than this. */
export const FRESH_SECONDS = 300;

/** What to do when RPC says that our ledger is not in its range. */
export function decideRange(check: RangeCheck): RangeDecision {
  const { next, oldest, latest, healthLatest, healthAgeSeconds } = check;
  if (next < oldest) {
    return { action: 'skip', startLedger: oldest, gap: { from: next, to: oldest - 1 } };
  }
  if (next === oldest) return { action: 'skip', startLedger: oldest, gap: null };
  const ahead = next - Math.max(latest, healthLatest);
  const isFresh = healthAgeSeconds < FRESH_SECONDS;
  return ahead > RESET_LEDGERS && isFresh ? { action: 'reset' } : { action: 'wait' };
}
