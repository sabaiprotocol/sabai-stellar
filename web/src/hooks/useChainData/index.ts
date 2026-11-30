'use client';

import { skipToken, useQuery } from '@tanstack/react-query';
import { fetchActivity, fetchAllActivity, fetchRecentBuys } from '@/lib/events';
import {
  fetchAdminState,
  fetchBuybackPool,
  fetchBuybackQuote,
  fetchExchangeConfig,
  fetchGateStatus,
  fetchHeldShares,
  fetchOrders,
  fetchRewards,
  fetchSaleState,
  fetchShareBalance,
  fetchTerms,
  fetchXlmBalance,
} from '@/lib/stellar';

/**
 * Every read the app makes from the chain, one hook per resource.
 *
 * Each resource has one cache entry however many components show it, so the
 * order book on the market page and the one in the portfolio are the same
 * list, fetched once and refreshed by the same timer. Nothing here is
 * refreshed by hand after a transaction: `useTxAction` marks the whole cache
 * stale when a write confirms, and whatever is on screen re-reads itself.
 *
 * Reads that belong to a wallet carry its address in the key. Switching
 * account therefore starts from an empty entry instead of the previous
 * wallet's numbers, and an answer still in flight for the old address lands
 * in the old address's entry, where nothing is looking.
 */

/** Resources that move without the user doing anything are re-read this often. */
const POLL_MS = 30_000;

const walletKey = (address: string | null, resource: string) => ['wallet', address, resource];

export const chainKeys = {
  sale: ['sale'],
  orders: ['orders'],
  exchangeConfig: ['exchange-config'],
  buybackPool: ['buyback-pool'],
  // Query keys are serialised as JSON, which has no bigint.
  buybackQuote: (shares: bigint) => ['buyback-quote', shares.toString()],
  terms: ['terms'],
  recentBuys: ['recent-buys'],
  adminState: ['admin', 'state'],
  adminFeed: ['admin', 'feed'],
  gate: (address: string | null) => walletKey(address, 'gate'),
  rewards: (address: string | null) => walletKey(address, 'rewards'),
  activity: (address: string | null) => walletKey(address, 'activity'),
  xlmBalance: (address: string | null) => walletKey(address, 'xlm'),
  shareBalance: (address: string | null) => walletKey(address, 'shares'),
  heldShares: (address: string | null) => walletKey(address, 'held'),
};

export function useSaleState() {
  return useQuery({ queryKey: chainKeys.sale, queryFn: fetchSaleState, refetchInterval: POLL_MS });
}

export function useOrders() {
  return useQuery({ queryKey: chainKeys.orders, queryFn: fetchOrders, refetchInterval: POLL_MS });
}

export function useExchangeConfig() {
  return useQuery({ queryKey: chainKeys.exchangeConfig, queryFn: fetchExchangeConfig });
}

export function useBuybackPool() {
  return useQuery({ queryKey: chainKeys.buybackPool, queryFn: fetchBuybackPool });
}

/** What the pool pays for `shares` right now, by the contract's own arithmetic. */
export function useBuybackQuote(shares: bigint) {
  return useQuery({
    queryKey: chainKeys.buybackQuote(shares),
    queryFn: shares > 0n ? () => fetchBuybackQuote(shares) : skipToken,
  });
}

export function useTerms() {
  return useQuery({ queryKey: chainKeys.terms, queryFn: fetchTerms });
}

export function useRecentBuys() {
  return useQuery({
    queryKey: chainKeys.recentBuys,
    queryFn: () => fetchRecentBuys(),
    refetchInterval: POLL_MS,
  });
}

export function useAdminState(enabled: boolean) {
  return useQuery({
    queryKey: chainKeys.adminState,
    queryFn: enabled ? fetchAdminState : skipToken,
  });
}

export function useAdminFeed(enabled: boolean) {
  return useQuery({
    queryKey: chainKeys.adminFeed,
    queryFn: enabled ? () => fetchAllActivity() : skipToken,
  });
}

export function useGateStatus(address: string | null) {
  return useQuery({
    queryKey: chainKeys.gate(address),
    queryFn: address ? () => fetchGateStatus(address) : skipToken,
  });
}

export function useRewards(address: string | null) {
  return useQuery({
    queryKey: chainKeys.rewards(address),
    queryFn: address ? () => fetchRewards(address) : skipToken,
  });
}

export function useActivity(address: string | null) {
  return useQuery({
    queryKey: chainKeys.activity(address),
    queryFn: address ? () => fetchActivity(address) : skipToken,
  });
}

export function useXlmBalance(address: string | null) {
  return useQuery({
    queryKey: chainKeys.xlmBalance(address),
    queryFn: address ? () => fetchXlmBalance(address) : skipToken,
  });
}

export function useShareBalance(address: string | null) {
  return useQuery({
    queryKey: chainKeys.shareBalance(address),
    queryFn: address ? () => fetchShareBalance(address) : skipToken,
  });
}

/** Shares the exchange holds for this wallet from force-closed orders. */
export function useHeldShares(address: string | null) {
  return useQuery({
    queryKey: chainKeys.heldShares(address),
    queryFn: address ? () => fetchHeldShares(address) : skipToken,
  });
}

/**
 * What to tell the user about a read that failed, or null when it did not.
 *
 * A failed first read and a failed refresh are different sentences: the
 * second still has the last good answer on screen, and says so.
 */
export function readFailure(
  query: { isError: boolean; data: unknown },
  what: string,
): string | null {
  if (!query.isError) return null;
  return query.data === undefined
    ? `Could not load ${what} from the network.`
    : `Could not refresh ${what} - showing the last state that was read.`;
}
