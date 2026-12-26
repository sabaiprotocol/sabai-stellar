/** The cache keys, all of them: a key written in two places is two cache entries. */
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
