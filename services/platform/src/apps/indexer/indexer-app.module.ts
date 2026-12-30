import { type DynamicModule, Module } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';
import { ConfigModule } from '../../config/config.module.ts';
import type { Env } from '../../config/env.ts';
import { loggerParams } from '../../config/logging.ts';
import { DatabaseModule } from '../../infra/database/database.module.ts';
import { IndexerModule } from '../../modules/indexer/indexer.module.ts';

@Module({})
export class IndexerAppModule {
  static forRoot(env: Env): DynamicModule {
    return {
      module: IndexerAppModule,
      imports: [
        ConfigModule.forRoot(env),
        LoggerModule.forRoot(loggerParams(env)),
        DatabaseModule.forRoot({ url: env.databaseUrl, statementTimeoutMs: 60_000 }),
        IndexerModule,
      ],
    };
  }
}
