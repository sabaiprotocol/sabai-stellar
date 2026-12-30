import { Inject, Injectable, Logger } from '@nestjs/common';
import { ApiError } from '../../common/api-error.ts';
import { ENV, type Env } from '../../config/env.ts';
import { type ActiveDeployment, DeploymentStore } from './deployment.store.ts';
import { readDeploymentRecord } from './deployment-record.ts';

@Injectable()
export class DeploymentService {
  private readonly logger = new Logger(DeploymentService.name);

  constructor(
    @Inject(ENV) private readonly env: Pick<Env, 'network' | 'deploymentFile'>,
    private readonly store: DeploymentStore,
  ) {}

  /** Reads the deployment record and makes it active. Only the indexer calls it. */
  async sync(): Promise<ActiveDeployment> {
    const record = await readDeploymentRecord(this.env.deploymentFile);
    const before = await this.store.active(this.env.network.name);
    const active = await this.store.activate(this.env.network.name, record);
    if (active.id !== before?.id) {
      this.logger.log(`New deployment: ${active.network}, generation ${active.generation}`);
    }
    return active;
  }

  /** The deployment that the API shows. */
  async active(): Promise<ActiveDeployment> {
    const active = await this.store.active(this.env.network.name);
    if (!active) throw new ApiError('unavailable', 'The indexer has not started yet');
    return active;
  }
}
