import type { z } from 'zod';
import type { ApiErrorCode } from '../src/common/api-error.ts';
import { healthBody, readyBody, statusBody } from '../src/modules/health/health.contract.ts';
import {
  accountEventsQuery,
  accountParams,
  eventsPage,
  eventsQuery,
} from '../src/modules/history/history.contract.ts';

export interface Route {
  /** With parameters as `{name}`. */
  path: string;
  id: string;
  summary: string;
  params?: z.ZodObject;
  query?: z.ZodObject;
  response: z.ZodType;
  errors: ApiErrorCode[];
}

/** Each route of the API. A test compares this list with the routes that Nest serves. */
export const ROUTES: Route[] = [
  {
    path: '/health',
    id: 'getHealth',
    summary: 'The process is alive',
    response: healthBody,
    errors: [],
  },
  {
    path: '/ready',
    id: 'getReady',
    summary: 'The database answers, and the indexer makes progress',
    response: readyBody,
    errors: ['unavailable'],
  },
  {
    path: '/v1/status',
    id: 'getStatus',
    summary: 'The contracts, how far the indexer is, and the ledgers that are missing',
    response: statusBody,
    errors: ['unavailable'],
  },
  {
    path: '/v1/events',
    id: 'listEvents',
    summary: 'The events of the contracts, the newest first',
    query: eventsQuery,
    response: eventsPage,
    errors: ['invalid_request', 'unavailable'],
  },
  {
    path: '/v1/accounts/{address}/events',
    id: 'listAccountEvents',
    summary: 'The events that name an address, the newest first',
    params: accountParams,
    query: accountEventsQuery,
    response: eventsPage,
    errors: ['invalid_request', 'unavailable'],
  },
];
