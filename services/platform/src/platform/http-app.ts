import type { DynamicModule } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import { Logger } from 'nestjs-pino';
import { API_ERROR_STATUS } from '../common/api-error.ts';
import type { Env } from '../config/env.ts';
import { ErrorFilter, errorBody, toApiError } from './error-filter.ts';

/** The HTTP application as it serves. The tests build it here too. */
export async function createHttpApp(
  rootModule: DynamicModule,
  env: Pick<Env, 'corsOrigins'>,
): Promise<NestFastifyApplication> {
  const adapter = new FastifyAdapter({
    // An error that Fastify finds before Nest, for example a wrong escape in the path.
    frameworkErrors: (error: FastifyError, _request: FastifyRequest, reply: FastifyReply) => {
      const apiError = toApiError(error);
      void reply.status(API_ERROR_STATUS[apiError.code]).send(errorBody(apiError));
    },
  });
  const app = await NestFactory.create<NestFastifyApplication>(rootModule, adapter, {
    bufferLogs: true,
  });
  app.useLogger(app.get(Logger));
  app.useGlobalFilters(new ErrorFilter());
  if (env.corsOrigins.length > 0) app.enableCors({ origin: env.corsOrigins, methods: ['GET'] });
  app
    .getHttpAdapter()
    .getInstance()
    .addHook('onSend', async (_request, reply) => {
      reply.header('x-content-type-options', 'nosniff');
    });
  app.enableShutdownHooks();
  return app;
}
