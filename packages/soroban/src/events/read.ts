import type { rpc } from '@stellar/stellar-sdk';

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
