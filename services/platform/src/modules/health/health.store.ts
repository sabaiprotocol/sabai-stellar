import { Injectable } from '@nestjs/common';
import { Database } from '../../infra/database/database.ts';

export interface IndexerRow {
  lastLedger: number | null;
  latestLedger: number | null;
  updatedAt: Date;
}

export interface GapRow {
  fromLedger: number | null;
  toLedger: number | null;
  reason: 'rpc_retention' | 'network_reset';
  detectedAt: Date;
}

@Injectable()
export class HealthStore {
  constructor(private readonly database: Database) {}

  indexer(deploymentId: string): Promise<IndexerRow | null> {
    return this.database.client.orm.public.LedgerCursor.where({ deploymentId }).first();
  }

  /** The newest gaps first, without the ones that a person resolved. */
  async gaps(deploymentId: string): Promise<GapRow[]> {
    return this.database.client.orm.public.EventGap.where({ deploymentId, resolvedAt: null })
      .orderBy((gap) => gap.detectedAt.desc())
      .limit(100)
      .all();
  }

  async isStopped(deploymentId: string): Promise<boolean> {
    const reset = await this.database.client.orm.public.EventGap.where({
      deploymentId,
      reason: 'network_reset',
      resolvedAt: null,
    }).first();
    return reset !== null;
  }
}
