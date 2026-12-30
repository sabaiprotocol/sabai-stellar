import { Module } from '@nestjs/common';
import { DeploymentModule } from '../deployment/deployment.module.ts';
import { HealthController } from './health.controller.ts';
import { HealthService } from './health.service.ts';
import { HealthStore } from './health.store.ts';

@Module({
  imports: [DeploymentModule],
  controllers: [HealthController],
  providers: [HealthStore, HealthService],
})
export class HealthModule {}
