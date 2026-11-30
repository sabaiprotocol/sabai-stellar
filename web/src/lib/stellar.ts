import { Client as AssetSaleClient } from '@sabai/bindings-asset-sale';
import { Client as ExchangeClient, type Order } from '@sabai/bindings-exchange';
import { Client as RegistryClient } from '@sabai/bindings-registry';
import { Client as RewardsClient } from '@sabai/bindings-rewards';
import { Client as ShareTokenClient, type Terms } from '@sabai/bindings-share-token';
import { rpc } from '@stellar/stellar-sdk';
import deployment from '../../../deployments/testnet.json';
import { HORIZON_URL, NETWORK_PASSPHRASE, RPC_URL } from '../config/network';

export { EXPLORER, FRIENDBOT_URL, HORIZON_URL, NETWORK_PASSPHRASE } from '../config/network';

export const DEPLOYMENT = deployment;

/**
 * Whether `/admin` opens for this wallet at all.
 *
 * Two keys, not one. The operator holds the switches the page actually runs;
 * the admin account gets in read-only: its master key carries no weight, and
 * every admin call needs signatures from two of three separate signer keys,
 * where a browser wallet holding one of them supplies one at most. Both the nav
 * and the page itself ask this, so the tab can never appear for a wallet the
 * page then turns away - or stay hidden from one it would have let in.
 */
export function hasConsoleAccess(address: string | null): boolean {
  return address === DEPLOYMENT.accounts.operator || address === DEPLOYMENT.accounts.admin;
}

/** Build on first use, then hand back the same instance. */
function once<T>(make: () => T): () => T {
  let made: { value: T } | undefined;
  return () => {
    made ??= { value: make() };
    return made.value;
  };
}

export const rpcServer = once(() => new rpc.Server(RPC_URL));

/*
 * One client per contract, shared by every caller.
 *
 * No `publicKey`, on purpose. Given one, the bindings fetch that account
 * before every simulation to learn its sequence number - a round trip a view
 * has no use for. Without it they simulate from the all-zero account, which
 * is all a read needs. Writes do not go through these methods at all: lib/tx
 * builds, pads and submits them, and takes only the argument encoding from
 * the client's contract spec (lib/calls).
 */
const network = { networkPassphrase: NETWORK_PASSPHRASE, rpcUrl: RPC_URL };

export const saleClient = once(
  () => new AssetSaleClient({ ...network, contractId: deployment.contracts.assetSale }),
);
const shareClient = once(
  () => new ShareTokenClient({ ...network, contractId: deployment.contracts.shareToken }),
);
export const rewardsClient = once(
  () => new RewardsClient({ ...network, contractId: deployment.contracts.rewards }),
);
export const exchangeClient = once(
  () => new ExchangeClient({ ...network, contractId: deployment.contracts.exchange }),
);
export const registryClient = once(
  () => new RegistryClient({ ...network, contractId: deployment.contracts.registry }),
);

export type { Order };

/** Every open sell order on the secondary market, oldest first. */
export async function fetchOrders(): Promise<Order[]> {
  const tx = await exchangeClient().orders();
  return tx.result;
}

/**
 * Shares the exchange is holding for `address`: escrow from an order the
 * operator force-closed while the registry would not let the seller receive
 * shares. Theirs to collect with `withdraw_held`, and nobody else's.
 */
export async function fetchHeldShares(address: string): Promise<bigint> {
  const tx = await exchangeClient().held({ seller: address });
  return tx.result;
}

export interface ExchangeConfig {
  commissionBps: number;
  minRateStroops: bigint;
  maxRateStroops: bigint;
  available: boolean;
}

export async function fetchExchangeConfig(): Promise<ExchangeConfig> {
  const ex = exchangeClient();
  const [bps, min, max, available] = await Promise.all([
    ex.commission_bps(),
    ex.min_rate(),
    ex.max_rate(),
    ex.available(),
  ]);
  return {
    commissionBps: bps.result,
    minRateStroops: min.result,
    maxRateStroops: max.result,
    available: available.result,
  };
}

export interface SaleState {
  priceStroops: bigint;
  /** Shares still in the sale contract. Everything else is held by investors. */
  remaining: bigint;
  /** What `buy` would accept right now: the inventory, or 0 while switched off. */
  forSale: bigint;
  available: boolean;
  /** The platform's cut of the price, in basis points. */
  commissionBps: number;
  /** How far below the price the buyback pool pays, in basis points. */
  buybackDiscountBps: number;
}

export async function fetchSaleState(): Promise<SaleState> {
  const sale = saleClient();
  const [price, remaining, forSale, available, commission, discount] = await Promise.all([
    sale.price(),
    sale.remaining(),
    sale.available_for_purchase(),
    sale.available(),
    sale.commission_bps(),
    sale.buyback_discount_bps(),
  ]);
  return {
    priceStroops: price.result,
    remaining: remaining.result,
    forSale: forSale.result,
    available: available.result,
    commissionBps: commission.result,
    buybackDiscountBps: discount.result,
  };
}

export async function fetchShareBalance(address: string): Promise<bigint> {
  const tx = await shareClient().balance({ id: address });
  return tx.result;
}

export interface GateStatus {
  /** The one answer every contract acts on. */
  allowed: boolean;
  /** Verified as an investor, ignoring the halt and the suspension. */
  whitelisted: boolean;
  /** Verified but suspended by the compliance provider. */
  frozen: boolean;
  /** The whole deployment is halted by the issuer. */
  paused: boolean;
}

/**
 * The three separate reasons `allowed` can be false, so the UI can say which
 * one applies instead of telling a suspended investor to pass KYC again.
 */
