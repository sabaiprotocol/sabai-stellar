import { inspect } from 'node:util';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ROUTES } from '../../../openapi/routes.ts';
import { ALICE, BOB, rpcEvent, xdrOf } from '../../../test/fake-rpc.ts';
import { catchUp, Stand } from '../../../test/stand.ts';
import { Database } from '../../infra/database/database.ts';
import { createHttpApp } from '../../platform/http-app.ts';
import { ApiModule } from './api.module.ts';

let stand: Stand;
let app: NestFastifyApplication;

async function start(env = stand.env): Promise<NestFastifyApplication> {
  const started = await createHttpApp(ApiModule.forRoot(env), env);
  await started.init();
  await started.getHttpAdapter().getInstance().ready();
  return started;
}

/** Each good answer must be what the OpenAPI file promises. */
async function get(url: string) {
  const response = await app.inject({ url });
  const path = url.split('?')[0] ?? '';
  const route = ROUTES.find((r) =>
    new RegExp(`^${r.path.replace(/\{\w+\}/g, '[^/]+')}$`).test(path),
  );
  const body = response.json();
  if (response.statusCode === 200) {
    const parsed = route?.response.safeParse(body);
    expect(parsed?.error, url).toBeUndefined();
    // A field that the schema does not have would be lost here.
    expect(parsed?.data).toEqual(body);
  }
  return { status: response.statusCode, body, headers: response.headers };
}

const ids = (body: { items: { id: string }[] }) => body.items.map((item) => item.id);

beforeAll(async () => {
  stand = new Stand();
  await stand.clear();
  app = await start();
});
afterAll(async () => {
  await app.close();
  await stand.clear();
  await stand.close();
});

describe('before the first run of the indexer', () => {
  it('is alive but not ready', async () => {
    expect(await get('/health')).toMatchObject({ status: 200, body: { status: 'ok' } });
    for (const url of ['/ready', '/v1/status', '/v1/events']) {
      expect(await get(url)).toMatchObject({
        status: 503,
        body: { error: { code: 'unavailable' } },
      });
    }
  });
});

