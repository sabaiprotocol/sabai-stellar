import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { ALICE, BOB, endOf, FakeRpc, rpcEvent, xdrOf } from '../../../test/fake-rpc.ts';
import { catchUp, Stand } from '../../../test/stand.ts';
import { PAGE_LIMIT } from '../../infra/stellar/stellar-rpc.ts';
import { TIP_PAUSE_MS } from './indexer.service.ts';
import { RESET_LEDGERS } from './ledger-position.ts';

let stand: Stand;
const stands: Stand[] = [];

beforeEach(async () => {
  stand = new Stand();
  stands.push(stand);
  await stand.clear();
  stand.deploy({ startLedger: 100 });
  stand.rpc.latest = 1_000;
  stand.rpc.chain = [120, 120, 120, 350, 351, 999].map((ledger, i) =>
    rpcEvent(stand.contracts.assetSale, ledger, i, xdrOf.buy(ALICE, BigInt(i + 1))),
  );
});
afterAll(async () => {
  await stand.clear();
  for (const s of stands) await s.close();
});

const allIds = () => stand.rpc.chain.map((e) => e.id);

describe('the indexer', () => {
  it('stores each event one time, from the first ledger to the last', async () => {
    await catchUp(stand.indexer());
    expect(await stand.eventIds()).toEqual(allIds());
    expect(stand.rpc.starts[0]).toEqual({ startLedger: 100 });
    expect(await stand.cursor()).toMatchObject({ cursor: endOf(1_000), last: 1_000 });
    expect(await stand.gaps()).toEqual([]);

    const [row] = await stand.rows(
      'SELECT name, accounts, decode_status, ledger::int, contract_id FROM raw_events LIMIT 1',
    );
    expect(row).toEqual({
      name: 'buy',
      accounts: [ALICE],
      decode_status: 'decoded',
      ledger: 120,
      contract_id: stand.contracts.assetSale,
    });
  });

  it('continues inside a ledger when a page is full', async () => {
    stand.rpc.pageLimit = 2;
    const indexer = stand.indexer();
    await indexer.step();
    // Two of the three events of the ledger 120: this ledger is not complete.
    expect(await stand.cursor()).toMatchObject({ last: 119 });
    await catchUp(stand.indexer());
    expect(await stand.eventIds()).toEqual(allIds());
  });

  it('loses and repeats nothing when it stops after any page', async () => {
    stand.rpc.pageLimit = 2;
    for (let i = 0; i < 30; i++) await stand.indexer().step();
    expect(await stand.eventIds()).toEqual(allIds());
  });

  it('saves nothing of a page if the save fails', async () => {
    const [first] = stand.rpc.chain;
    if (!first) throw new Error('no event');
    // The second event breaks the insert, after the start of the transaction.
    stand.rpc.chain[1] = { ...first, id: stand.rpc.chain[1]?.id ?? '', value: 'a\u0000b' };
    await expect(stand.indexer().step()).rejects.toThrow();
    expect(await stand.eventIds()).toEqual([]);
    expect(await stand.cursor()).toMatchObject({ cursor: null, last: 99 });
  });

  it('skips the events that it has', async () => {
    await catchUp(stand.indexer());
    await stand.sql.query('UPDATE ledger_cursor SET cursor = NULL, last_ledger = 99');
    await catchUp(stand.indexer());
    expect(await stand.eventIds()).toEqual(allIds());
  });

  it('lets only one of two indexers save a page', async () => {
    const other = stand.indexer(Object.assign(new FakeRpc(), { ...stand.rpc, before: () => {} }));
    let once = true;
    stand.rpc.before = async () => {
      if (once) await catchUp(other);
      once = false;
    };
    expect(await stand.indexer().step()).toBe(TIP_PAUSE_MS);
    // The slow one read ledgers 100-200. It must not move the cursor back.
    expect(await stand.cursor()).toMatchObject({ last: 1_000 });
    expect(await stand.eventIds()).toEqual(allIds());
  });

  it('does not take empty pages for the end', async () => {
    stand.rpc.scan = 50;
    stand.rpc.chain = [rpcEvent(stand.contracts.exchange, 999, 0, xdrOf.fromTheFuture(BOB))];
    await catchUp(stand.indexer());
    expect(stand.rpc.starts.length).toBeGreaterThan(12);
    expect(await stand.eventIds()).toEqual(allIds());
  });

  it('stores a full page of RPC in one step', async () => {
    stand.rpc.chain = Array.from({ length: PAGE_LIMIT + 1 }, (_, i) =>
      rpcEvent(stand.contracts.assetSale, 150, i, xdrOf.buy(ALICE, BigInt(i + 1))),
    );
    // A full page is not the end, also when it is at the end of the network.
    stand.rpc.latest = 150;
    expect(await stand.indexer().step()).toBe(0);
    expect(await stand.eventIds()).toHaveLength(PAGE_LIMIT);
    await catchUp(stand.indexer());
    expect(await stand.eventIds()).toEqual(allIds());
  });

  it('loses and repeats nothing with three indexers and an RPC that breaks', async () => {
    const { contracts } = stand;
    const chain = Array.from({ length: 60 }, (_, i) =>
      rpcEvent(contracts.assetSale, 110 + Math.floor(i / 7) * 90, i, xdrOf.buy(ALICE, 1n)),
    );
    stand.rpc.chain = chain;
    let requests = 0;
    const work = async (slowness: number) => {
      const rpc = Object.assign(new FakeRpc(), { ...stand.rpc, pageLimit: 3, starts: [] });
      rpc.before = async () => {
        await new Promise((resolve) => setTimeout(resolve, slowness));
        if (++requests % 5 === 0) throw new Error('RPC is down');
      };
      // Each step is a new process.
      for (let i = 0; i < 40; i++)
        await stand
          .indexer(rpc)
          .step()
          .catch(() => {});
    };
    await Promise.all([work(1), work(3), work(7)]);
    await catchUp(stand.indexer());
    expect(await stand.eventIds()).toEqual(allIds());
    expect(await stand.gaps()).toEqual([]);
    expect(await stand.cursor()).toMatchObject({ last: 1_000 });
  });

  it('stores nothing of a page that does not agree with the question', async () => {
    await stand.indexer().step();
    const before = { ids: await stand.eventIds(), cursor: await stand.cursor() };
    const foreign = { ...stand.contracts, assetSale: 'C-OTHER' }.assetSale;
    const good = rpcEvent(stand.contracts.assetSale, 210, 0, xdrOf.buy(ALICE, 1n));
    const bad = rpcEvent(foreign, 220, 0, xdrOf.buy(ALICE, 1n));
    for (const page of [
      { events: [good, bad], cursor: endOf(300), latestLedger: 1_000 },
      { events: [], cursor: endOf(2_000_000_000), latestLedger: 1_000 },
    ]) {
      const rpc = new FakeRpc();
      rpc.events = async () => page;
      await expect(stand.indexer(rpc).step()).rejects.toThrow(/^RPC getEvents/);
    }
    expect({ ids: await stand.eventIds(), cursor: await stand.cursor() }).toEqual(before);
    expect(await stand.gaps()).toEqual([]);
    await catchUp(stand.indexer());
    expect(await stand.eventIds()).toEqual(allIds());
  });

  it('stores an event that it cannot decode, with its addresses', async () => {
    stand.rpc.chain = [
      rpcEvent(stand.contracts.rewards, 150, 0, xdrOf.fromTheFuture(BOB)),
      { ...rpcEvent(stand.contracts.rewards, 150, 1, xdrOf.buy(BOB, 1n)), topic: ['broken'] },
      rpcEvent(stand.contracts.assetSale, 150, 2, xdrOf.buy(ALICE, 1n)),
    ];
    await catchUp(stand.indexer());
    expect(
      await stand.rows('SELECT name, accounts, decode_status FROM raw_events ORDER BY event_id'),
    ).toEqual([
      { name: 'not_known_yet', accounts: [BOB], decode_status: 'unknown' },
      { name: null, accounts: [], decode_status: 'failed' },
      { name: 'buy', accounts: [ALICE], decode_status: 'decoded' },
    ]);
  });

  it('does not report progress when no ledger closed', async () => {
    await catchUp(stand.indexer());
    const before = await stand.cursor();
    expect(await stand.indexer().step()).toBe(TIP_PAUSE_MS);
    expect(await stand.cursor()).toEqual(before);

    stand.rpc.latest++;
    await stand.indexer().step();
    const after = await stand.cursor();
    expect(after.last).toBe(1_001);
    expect(after.updated.getTime()).toBeGreaterThan(before.updated.getTime());
  });

  it('does not go back with a node that is behind', async () => {
    await catchUp(stand.indexer());
    stand.rpc.latest = 990;
    expect(await stand.indexer().step()).toBe(TIP_PAUSE_MS);
    expect(await stand.cursor()).toMatchObject({ last: 1_000 });
    expect(await stand.gaps()).toEqual([]);
  });
});

