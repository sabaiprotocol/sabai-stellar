import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import postgres from '@prisma/orm-postgres/runtime';
import { contractFromJson } from '@prisma/orm-postgres/static';
import { Pool } from 'pg';
import { errorText } from '../../common/redact.ts';
import type { Contract } from './contract.d.ts';
import contractJson from './contract.json' with { type: 'json' };

const contract = contractFromJson<Contract>(contractJson);

export interface DatabaseOptions {
  url: string;
  /** PostgreSQL stops a statement after this time. */
  statementTimeoutMs: number;
}

/** The injection token of `DatabaseOptions`. */
export const DATABASE_OPTIONS = Symbol('DATABASE_OPTIONS');

const client = (pool: Pool) => postgres({ contract, pg: pool });

/**
 * The connection to PostgreSQL. Only the `*.store.ts` files use it, so a change
 * of the ORM stays in them and in this folder.
 */
@Injectable()
export class Database implements OnApplicationShutdown {
  private readonly pool: Pool;
  readonly client: ReturnType<typeof client>;

  constructor(@Inject(DATABASE_OPTIONS) { url, statementTimeoutMs }: DatabaseOptions) {
    // `pg` has no time limits of its own: without them, a database that does
    // not answer holds each request forever.
    this.pool = new Pool({
      connectionString: url,
      connectionTimeoutMillis: 5_000,
      statement_timeout: statementTimeoutMs,
      query_timeout: statementTimeoutMs + 5_000,
      idle_in_transaction_session_timeout: 60_000,
      keepAlive: true,
    });
    // An idle connection that breaks. Without a listener it stops the process.
    const logger = new Logger(Database.name);
    this.pool.on('error', (error) => logger.warn(`Idle connection lost: ${errorText(error)}`));
    this.client = client(this.pool);
  }

  /** The last phase of a shutdown: the requests and the indexer have ended before it. */
  async onApplicationShutdown(): Promise<void> {
    await this.client.close();
    await this.pool.end();
  }
}
