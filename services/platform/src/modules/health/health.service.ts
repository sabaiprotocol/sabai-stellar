import { Injectable } from '@nestjs/common';
import { ApiError } from '../../common/api-error.ts';
import { DeploymentService } from '../deployment/deployment.service.ts';
import type { IndexerState, StatusBody } from './health.contract.ts';
import { HealthStore, type IndexerRow } from './health.store.ts';

/** The indexer makes progress every 5 seconds. After this time something is wrong. */
export const LATE_AFTER_MS = 120_000;

function stateOf(row: IndexerRow, isStopped: boolean): IndexerState {
  if (isStopped) return 'stopped';
  return Date.now() - row.updatedAt.getTime() > LATE_AFTER_MS ? 'late' : 'running';
}

@Injectable()
export class HealthService {
  constructor(
    private readonly deployments: DeploymentService,
    private readonly store: HealthStore,
  ) {}

  async status(): Promise<StatusBody> {
    const { id, network, generation, contracts, paymentAsset } = await this.deployments.active();
    const { row, state } = await this.indexer(id);
    const { lastLedger, latestLedger, updatedAt } = row;
    const gaps = await this.store.gaps(id);
    return {
      network,
      generation,
      contracts,
      paymentAsset,
      indexer: {
        state,
        lastLedger,
        latestLedger,
        lag:
          lastLedger === null || latestLedger === null
            ? null
            : Math.max(0, latestLedger - lastLedger),
        updatedAt: updatedAt.toISOString(),
      },
      gaps: gaps.map(({ fromLedger, toLedger, reason, detectedAt }) => ({
        fromLedger,
        toLedger,
        reason,
        detectedAt: detectedAt.toISOString(),
      })),
    };
  }

  /** @throws ApiError `unavailable` if the data is missing or old */
  async checkReady(): Promise<void> {
    const { id } = await this.deployments.active();
    const { state } = await this.indexer(id);
    if (state === 'stopped') {
      throw new ApiError('unavailable', 'The network was reset. The indexer waits');
    }
    if (state === 'late') {
      throw new ApiError('unavailable', 'The indexer has made no progress for 2 minutes');
    }
  }

  private async indexer(deploymentId: string): Promise<{ row: IndexerRow; state: IndexerState }> {
    const row = await this.store.indexer(deploymentId);
    if (!row) throw new Error(`deployment ${deploymentId} has no cursor`);
    return { row, state: stateOf(row, await this.store.isStopped(deploymentId)) };
  }
}