describe('the API', () => {
  beforeAll(async () => {
    const { rpc } = stand;
    stand.deploy({ startLedger: 100 });
    rpc.oldest = 110;
    rpc.latest = 400;
    const { assetSale, rewards } = stand.contracts;
    rpc.chain = [
      ...[0, 1, 2, 3].map((i) => rpcEvent(assetSale, 120, i, xdrOf.buy(ALICE, BigInt(i + 1)))),
      rpcEvent(assetSale, 130, 0, xdrOf.buy(BOB, 2n ** 100n)),
      rpcEvent(rewards, 140, 0, xdrOf.fromTheFuture(BOB)),
    ];
    await catchUp(stand.indexer());
  });

  const newestFirst = () => stand.rpc.chain.map((e) => e.id).reverse();

  it('shows the state of the indexer', async () => {
    expect((await get('/ready')).status).toBe(200);
    const { body } = await get('/v1/status');
    expect(body).toMatchObject({
      network: 'testnet',
      generation: 1,
      contracts: { rewards: stand.contracts.rewards },
      paymentAsset: { code: 'XLM', issuer: null },
      indexer: { state: 'running', lastLedger: 400, latestLedger: 400, lag: 0 },
      gaps: [{ fromLedger: 100, toLedger: 109, reason: 'rpc_retention' }],
    });
    expect(body.contracts).not.toHaveProperty('nativeSac');
  });

  it('gives decoded and raw events, the newest first', async () => {
    const { body } = await get('/v1/events');
    expect(ids(body)).toEqual(newestFirst());
    expect(body.nextCursor).toBeNull();
    expect(body.items[0]).toMatchObject({
      contract: 'rewards',
      status: 'unknown',
      name: 'not_known_yet',
      topicsXdr: [expect.any(String), expect.any(String)],
      valueXdr: expect.any(String),
    });
    expect(body.items[1]).toEqual({
      id: stand.rpc.chain[4]?.id,
      ledger: 130,
      closedAt: '2026-12-26T13:19:15Z',
      txHash: stand.rpc.chain[4]?.txHash,
      contract: 'assetSale',
      status: 'decoded',
      name: 'buy',
      fields: {
        buyer: BOB,
        amount: (2n ** 100n).toString(),
        cost: (2n ** 100n * 100n).toString(),
        commission: '2',
      },
    });
  });

  it('pages without a loss or a repeat, also when new events come', async () => {
    const seen: string[] = [];
    const expected = newestFirst();
    let url = '/v1/events?limit=2';
    for (let page = 0; page < 10; page++) {
      const { body } = await get(url);
      seen.push(...ids(body));
      if (page === 0) {
        const { rpc, contracts } = stand;
        rpc.chain.push(rpcEvent(contracts.assetSale, 401, 0, xdrOf.buy(BOB, 1n)));
        rpc.latest = 401;
        await catchUp(stand.indexer());
      }
      if (!body.nextCursor) break;
      url = `/v1/events?limit=2&cursor=${body.nextCursor}`;
    }
    expect(seen).toEqual(expected);
  });

  it('filters by contract, name and address', async () => {
    const count = async (url: string) => ids((await get(url)).body).length;
    expect(await count('/v1/events?contract=rewards')).toBe(1);
    expect(await count('/v1/events?contract=exchange')).toBe(0);
    expect(await count('/v1/events?name=buy')).toBe(6);
    expect(await count('/v1/events?contract=rewards&name=buy')).toBe(0);
    expect(await count(`/v1/accounts/${ALICE}/events`)).toBe(4);
    expect(await count(`/v1/accounts/${BOB}/events`)).toBe(3);
    expect(await count(`/v1/accounts/${stand.contracts.registry}/events`)).toBe(0);
  });

  it.each([
    '/v1/events?limit=0',
    '/v1/events?limit=201',
    '/v1/events?limit=1e2',
    '/v1/events?limit=1&limit=2',
    '/v1/events?contract=nativeSac',
    '/v1/events?name=a-b',
    '/v1/events?cursor=x',
    '/v1/events?cursor=',
    '/v1/events?acount=G',
    '/v1/accounts/G123/events',
    `/v1/accounts/${ALICE.toLowerCase()}/events`,
    '/v1/accounts/%00/events',
    '/v1/accounts/%zz/events',
  ])('refuses %s', async (url) => {
    const { status, body } = await get(url);
    expect(status).toBe(400);
    expect(body).toEqual({
      error: { code: 'invalid_request', message: expect.any(String) },
    });
  });

  it('answers 404 to another path and to another method', async () => {
    expect(await get('/v1/none')).toMatchObject({
      status: 404,
      body: { error: { code: 'not_found' } },
    });
    expect((await app.inject({ method: 'POST', url: '/v1/events' })).statusCode).toBe(404);
  });

  it('gives CORS only to the origins of the settings', async () => {
    const headers = { origin: 'https://a.example.com' };
    expect((await app.inject({ url: '/health', headers })).headers).not.toHaveProperty(
      'access-control-allow-origin',
    );
    const other = await start({ ...stand.env, corsOrigins: ['https://a.example.com'] });
    const allowed = (origin: string) =>
      other
        .inject({ url: '/health', headers: { origin } })
        .then((r) => r.headers['access-control-allow-origin']);
    expect(await allowed('https://a.example.com')).toBe('https://a.example.com');
    expect(await allowed('https://b.example.com')).toBeUndefined();
    await other.close();
  });

  it('is not ready when the indexer makes no progress', async () => {
    await stand.sql.query("UPDATE ledger_cursor SET updated_at = now() - interval '3 minutes'");
    expect(await get('/ready')).toMatchObject({ status: 503 });
    expect((await get('/v1/status')).body.indexer.state).toBe('late');
    // The history that it has stays available.
    expect((await get('/v1/events')).status).toBe(200);
  });

  it('gives the page without an event of a different contract', async () => {
    const all = ids((await get('/v1/events')).body);
    await stand.sql.query(
      `INSERT INTO raw_events SELECT (jsonb_populate_record(e, jsonb_build_object(
         'event_id', left(event_id, -1) || '9', 'contract_id', 'C-OTHER'))).*
       FROM raw_events e WHERE event_id = '${all[0]}'`,
    );
    const page = await get('/v1/events');
    await stand.sql.query("DELETE FROM raw_events WHERE contract_id = 'C-OTHER'");
    expect(page.status).toBe(200);
    expect(ids(page.body)).toEqual(all);
  });

  it('works with a database user that can only read', async () => {
    const url = new URL(stand.env.databaseUrl);
    url.searchParams.set('options', '-c default_transaction_read_only=on');
    await stand.sql.query('UPDATE ledger_cursor SET updated_at = now()');
    const reader = await start({ ...stand.env, databaseUrl: url.href });
    // The setting works: this database user cannot write (SQLSTATE 25006).
    const write = reader
      .get(Database)
      .client.orm.public.EventGap.where({ reason: 'rpc_retention' })
      .updateAndCount({ resolvedAt: null });
    expect(inspect(await write.catch((e: unknown) => e))).toContain('25006');
    for (const path of ['/ready', '/v1/status', '/v1/events', `/v1/accounts/${BOB}/events`]) {
      expect((await reader.inject({ url: path })).statusCode, path).toBe(200);
    }
    await reader.close();
  });

  it('is not ready after a reset, and refuses an old cursor after a new deployment', async () => {
    const { nextCursor } = (await get('/v1/events?limit=1')).body;
    await stand.sql.query(
      `INSERT INTO event_gaps (id, deployment_id, from_ledger, reason)
       SELECT gen_random_uuid(), id, 402, 'network_reset' FROM deployments`,
    );
    expect((await get('/ready')).status).toBe(503);
    expect((await get('/v1/status')).body.indexer.state).toBe('stopped');

    // A gap that a person resolved is not in the status.
    await stand.sql.query(
      "UPDATE event_gaps SET resolved_at = now() WHERE reason = 'network_reset'",
    );
    const { gaps } = (await get('/v1/status')).body;
    expect(gaps.map((g: { reason: string }) => g.reason)).toEqual(['rpc_retention']);

    stand.deploy({ rewards: stand.contracts.registry, startLedger: 401 });
    await catchUp(stand.indexer());
    expect((await get('/ready')).status).toBe(200);
    expect((await get(`/v1/events?cursor=${nextCursor}`)).status).toBe(400);
    // Only the events of the new deployment.
    expect(ids((await get('/v1/events')).body)).toHaveLength(1);
  });
});

it('answers 503 when the database is down', async () => {
  const down = await start({ ...stand.env, databaseUrl: 'postgresql://u:pw@127.0.0.1:1/none' });
  const response = await down.inject({ url: '/v1/events' });
  expect(response.statusCode).toBe(503);
  expect(response.body).not.toMatch(/127|pw|connect/);
  await down.close();
});
