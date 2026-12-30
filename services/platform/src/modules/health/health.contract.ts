import { z } from 'zod';
import { contractsSchema, paymentAssetSchema } from '../deployment/deployment-record.ts';

export const healthBody = z.object({ status: z.literal('ok') }).meta({ id: 'Health' });
export const readyBody = z.object({ status: z.literal('ready') }).meta({ id: 'Ready' });

const ledger = z.number().int().min(0).max(4_294_967_295).nullable();

export const INDEXER_STATES = ['running', 'late', 'stopped'] as const;
export type IndexerState = (typeof INDEXER_STATES)[number];

export const statusBody = z
  .object({
    network: z.string(),
    generation: z.number().int().min(1).max(2_147_483_647).meta({
      description: 'The number of the deployment. It grows with each new set of contracts.',
    }),
    contracts: contractsSchema.meta({ id: 'Contracts' }),
    paymentAsset: paymentAssetSchema.meta({ id: 'PaymentAsset' }),
    indexer: z
      .object({
        state: z.enum(INDEXER_STATES).meta({
          description:
            'running: there was progress in the last 2 minutes. late: there was none. stopped: the network was reset, and the indexer waits for a new deployment.',
        }),
        lastLedger: ledger.meta({ description: 'The last ledger that was read to its end.' }),
        latestLedger: ledger.meta({
          description: 'The newest ledger of the network that the indexer saw.',
        }),
        lag: ledger.meta({ description: 'The ledgers between the two.' }),
        updatedAt: z.iso.datetime(),
      })
      .meta({ id: 'Indexer' }),
    gaps: z
      .array(
        z
          .object({
            fromLedger: ledger.meta({ description: 'Null if the start is not known.' }),
            toLedger: ledger.meta({ description: 'Null while the end is not known.' }),
            reason: z.enum(['rpc_retention', 'network_reset']),
            detectedAt: z.iso.datetime(),
          })
          .meta({ id: 'Gap' }),
      )
      .meta({ description: 'The newest 100 ranges of ledgers whose events are missing.' }),
  })
  .meta({ id: 'Status' });

export type StatusBody = z.infer<typeof statusBody>;
