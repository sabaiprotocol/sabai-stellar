import { type DynamicModule, Module } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';
import { ConfigModule } from '../../config/config.module.ts';
import type { Env } from '../../config/env.ts';
import { loggerParams } from '../../config/logging.ts';
import { DatabaseModule } from '../../infra/database/database.module.ts';
import { HealthModule } from '../../modules/health/health.module.ts';
import { HistoryModule } from '../../modules/history/history.module.ts';

/** A caller waits for the answer, so a query has little time. */
export const API_STATEMENT_TIMEOUT_MS = 10_000;

@Module({})
export class ApiModule {
  static forRoot(env: Env): DynamicModule {
    return {
      module: ApiModule,
      imports: [
        ConfigModule.forRoot(env),
        LoggerModule.forRoot(loggerParams(env)),
        DatabaseModule.forRoot({
          url: env.databaseUrl,
          statementTimeoutMs: API_STATEMENT_TIMEOUT_MS,
        }),
        HealthModule,
        HistoryModule,
      ],
    };
  }
}