export async function fetchGateStatus(address: string): Promise<GateStatus> {
  const registry = registryClient();
  const [allowed, whitelisted, frozen, paused] = await Promise.all([
    registry.allowed({ addr: address }),
    registry.whitelisted({ addr: address }),
    registry.frozen({ addr: address }),
    registry.paused(),
  ]);
  return {
    allowed: allowed.result,
    whitelisted: whitelisted.result,
    frozen: frozen.result,
    paused: paused.result,
  };
}

/** XLM (stroops) the sale contract holds for buybacks. */
export async function fetchBuybackPool(): Promise<bigint> {
  const tx = await saleClient().buyback_pool();
  return tx.result;
}

/**
 * What the pool pays for `shares` right now, asked of the contract itself.
 * `sell` runs this same function, so a quote read here is the amount paid as
 * long as the price has not moved in between - and `min_payout` covers that.
 */
export async function fetchBuybackQuote(shares: bigint): Promise<bigint> {
  const tx = await saleClient().buyback_quote({ amount: shares });
  return tx.result;
}

/** Aggregate contract state for the admin panel. */
export interface AdminState {
  sale: SaleState;
  buybackPool: bigint;
  exchange: ExchangeConfig;
  openOrders: number;
  escrowedShares: bigint;
  rewardsDeposited: bigint;
  /** XLM the distributor holds. */
  rewardsPool: bigint;
  /** Upper bound on what holders can still claim from it. */
  rewardsOutstanding: bigint;
  totalSupply: bigint;
  /** The issuance already happened and cannot happen again. */
  issued: boolean;
  /** Deployment-wide halt in the registry. */
  paused: boolean;
  /** Read from the registry rather than the deployment file, so the panel
   *  reflects a role that was rotated after this build was made. */
  roles: Roles;
}

export interface Roles {
  /** The 2-of-3 multisig account. */
  admin: string;
  /** The hot key the switches answer to. */
  operator: string;
  /** A successor named by `transfer_admin` and still to accept, if any. */
  pendingAdmin: string | null;
}

async function fetchRoles(): Promise<Roles> {
  const registry = registryClient();
  const [admin, operator, pending] = await Promise.all([
    registry.admin(),
    registry.operator(),
    registry.pending_admin(),
  ]);
  return {
    admin: admin.result,
    operator: operator.result,
    pendingAdmin: pending.result ?? null,
  };
}

/**
 * The legal wrapper the shares represent an interest in, or null when the
 * issuer has published none. See docs/LEGAL-STRUCTURE.md.
 */
export async function fetchTerms(): Promise<Terms | null> {
  const tx = await shareClient().terms();
  return tx.result ?? null;
}

export async function fetchAdminState(): Promise<AdminState> {
  const rewards = rewardsClient();
  const shares = shareClient();
  const [
    sale,
    buybackPool,
    exchange,
    orders,
    deposited,
    pool,
    outstanding,
    supply,
    issued,
    paused,
    roles,
  ] = await Promise.all([
    fetchSaleState(),
    fetchBuybackPool(),
    fetchExchangeConfig(),
    fetchOrders(),
    rewards.total_deposited(),
    rewards.pool(),
    rewards.outstanding(),
    shares.total_supply(),
    shares.issued(),
    registryClient().paused(),
    fetchRoles(),
  ]);
  return {
    sale,
    buybackPool,
    exchange,
    openOrders: orders.length,
    escrowedShares: orders.reduce((sum, o) => sum + o.remaining, 0n),
    rewardsDeposited: deposited.result,
    rewardsPool: pool.result,
    rewardsOutstanding: outstanding.result,
    totalSupply: supply.result,
    issued: issued.result,
    paused: paused.result,
    roles,
  };
}

export interface RewardsState {
  /** Claimable right now. */
  claimable: bigint;
  /** Lifetime claimed. */
  claimed: bigint;
  /** claimed + claimable. */
  earned: bigint;
  /**
   * Shares the distributor counts as earning for this wallet. The share token
   * reports every balance change, so this equals the balance for any position
   * it has kept in step. It is lower only for one last written before the
   * token was connected to the distributor, and `settle` brings that up to date.
   */
  earningShares: bigint;
}

export async function fetchRewards(address: string): Promise<RewardsState> {
  const rewards = rewardsClient();
  const [claimable, claimed, earned, position] = await Promise.all([
    rewards.claimable({ user: address }),
    rewards.claimed({ user: address }),
    rewards.earned({ user: address }),
    rewards.position({ user: address }),
  ]);
  return {
    claimable: claimable.result,
    claimed: claimed.result,
    earned: earned.result,
    earningShares: position.result.balance,
  };
}

function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null && key in value
    ? (value as Record<string, unknown>)[key]
    : undefined;
}

/**
 * XLM balance via Horizon; null when the account is not funded yet.
 *
 * Only a 404 means that. Horizon answering 429 or 503 says nothing about the
 * account, and reading it as "unfunded" would offer friendbot to a wallet that
 * holds ten thousand XLM - so every other failure is thrown.
 */
export async function fetchXlmBalance(
  address: string,
  fetcher: typeof fetch = fetch,
): Promise<string | null> {
  const res = await fetcher(`${HORIZON_URL}/accounts/${address}`, {
    headers: { Accept: 'application/json' },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Horizon answered ${res.status} for the account balance`);
  const balances = field(await res.json(), 'balances');
  if (!Array.isArray(balances)) throw new Error('Horizon returned an account without balances');
  const native = balances.find((b: unknown) => field(b, 'asset_type') === 'native');
  const balance = field(native, 'balance');
  if (typeof balance !== 'string') throw new Error('Horizon returned no native balance');
  return balance;
}
