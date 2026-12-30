import { Injectable } from '@nestjs/common';
import { Database } from '../../infra/database/database.ts';
import {
  type Contracts,
  contractsSchema,
  type DeploymentRecord,
  paymentAssetSchema,
  sameContracts,
} from './deployment-record.ts';

export interface ActiveDeployment {
  id: string;
  network: string;
  generation: number;
  contracts: Contracts;
  paymentAsset: DeploymentRecord['paymentAsset'];
}

@Injectable()
export class DeploymentStore {
  constructor(private readonly database: Database) {}

  async active(network: string): Promise<ActiveDeployment | null> {
    const row = await this.database.client.orm.public.Deployment.where({
      network,
      status: 'active',
    }).first();
    return (
      row && {
        id: row.id,
        network: row.network,
        generation: row.generation,
        contracts: contractsSchema.parse(row.contracts),
        paymentAsset: paymentAssetSchema.parse(row.paymentAsset),
      }
    );
  }

  /**
   * Makes the record the active deployment. The same addresses continue the
   * active one. Other addresses make the next generation, and the events of the
   * one before stay.
   *
   * Two processes cannot make the same generation: the database allows one
   * active deployment for each network.
   */
  async activate(network: string, record: DeploymentRecord): Promise<ActiveDeployment> {
    const active = await this.active(network);
    if (active && sameContracts(active.contracts, record.contracts)) return active;

    const generation = (active?.generation ?? 0) + 1;
    const { contracts, paymentAsset, startLedger } = record;
    const id = await this.database.client.transaction(async (tx) => {
      if (active) {
        await tx.orm.public.Deployment.where({ id: active.id }).updateAndCount({
          status: 'retired',
        });
      }
      const row = await tx.orm.public.Deployment.create({
        network,
        generation,
        contracts,
        paymentAsset: { ...paymentAsset },
        startLedger,
        status: 'active',
      });
      await tx.orm.public.LedgerCursor.create({
        deploymentId: row.id,
        cursor: null,
        lastLedger: startLedger === null ? null : startLedger - 1,
        latestLedger: null,
        updatedAt: new Date(),
      });
      return row.id;
    });
    return { id, network, generation, contracts, paymentAsset };
  }
}
