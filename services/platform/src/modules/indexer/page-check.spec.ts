import { describe, expect, it } from 'vitest';
import { endOf, rpcEvent, xdrOf } from '../../../test/fake-rpc.ts';
import type { EventsPage, PageStart } from '../../infra/stellar/stellar-rpc.ts';
import { checkPage } from './page-check.ts';

const OURS = 'C-OURS';
const event = (ledger: number, index = 0, contractId = OURS) =>
  rpcEvent(
    contractId,
    ledger,
    index,
    xdrOf.fromTheFuture('GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7'),
  );
const check = (page: Partial<EventsPage>, start: PageStart = { startLedger: 100 }) =>
  checkPage({ events: [], cursor: endOf(200), latestLedger: 200, ...page }, [OURS], start);

describe('checkPage', () => {
  it('takes a page that agrees with the question', () => {
    check({ events: [event(100), event(100, 1), event(200)] });
    check({ events: [event(100, 1)], cursor: event(100, 1).id });
    check({ events: [event(100, 1)] }, { cursor: event(100).id });
    check({ cursor: endOf(100), latestLedger: 100 });
  });

  it.each<[string, Partial<EventsPage>, PageStart?]>([
    ['cursor is after the latest', { cursor: endOf(201) }],
    ['cursor is before the start', { cursor: endOf(98) }],
    ['different contract', { events: [event(150, 0, 'C-OTHER')] }],
    ['different ledger', { events: [{ ...event(150), ledger: 151 }] }],
    ['before the start', { events: [event(99)] }],
    ['before the start', { events: [event(150)] }, { cursor: event(150).id }],
    ['after the cursor', { events: [event(150)], cursor: endOf(149) }],
    ['not in order', { events: [event(151), event(150)] }],
    ['not in order', { events: [event(150), event(150)] }],
  ])('refuses: %s', (reason, page, start) => {
    expect(() => check(page, start)).toThrow(reason);
  });
});
