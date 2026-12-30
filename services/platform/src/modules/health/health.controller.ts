import { Controller, Get } from '@nestjs/common';
import type { StatusBody } from './health.contract.ts';
import { HealthService } from './health.service.ts';

@Controller()
export class HealthController {
  constructor(private readonly service: HealthService) {}

  /** The process is alive. It says nothing about the database. */
  @Get('health')
  health() {
    return { status: 'ok' };
  }

  /** The database answers, and the indexer makes progress. */
  @Get('ready')
  async ready() {
    await this.service.checkReady();
    return { status: 'ready' };
  }

  @Get('v1/status')
  status(): Promise<StatusBody> {
    return this.service.status();
  }
}
