import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Pool } from 'pg';
import { type Env, readEnv } from '../src/config/env.ts';
import { Database } from '../src/infra/database/database.ts';
import type { StellarRpc } from '../src/infra/stellar/stellar-rpc.ts';
import { DeploymentService } from '../src/modules/deployment/deployment.service.ts';
import { DeploymentStore } from '../src/modules/deployment/deployment.store.ts';
import type { Contracts } from '../src/modules/deployment/deployment-record.ts';
import { IndexerService } from '../src/modules/indexer/indexer.service.ts';
import { IndexerStore } from '../src/modules/indexer/indexer.store.ts';
import { FakeRpc } from './fake-rpc.ts';
import { intDatabaseUrl } from './int-database.ts';

const TESTNET_RECORD = path.resolve(import.meta.dirname, '../../../deployments/testnet.json');

/** A database without rows, a small chain and a deployment record that a test can change. */
export class Stand {
  readonly rpc = new FakeRpc();
  readonly env: Env;
  readonly database: Database;
  readonly sql: Pool;
  contracts: Contracts;

  constructor() {
    const url = intDatabaseUrl();
    const dir = mkdtempSync(path.join(os.tmpdir(), 'sabai-platform-'));
    this.env = readEnv({ DATABASE_URL: url, DEPLOYMENTS_DIR: dir, LOG_LEVEL: 'silent' });
    this.database = new Database({ url, statementTimeoutMs: 10_000 });
    this.sql = new Pool({ connectionString: url });
    this.contracts = JSON.parse(readFileSync(TESTNET_RECORD, 'utf8')).contracts;
  }

  /** Writes the deployment record. */
  deploy({ startLedger, ...contracts }: Partial<Contracts> & { startLedger?: number }): void {
    this.contracts = { ...this.contracts, ...contracts };
    const record = { contracts: this.contracts, startLedger };
    writeFileSync(this.env.deploymentFile, JSON.stringify(record));
  }

  async clear(): Promise<void> {
    await this.sql.query('TRUNCATE deployments CASCADE');
  }

  async close(): Promise<void> {
    await this.sql.end();
    await this.database.onApplicationShutdown();
  }

  /** A process that started now: it knows only what the database has. */
  indexer(rpc: FakeRpc = this.rpc): IndexerService {
    return new IndexerService(
      rpc as unknown as StellarRpc,
      new DeploymentService(this.env, new DeploymentStore(this.database)),
      new IndexerStore(this.database),
    );
  }

  async rows<T = Record<string, unknown>>(sql: string): Promise<T[]> {
    return (await this.sql.query(sql)).rows as T[];
  }

  async eventIds(): Promise<string[]> {
    const rows = await this.rows<{ event_id: string }>(
      'SELECT event_id FROM raw_events ORDER BY event_id',
    );
    return rows.map((row) => row.event_id);
  }

  gaps() {
    return this.rows(
      'SELECT from_ledger::int AS from, to_ledger::int AS to, reason FROM event_gaps ORDER BY detected_at',
    );
  }

  async cursor() {
    const [row] = await this.rows<{ cursor: string | null; last: number | null; updated: Date }>(
      `SELECT cursor, last_ledger::int AS last, updated_at AS updated FROM ledger_cursor
       JOIN deployments d ON d.id = deployment_id WHERE d.status = 'active'`,
    );
    if (!row) throw new Error('no cursor');
    return row;
  }
}

/** Runs the indexer until it is at the end of the chain. */
export async function catchUp(indexer: IndexerService): Promise<void> {
  for (let i = 0; i < 200; i++) if ((await indexer.step()) > 0) return;
  throw new Error('the indexer does not reach the end');
}
