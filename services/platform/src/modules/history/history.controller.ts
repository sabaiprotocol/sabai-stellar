import { Controller, Get, Param, Query } from '@nestjs/common';
import { validate } from '../../common/validate.ts';
import {
  accountEventsQuery,
  accountParams,
  type EventsPageBody,
  eventsQuery,
} from './history.contract.ts';
import { HistoryService } from './history.service.ts';

@Controller('v1')
export class HistoryController {
  constructor(private readonly history: HistoryService) {}

  @Get('events')
  events(@Query() query: unknown): Promise<EventsPageBody> {
    return this.history.list(validate(eventsQuery, query));
  }

  @Get('accounts/:address/events')
  accountEvents(@Param() params: unknown, @Query() query: unknown): Promise<EventsPageBody> {
    const { address } = validate(accountParams, params);
    return this.history.list({ account: address, ...validate(accountEventsQuery, query) });
  }
}
