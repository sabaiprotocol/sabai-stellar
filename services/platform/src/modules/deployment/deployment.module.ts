import { Module } from '@nestjs/common';
import { DeploymentService } from './deployment.service.ts';
import { DeploymentStore } from './deployment.store.ts';

@Module({ providers: [DeploymentStore, DeploymentService], exports: [DeploymentService] })
export class DeploymentModule {}
