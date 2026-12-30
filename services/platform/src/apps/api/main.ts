import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { readEnv } from '../../config/env.ts';
import { createHttpApp } from '../../platform/http-app.ts';
import { run } from '../../platform/run.ts';
import { ApiModule } from './api.module.ts';

run(async () => {
  const env = readEnv();
  const app = await createHttpApp(ApiModule.forRoot(env), env);
  await app.listen(env.port, env.host);
  Logger.log(`API on ${env.host}:${env.port}, network ${env.network.name}`, 'Bootstrap');
});
