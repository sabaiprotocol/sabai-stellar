import { Module } from '@nestjs/common';
import { StellarRpc } from '../../infra/stellar/stellar-rpc.ts';
import { DeploymentModule } from '../deployment/deployment.module.ts';
import { IndexerService } from './indexer.service.ts';
import { IndexerStore } from './indexer.store.ts';

@Module({ imports: [DeploymentModule], providers: [StellarRpc, IndexerStore, IndexerService] })
export class IndexerModule {}
