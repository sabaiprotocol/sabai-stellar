import { NotFoundException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { ApiError } from '../common/api-error.ts';
import { toApiError } from './error-filter.ts';

const sqlError = (sqlState: string) =>
  Object.assign(new Error('secret'), { kind: 'sql_query', sqlState });

describe('toApiError', () => {
  it.each([
    ['our own error', new ApiError('invalid_request', 'limit: x'), 'invalid_request'],
    ['an unknown path', new NotFoundException('secret'), 'not_found'],
    [
      'a request that Fastify refuses',
      Object.assign(new Error('secret'), { statusCode: 414 }),
      'invalid_request',
    ],
    [
      'a broken connection',
      Object.assign(new Error('secret'), { kind: 'sql_connection' }),
      'unavailable',
    ],
    ['a statement time limit', sqlError('57014'), 'unavailable'],
    ['a pool time limit', new Error('timeout exceeded when trying to connect'), 'unavailable'],
    ['the same as a cause', new Error('secret', { cause: sqlError('08006') }), 'unavailable'],
    ['a wrong query', sqlError('42703'), 'internal'],
    ['a bug', new TypeError('secret'), 'internal'],
    ['not an error', 'secret', 'internal'],
  ])('%s', (_name, error, code) => {
    const apiError = toApiError(error);
    expect(apiError.code).toBe(code);
    expect(apiError.message).not.toContain('secret');
  });
});
