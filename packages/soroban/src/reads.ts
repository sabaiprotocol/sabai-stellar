import type { Order } from '@sabai/bindings-exchange';
import type { Terms } from '@sabai/bindings-share-token';
import type { SorobanClients } from './clients.ts';

export type { Order, Terms };

export interface ExchangeConfig {
  commissionBps: number;
  minRateStroops: bigint;
  maxRateStroops: bigint;
  available: boolean;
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

/** Aggregate contract state for the admin panel. */
export interface AdminState {
  sale: SaleState;
  buybackPool: bigint;
  exchange: ExchangeConfig;
  openOrders: number;
  escrowedShares: bigint;
  rewardsDeposited: bigint;
  /** What the distributor holds. */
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

/** Every read of the contracts' state, through one set of clients. */
export function chainReads(clients: SorobanClients) {
  /** Every open sell order on the secondary market, oldest first. */
  async function fetchOrders(): Promise<Order[]> {
    const tx = await clients.exchange().orders();
    return tx.result;
  }

  /**
   * Shares the exchange is holding for `address`: escrow from an order the
   * operator force-closed while the registry would not let the seller receive
   * shares. Theirs to collect with `withdraw_held`, and nobody else's.
   */
  async function fetchHeldShares(address: string): Promise<bigint> {
    const tx = await clients.exchange().held({ seller: address });
    return tx.result;
  }

  async function fetchExchangeConfig(): Promise<ExchangeConfig> {
    const ex = clients.exchange();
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

  async function fetchSaleState(): Promise<SaleState> {
    const sale = clients.sale();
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

  async function fetchShareBalance(address: string): Promise<bigint> {
    const tx = await clients.shares().balance({ id: address });
    return tx.result;
  }

  /**
   * The three separate reasons `allowed` can be false, so the UI can say which
   * one applies instead of telling a suspended investor to pass KYC again.
   */
  async function fetchGateStatus(address: string): Promise<GateStatus> {
    const registry = clients.registry();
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

  /** What the sale contract holds for buybacks. */
  async function fetchBuybackPool(): Promise<bigint> {
    const tx = await clients.sale().buyback_pool();
    return tx.result;
  }

  /**
   * What the pool pays for `shares` right now, asked of the contract itself.
   * `sell` runs this same function, so a quote read here is the amount paid as
   * long as the price has not moved in between - and `min_payout` covers that.
   */
  async function fetchBuybackQuote(shares: bigint): Promise<bigint> {
    const tx = await clients.sale().buyback_quote({ amount: shares });
    return tx.result;
  }

  async function fetchRoles(): Promise<Roles> {
    const registry = clients.registry();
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
  async function fetchTerms(): Promise<Terms | null> {
    const tx = await clients.shares().terms();
    return tx.result ?? null;
  }

  async function fetchAdminState(): Promise<AdminState> {
    const rewards = clients.rewards();
    const shares = clients.shares();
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
      clients.registry().paused(),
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

  async function fetchRewards(address: string): Promise<RewardsState> {
    const rewards = clients.rewards();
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

  return {
    fetchOrders,
    fetchHeldShares,
    fetchExchangeConfig,
    fetchSaleState,
    fetchShareBalance,
    fetchGateStatus,
    fetchBuybackPool,
    fetchBuybackQuote,
    fetchTerms,
    fetchAdminState,
    fetchRewards,
  };
}
