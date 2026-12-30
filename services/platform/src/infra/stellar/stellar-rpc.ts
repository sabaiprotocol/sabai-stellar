import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { ENV, type Env } from '../../config/env.ts';

/** The time that one request can take. */
const TIMEOUT_MS = 10_000;
/** The most events that RPC gives in one page. */
export const PAGE_LIMIT = 1_000;

/** `<19 digits>-<10 digits>`: the ids and the cursors sort as text. */
const pagingId = z.string().regex(/^\d{19}-\d{10}$/);
const ledger = z.number().int().nonnegative();

const eventsPage = z.object({
  events: z.array(
    z.object({
      id: pagingId,
      ledger,
      ledgerClosedAt: z.iso.datetime(),
      contractId: z.string(),
      txHash: z.string().regex(/^[0-9a-f]{64}$/),
      topic: z.array(z.string()).default([]),
      value: z.string(),
    }),
  ),
  cursor: pagingId,
  latestLedger: ledger,
});
const health = z.object({
  latestLedger: ledger,
  oldestLedger: ledger,
  latestLedgerCloseTime: z.coerce.number(),
});

export type EventsPage = z.infer<typeof eventsPage>;
export type RpcEvent = EventsPage['events'][number];
export type RpcHealth = z.infer<typeof health>;

/** Where a page starts: after a cursor, or at the first event of a ledger. */
export type PageStart = { cursor: string } | { startLedger: number };

/** The ledgers that RPC has now do not include the ledger that we asked for. */
export class LedgerRangeError extends Error {
  readonly oldest: number;
  readonly latest: number;

  constructor(oldest: number, latest: number) {
    super(`RPC has the ledgers ${oldest} - ${latest}`);
    this.oldest = oldest;
    this.latest = latest;
  }
}

/**
 * The two RPC methods of the indexer.
 *
 * It does not use `rpc.Server` of the SDK. `getEvents` of the SDK parses all XDR
 * of a page, and one value that it does not know loses the full page. Here the
 * XDR stays text.
 */
@Injectable()
export class StellarRpc {
  private readonly url: string;

  constructor(@Inject(ENV) env: Pick<Env, 'network'>) {
    this.url = env.network.rpcUrl;
  }

  /** @throws LedgerRangeError */
  events(
    contractIds: readonly string[],
    start: PageStart,
    signal?: AbortSignal,
  ): Promise<EventsPage> {
    const { cursor, startLedger } = { cursor: undefined, startLedger: undefined, ...start };
    return this.call(
      'getEvents',
      {
        startLedger,
        filters: [{ type: 'contract', contractIds }],
        pagination: { cursor, limit: PAGE_LIMIT },
      },
      eventsPage,
      signal,
    );
  }

  health(signal?: AbortSignal): Promise<RpcHealth> {
    return this.call('getHealth', undefined, health, signal);
  }

  private async call<T>(
    method: string,
    params: object | undefined,
    result: z.ZodType<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    const limit = AbortSignal.timeout(TIMEOUT_MS);
    const response = await fetch(this.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: signal ? AbortSignal.any([signal, limit]) : limit,
    });
    if (!response.ok) throw new Error(`RPC ${method}: HTTP ${response.status}`);
    const answer = z
      .object({
        result: z.unknown().optional(),
        error: z.object({ message: z.string() }).optional(),
      })
      .parse(await response.json());

    if (answer.error) {
      const range = /ledger range:\s*(\d+)\s*-\s*(\d+)/i.exec(answer.error.message);
      if (range) throw new LedgerRangeError(Number(range[1]), Number(range[2]));
      throw new Error(`RPC ${method}: ${answer.error.message}`);
    }
    const parsed = result.safeParse(answer.result);
    if (!parsed.success) {
      const [issue] = parsed.error.issues;
      throw new Error(`RPC ${method}: ${issue?.path.join('.')}: ${issue?.message}`);
    }
    return parsed.data;
  }
}