describe('a gap', () => {
  it('is from the unknown start if the record has no first ledger', async () => {
    stand.deploy({});
    stand.rpc.oldest = 300;
    await catchUp(stand.indexer());
    expect(await stand.gaps()).toEqual([{ from: null, to: 299, reason: 'rpc_retention' }]);
    expect(await stand.eventIds()).toEqual(allIds().slice(3));
  });

  it('does not exist if RPC has the network from its first ledger', async () => {
    stand.deploy({});
    await catchUp(stand.indexer());
    expect(await stand.gaps()).toEqual([]);
    expect(await stand.eventIds()).toEqual(allIds());
  });

  it('is what RPC lost while the indexer did not run', async () => {
    await stand.indexer().step();
    expect(await stand.cursor()).toMatchObject({ last: 200 });
    stand.rpc.oldest = 351;
    await catchUp(stand.indexer());
    expect(await stand.gaps()).toEqual([{ from: 201, to: 350, reason: 'rpc_retention' }]);
    expect(await stand.eventIds()).toEqual([...allIds().slice(0, 3), ...allIds().slice(4)]);
  });

  it('starts with the ledger that was read only in part', async () => {
    stand.rpc.pageLimit = 2;
    await stand.indexer().step();
    // Two of the three events of the ledger 120 are here. The third one is lost.
    stand.rpc.oldest = 121;
    await catchUp(stand.indexer());
    expect(await stand.gaps()).toEqual([{ from: 120, to: 120, reason: 'rpc_retention' }]);
    expect(await stand.eventIds()).toEqual([...allIds().slice(0, 2), ...allIds().slice(3)]);
  });

  it('is not there if RPC still has the next ledger', async () => {
    await stand.indexer().step();
    expect(await stand.cursor()).toMatchObject({ last: 200 });
    stand.rpc.oldest = 201;
    await catchUp(stand.indexer());
    expect(await stand.gaps()).toEqual([]);
    expect(await stand.eventIds()).toEqual(allIds());
  });

  it('is full if the range moves again before the page', async () => {
    await stand.indexer().step();
    stand.rpc.oldest = 301;
    let requests = 0;
    stand.rpc.before = () => {
      if (++requests === 2) stand.rpc.oldest = 340;
    };
    await expect(stand.indexer().step()).rejects.toThrow(/340/);
    expect(await stand.gaps()).toEqual([]);
    await catchUp(stand.indexer());
    expect(await stand.gaps()).toEqual([{ from: 201, to: 339, reason: 'rpc_retention' }]);
  });
});

