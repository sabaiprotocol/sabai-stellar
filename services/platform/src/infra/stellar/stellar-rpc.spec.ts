import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { LedgerRangeError, StellarRpc } from './stellar-rpc.ts';

const CURSOR = '0000004294967295999-4294967295';
const EVENT = {
  type: 'contract',
  id: '0000004294967296000-0000000001',
  ledger: 1,
  ledgerClosedAt: '2026-12-26T13:19:15Z',
  contractId: 'C1',
  txHash: 'ab'.repeat(32),
  topic: ['AAAA'],
  value: 'AAAB',
};
const PAGE = { events: [EVENT], cursor: CURSOR, latestLedger: 9 };

let server: Server | undefined;
const requests: Record<string, unknown>[] = [];

/** An RPC that gives `body` to each request. Without a body it never answers. */
async function rpcThatGives(body?: unknown, status = 200): Promise<StellarRpc> {
  server = createServer(async (request, response) => {
    let text = '';
    for await (const chunk of request) text += chunk;
    requests.push(JSON.parse(text));
    if (body !== undefined) response.writeHead(status).end(JSON.stringify(body));
  });
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return new StellarRpc({
    network: { rpcUrl: `http://127.0.0.1:${port}/KEY` } as StellarRpcNetwork,
  });
}
type StellarRpcNetwork = ConstructorParameters<typeof StellarRpc>[0]['network'];

afterEach(() => {
  requests.length = 0;
  server?.closeAllConnections();
  server?.close();
});

describe('StellarRpc', () => {
  it('asks from a ledger or after a cursor, never both', async () => {
    const rpc = await rpcThatGives({ result: PAGE });
    await rpc.events(['C1', 'C2'], { startLedger: 5 });
    await rpc.events(['C1', 'C2'], { cursor: CURSOR });
    const filters = [{ type: 'contract', contractIds: ['C1', 'C2'] }];
    expect(requests.map((r) => r.params)).toEqual([
      { startLedger: 5, filters, pagination: { limit: 1_000 } },
      { filters, pagination: { cursor: CURSOR, limit: 1_000 } },
    ]);
  });

  it('gives the XDR as text', async () => {
    const rpc = await rpcThatGives({ result: PAGE });
    const { events } = await rpc.events(['C1'], { startLedger: 1 });
    expect(events[0]).toMatchObject({ topic: ['AAAA'], value: 'AAAB' });
  });

  it('reads the range out of a range error', async () => {
    const rpc = await rpcThatGives({
      error: { code: -32600, message: 'startLedger must be within the ledger range: 100 - 250' },
    });
    const error = await rpc.events(['C1'], { startLedger: 1 }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LedgerRangeError);
    expect(error).toMatchObject({ oldest: 100, latest: 250 });
  });

  it('refuses a page with a cursor that does not sort as text', async () => {
    const rpc = await rpcThatGives({ result: { ...PAGE, cursor: '42-1' } });
    await expect(rpc.events(['C1'], { startLedger: 1 })).rejects.toThrow(/getEvents: cursor/);
  });

  it('gives an error without the URL for a bad status', async () => {
    const rpc = await rpcThatGives({}, 503);
    const error = (await rpc.health().catch((e: unknown) => e)) as Error;
    expect(error.message).toBe('RPC getHealth: HTTP 503');
  });

  it('ends a request at once when the process stops', async () => {
    const rpc = await rpcThatGives();
    const stop = new AbortController();
    const request = rpc.health(stop.signal);
    stop.abort();
    await expect(request).rejects.toThrow(/abort/i);
  });
});
