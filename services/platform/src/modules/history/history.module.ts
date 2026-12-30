import { Module } from '@nestjs/common';
import { DeploymentModule } from '../deployment/deployment.module.ts';
import { HistoryController } from './history.controller.ts';
import { HistoryService } from './history.service.ts';
import { HistoryStore } from './history.store.ts';

@Module({
  imports: [DeploymentModule],
  controllers: [HistoryController],
  providers: [HistoryStore, HistoryService],
})
export class HistoryModule {}
