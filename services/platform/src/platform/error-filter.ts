import { type ArgumentsHost, Catch, type ExceptionFilter, Logger } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { API_ERROR_STATUS, ApiError } from '../common/api-error.ts';
import { isDatabaseUnavailable } from '../infra/database/unavailable.ts';

/** The status that Nest or Fastify gave to an error, if there is one. */
function statusOf(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const status =
    'getStatus' in error && typeof error.getStatus === 'function'
      ? error.getStatus()
      : 'statusCode' in error
        ? error.statusCode
        : undefined;
  return typeof status === 'number' ? status : undefined;
}

/** What the caller sees. The text of an internal error stays in the log. */
export function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  const status = statusOf(error);
  if (status === 404) return new ApiError('not_found', 'There is no such path');
  if (status !== undefined && status >= 400 && status < 500) {
    return new ApiError('invalid_request', 'The request is not valid');
  }
  if (isDatabaseUnavailable(error)) {
    return new ApiError('unavailable', 'The service cannot read its data now. Try again later');
  }
  return new ApiError('internal', 'Internal error');
}

export const errorBody = ({ code, message }: ApiError) => ({ error: { code, message } });

@Catch()
export class ErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger(ErrorFilter.name);

  catch(error: unknown, host: ArgumentsHost): void {
    const apiError = toApiError(error);
    const status = API_ERROR_STATUS[apiError.code];
    if (status >= 500 && !(error instanceof ApiError)) this.logger.error(error);
    void host.switchToHttp().getResponse<FastifyReply>().status(status).send(errorBody(apiError));
  }
}
