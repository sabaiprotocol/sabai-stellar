import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { readEnv } from '../../config/env.ts';
import { run } from '../../platform/run.ts';
import { IndexerAppModule } from './indexer-app.module.ts';

run(async () => {
  const app = await NestFactory.createApplicationContext(IndexerAppModule.forRoot(readEnv()), {
    bufferLogs: true,
  });
  app.useLogger(app.get(Logger));
  app.enableShutdownHooks();
});