describe('a reset of the network', () => {
  beforeEach(async () => {
    stand.rpc.latest = 5_000;
    await catchUp(stand.indexer());
    stand.rpc.latest = 5_000 - RESET_LEDGERS - 10;
  });

  it('stops the indexer until there is a new deployment', async () => {
    const indexer = stand.indexer();
    await indexer.step();
    await indexer.step();
    await stand.indexer().step();
    expect(await stand.gaps()).toEqual([{ from: 5_001, to: null, reason: 'network_reset' }]);

    const old = await stand.eventIds();
    stand.deploy({ rewards: stand.contracts.registry, startLedger: 50 });
    stand.rpc.latest = 60;
    stand.rpc.chain = [rpcEvent(stand.contracts.assetSale, 55, 0, xdrOf.buy(BOB, 1n))];
    await catchUp(indexer);
    expect(await stand.eventIds()).toHaveLength(old.length + 1);
    expect(
      await stand.rows('SELECT generation, status FROM deployments ORDER BY generation'),
    ).toEqual([
      { generation: 1, status: 'retired' },
      { generation: 2, status: 'active' },
    ]);
  });

  it('is not a node that stopped', async () => {
    stand.rpc.age = 3_600;
    await stand.indexer().step();
    expect(await stand.gaps()).toEqual([]);
  });

  it('ends when a person marks the gap as resolved', async () => {
    await stand.indexer().step();
    stand.rpc.latest = 5_100;
    await stand.sql.query('UPDATE event_gaps SET resolved_at = now()');
    await catchUp(stand.indexer());
    expect(await stand.cursor()).toMatchObject({ last: 5_100 });
  });
});

describe('the process', () => {
  it('starts one deployment when two indexers start together', async () => {
    await Promise.allSettled([stand.indexer().step(), stand.indexer().step()]);
    expect(await stand.rows('SELECT generation FROM deployments')).toEqual([{ generation: 1 }]);
  });

  it('continues after an error of RPC, and stops when it is told to', async () => {
    let requests = 0;
    stand.rpc.before = () => {
      if (++requests === 1) throw new Error('RPC is down');
    };
    const indexer = stand.indexer();
    indexer.onApplicationBootstrap();
    await expect.poll(() => stand.eventIds(), { timeout: 10_000 }).toEqual(allIds());
    const start = Date.now();
    await indexer.onModuleDestroy();
    // It was in the 5-second pause at the end of the chain.
    expect(Date.now() - start).toBeLessThan(1_000);
    const { length } = stand.rpc.starts;
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(stand.rpc.starts).toHaveLength(length);
  });
});
