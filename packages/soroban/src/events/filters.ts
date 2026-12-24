import type { ContractKey } from '@sabai/chain';
import { Address, type rpc, xdr } from '@stellar/stellar-sdk';

/** The contracts whose events are money movement. */
export type EventContracts = Readonly<
  Record<Extract<ContractKey, 'assetSale' | 'exchange' | 'rewards'>, string>
>;

const ANY = '*';
const symbol = (name: string) => xdr.ScVal.scvSymbol(name).toXDR('base64');
const account = (address: string) => Address.fromString(address).toScVal().toXDR('base64');

/**
 * Filters that make RPC return only the events naming `address`.
 *
 * A topic filter matches an event with the same number of topics, segment by
 * segment, which is why a swap needs two: one with the wallet as buyer and one
 * with it as seller. Every order event carries its seller as a topic, so the
 * fills and cancellations that close this wallet's listings match here too.
 */
export function walletFilters(contracts: EventContracts, address: string): rpc.Api.EventFilter[] {
  const who = account(address);
  return [
    {
      type: 'contract',
      contractIds: [contracts.assetSale],
      topics: [
        [symbol('buy'), who],
        [symbol('sell'), who],
      ],
    },
    {
      type: 'contract',
      contractIds: [contracts.exchange],
      topics: [
        [symbol('order_added'), who],
        [symbol('order_closed'), who],
        [symbol('order_swap'), who, ANY],
        [symbol('order_swap'), ANY, who],
      ],
    },
    { type: 'contract', contractIds: [contracts.rewards], topics: [[symbol('claim'), who]] },
  ];
}

/** Every purchase from the primary sale, whoever made it. */
export function buyFilters(contracts: EventContracts): rpc.Api.EventFilter[] {
  return [{ type: 'contract', contractIds: [contracts.assetSale], topics: [[symbol('buy'), ANY]] }];
}

/* The three contracts that emit money movement. The registry is left out on
   purpose: admissions are a compliance log, not wallet activity. */
export function allFilters(contracts: EventContracts): rpc.Api.EventFilter[] {
  return [
    { type: 'contract', contractIds: [contracts.assetSale, contracts.exchange, contracts.rewards] },
  ];
}
