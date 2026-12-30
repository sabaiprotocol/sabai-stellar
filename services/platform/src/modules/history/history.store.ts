import { Injectable } from '@nestjs/common';
import { Database } from '../../infra/database/database.ts';

export interface EventsFilter {
  deploymentId: string;
  contractId?: string | undefined;
  name?: string | undefined;
  /** An address in the topics or in the data. */
  account?: string | undefined;
  /** Only events before this id. */
  before?: string | undefined;
  limit: number;
}

export interface StoredEvent {
  eventId: string;
  ledger: number;
  closedAt: Date;
  contractId: string;
  txHash: string;
  topicsXdr: readonly string[];
  valueXdr: string;
}

@Injectable()
export class HistoryStore {
  constructor(private readonly database: Database) {}

  /** The newest events first. */
  async list(filter: EventsFilter): Promise<StoredEvent[]> {
    const { deploymentId, contractId, name, account, before, limit } = filter;
    let events = this.database.client.orm.public.RawEvent.where({ deploymentId });
    if (contractId !== undefined) events = events.where({ contractId });
    if (name !== undefined) events = events.where({ name });
    if (before !== undefined) events = events.where((event) => event.eventId.lt(before));
    if (account !== undefined) {
      // `@>` is the operator that the GIN index serves.
      events = events.where((event, { fns }) =>
        fns.raw`${event.accounts} @> ARRAY[${account}]::text[]`.returns('pg/bool@1'),
      );
    }
    return events
      .orderBy((event) => event.eventId.desc())
      .limit(limit)
      .all();
  }
}
