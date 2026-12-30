import type { EventsPage, PageStart } from '../../infra/stellar/stellar-rpc.ts';
import { completedLedger, ledgerOf } from './ledger-position.ts';

/**
 * Compares a page with the question that it answers. RPC is not trusted: a page
 * that does not agree is refused before anything goes into the database.
 *
 * This cannot find an event that RPC left out, because the page has no proof.
 */
export function checkPage(
  { events, cursor, latestLedger }: EventsPage,
  contractIds: readonly string[],
  start: PageStart,
): void {
  const refuse = (reason: string): never => {
    throw new Error(`RPC getEvents: ${reason}`);
  };
  const isAfterStart =
    'cursor' in start
      ? (id: string) => id > start.cursor
      : (id: string) => ledgerOf(id) >= start.startLedger;

  if (ledgerOf(cursor) > latestLedger) refuse('the cursor is after the latest ledger');
  if ('startLedger' in start && completedLedger(cursor) < start.startLedger - 1) {
    refuse('the cursor is before the start');
  }
  let previous = '';
  for (const { id, ledger, contractId } of events) {
    if (!contractIds.includes(contractId)) refuse(`event ${id} is from a different contract`);
    if (ledger !== ledgerOf(id)) refuse(`event ${id} has a different ledger`);
    if (!isAfterStart(id)) refuse(`event ${id} is before the start`);
    if (id > cursor) refuse(`event ${id} is after the cursor`);
    if (id <= previous) refuse(`event ${id} is not in order`);
    previous = id;
  }
}
