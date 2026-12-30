import { Injectable } from '@nestjs/common';
import type { DescribedEvent } from '@sabai/soroban';
import { Database } from '../../infra/database/database.ts';
import type { RpcEvent } from '../../infra/stellar/stellar-rpc.ts';
import type { Position } from './ledger-position.ts';

/** Another process moved the cursor after this one read it. */
export class CursorMovedError extends Error {
  constructor() {
    super('Another indexer moved the cursor');
  }
}

export interface Gap {
  /** Null if the start is not known. */
  from: number | null;
  to: number;
}

export interface PageToSave {
  deploymentId: string;
  /** The position that the page was read from. */
  from: Position;
  to: { cursor: string; lastLedger: number; latestLedger: number };
  events: { raw: RpcEvent; described: DescribedEvent }[];
  gap: Gap | null;
}

@Injectable()
export class IndexerStore {
  constructor(private readonly database: Database) {}

  async position(deploymentId: string): Promise<Position & { isStopped: boolean }> {
    const { LedgerCursor, EventGap } = this.database.client.orm.public;
    const row = await LedgerCursor.where({ deploymentId }).first();
    if (!row) throw new Error(`deployment ${deploymentId} has no cursor`);
    const reset = await EventGap.where({
      deploymentId,
      reason: 'network_reset',
      resolvedAt: null,
    }).first();
    return { cursor: row.cursor, lastLedger: row.lastLedger, isStopped: reset !== null };
  }

  /**
   * Saves the events, the gap before them and the new position in one
   * transaction. Thus a stop at any moment loses nothing.
   *
   * The position changes only if it is still `from`. Of two indexers with the
   * same page, one saves it and the other one gets CursorMovedError.
   *
   * @returns the number of events that were not in the database
   */
  savePage({ deploymentId, from, to, events, gap }: PageToSave): Promise<number> {
    return this.database.client.transaction(async (tx) => {
      const { RawEvent, EventGap, LedgerCursor } = tx.orm.public;
      const added =
        events.length === 0
          ? 0
          : await RawEvent.createAndCount(
              events.map(({ raw, described }) => ({
                deploymentId,
                eventId: raw.id,
                ledger: raw.ledger,
                closedAt: new Date(raw.ledgerClosedAt),
                contractId: raw.contractId,
                name: described.name,
                txHash: raw.txHash,
                topicsXdr: raw.topic,
                valueXdr: raw.value,
                accounts: described.accounts,
                decodeStatus: described.status,
              })),
              { onConflict: 'skip' },
            );
      if (gap) {
        await EventGap.create({
          deploymentId,
          fromLedger: gap.from,
          toLedger: gap.to,
          reason: 'rpc_retention',
          resolvedAt: null,
        });
      }
      const moved = await LedgerCursor.where({
        deploymentId,
        cursor: from.cursor,
        lastLedger: from.lastLedger,
      }).updateAndCount({ ...to, updatedAt: new Date() });
      if (moved === 0) throw new CursorMovedError();
      return added;
    });
  }

  /** Stops this deployment. A second call changes nothing. */
  async stopAfterReset(deploymentId: string, fromLedger: number): Promise<void> {
    await this.database.client.orm.public.EventGap.createAndCount(
      [{ deploymentId, fromLedger, toLedger: null, reason: 'network_reset', resolvedAt: null }],
      { onConflict: 'skip' },
    );
  }
}
