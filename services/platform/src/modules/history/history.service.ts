import { Injectable } from '@nestjs/common';
import { describeEvent } from '@sabai/soroban';
import { DeploymentService } from '../deployment/deployment.service.ts';
import type { ActiveDeployment } from '../deployment/deployment.store.ts';
import type { EventBody, EventsPageBody } from './history.contract.ts';
import { HistoryStore, type StoredEvent } from './history.store.ts';
import { decodeCursor, encodeCursor } from './page-cursor.ts';

export interface HistoryRequest {
  contract?: keyof ActiveDeployment['contracts'] | undefined;
  name?: string | undefined;
  account?: string | undefined;
  cursor?: string | undefined;
  limit: number;
}

@Injectable()
export class HistoryService {
  constructor(
    private readonly deployments: DeploymentService,
    private readonly store: HistoryStore,
  ) {}

  async list({ contract, name, account, cursor, limit }: HistoryRequest): Promise<EventsPageBody> {
    const { id, generation, contracts } = await this.deployments.active();
    const rows = await this.store.list({
      deploymentId: id,
      contractId: contract && contracts[contract],
      name,
      account,
      before: cursor === undefined ? undefined : decodeCursor(generation, cursor),
      // One more row shows if there is a next page.
      limit: limit + 1,
    });
    const page = rows.slice(0, limit);
    const last = rows.length > limit ? page.at(-1) : undefined;
    return {
      items: page.flatMap((row) => toBody(contracts, row) ?? []),
      nextCursor: last ? encodeCursor(generation, last.eventId) : null,
    };
  }
}

/**
 * The event as the API shows it. The fields are decoded here and not when the
 * indexer stores the event. Thus a better decoder also reads the old events.
 * Null for a contract that is not ours. The indexer does not store such an event,
 * and one bad row must not break the page.
 */
function toBody(contracts: ActiveDeployment['contracts'], row: StoredEvent): EventBody | null {
  const contract = (Object.keys(contracts) as (keyof typeof contracts)[]).find(
    (key) => contracts[key] === row.contractId,
  );
  if (!contract) return null;
  const base = {
    id: row.eventId,
    ledger: row.ledger,
    closedAt: row.closedAt.toISOString().replace('.000Z', 'Z'),
    txHash: row.txHash,
    contract,
  };
  const event = describeEvent(contracts, {
    contractId: row.contractId,
    topics: row.topicsXdr,
    value: row.valueXdr,
  });
  if (event.status !== 'decoded') {
    const { status, name } = event;
    return { ...base, status, name, topicsXdr: [...row.topicsXdr], valueXdr: row.valueXdr };
  }
  const fields = Object.fromEntries(
    Object.entries(event.fields).map(([name, value]) => [
      name,
      typeof value === 'bigint' ? value.toString() : value,
    ]),
  );
  return { ...base, status: 'decoded', name: event.name, fields };
}
