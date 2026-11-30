//! Secondary market for fractional shares, settled in the payment token.
//!
//! A sell-side escrow order book with no matching engine, mirroring the
//! secondary market Sabai runs in production on Polygon. A seller locks shares
//! in the contract at a chosen price inside the admin's rate band; any
//! eligible buyer fills the order fully or partially, paying the seller
//! directly, minus the platform commission. No backend signs anything: the
//! book lives entirely on-chain.
//!
//! Eligibility is not duplicated here. Both sides are checked against the
//! shared compliance registry, so one registration covers the primary and the
//! secondary market.
#![no_std]

mod errors;
mod events;

pub use errors::Error;

use sabai_access as access;
use sabai_interfaces::RegistryClient;
use soroban_sdk::{
    contract, contractimpl, contracttype, panic_with_error, token, Address, BytesN, Env, Vec,
};

/// Commission denominator: rates are basis points, 100 bps = 1%.
const BPS: i128 = 10_000;
/// The commission can never exceed 30%.
const MAX_COMMISSION_BPS: u32 = 3_000;
/// Most orders the book carries at once.
///
/// Two limits meet here. The ids of open orders live in one vector in instance
/// storage, which every call to this contract loads: unbounded, that vector
/// lets one account make the market dearer for everyone and eventually
/// unusable, at the price of listing one share at a time. And `orders` reads
/// the whole book in one call, while a transaction may touch at most 100
/// ledger entries - so a book of a hundred orders could no longer be read at
/// all. 64 keeps the vector to half a kilobyte and leaves room for everything
/// else a call reads. A market that outgrows it pages through an indexer.
const MAX_OPEN_ORDERS: u32 = 64;
/// Most open orders one seller may have, so the book's capacity cannot be
/// taken up by a single address.
const MAX_ORDERS_PER_SELLER: u32 = 10;

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    ShareToken,
    PaymentToken,
    /// Shared compliance registry - the single source of eligibility truth.
    Registry,
    /// Platform commission recipient.
    FeeTo,
    CommissionBps,
    MinRate,
    MaxRate,
    Available,
    NextOrderId,
    /// Ids of currently open orders, at most `MAX_OPEN_ORDERS` of them.
    OrderIds,
    /// How many of those belong to one seller. Absent means none.
    OpenOrders(Address),
    /// Open order by id (persistent - orders outlive instance archival).
    Order(u64),
    /// Shares held for a seller whose order was force-closed while the
    /// registry would not let them receive shares. Absent means none.
    Held(Address),
}

/// An open sell order. `remaining` shrinks on partial fills; the order is
/// deleted when it reaches zero.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Order {
    pub id: u64,
    pub seller: Address,
    /// Price of ONE share in minimal units of the payment token.
    pub rate: i128,
    /// Shares originally listed.
    pub amount: i128,
    /// Shares still available in this order.
    pub remaining: i128,
    /// Ledger timestamp when the order was placed.
    pub created_at: u64,
}

fn get<T: soroban_sdk::TryFromVal<Env, soroban_sdk::Val>>(env: &Env, key: &DataKey) -> T {
    env.storage().instance().get(key).unwrap()
}

/// Eligibility is asked of the shared registry, so an investor cleared once
/// can trade every asset the platform issues.
fn allowed(env: &Env, addr: &Address) -> bool {
    let registry: Address = get(env, &DataKey::Registry);
    RegistryClient::new(env, &registry).allowed(addr)
}

fn require_whitelisted(env: &Env, addr: &Address) {
    if !allowed(env, addr) {
        panic_with_error!(env, Error::NotWhitelisted);
    }
}

fn require_available(env: &Env) {
    if !get::<bool>(env, &DataKey::Available) {
        panic_with_error!(env, Error::ExchangeNotAvailable);
    }
}

fn load_order(env: &Env, order_id: u64) -> Order {
    env.storage()
        .persistent()
        .get(&DataKey::Order(order_id))
        .unwrap_or_else(|| panic_with_error!(env, Error::OrderNotFound))
}

fn save_order(env: &Env, order: &Order) {
    let key = DataKey::Order(order.id);
    env.storage().persistent().set(&key, order);
    access::extend_persistent_ttl(env, &key);
}

fn open_orders_of(env: &Env, seller: &Address) -> u32 {
    env.storage()
        .persistent()
        .get(&DataKey::OpenOrders(seller.clone()))
        .unwrap_or(0)
}

/// Record a seller's open-order count, dropping the entry at zero so an
/// address with nothing listed costs no rent.
fn set_open_orders_of(env: &Env, seller: &Address, count: u32) {
    let key = DataKey::OpenOrders(seller.clone());
    if count == 0 {
        env.storage().persistent().remove(&key);
    } else {
        env.storage().persistent().set(&key, &count);
        access::extend_persistent_ttl(env, &key);
    }
}

fn held_for(env: &Env, seller: &Address) -> i128 {
    env.storage()
        .persistent()
        .get(&DataKey::Held(seller.clone()))
        .unwrap_or(0)
}

/// Remove the order record, drop its id from the open-orders index and give
/// the seller their slot back.
fn delete_order(env: &Env, order: &Order) {
    env.storage().persistent().remove(&DataKey::Order(order.id));
    let ids: Vec<u64> = get(env, &DataKey::OrderIds);
    if let Some(pos) = ids.first_index_of(order.id) {
        let mut ids = ids;
        ids.remove(pos);
        env.storage().instance().set(&DataKey::OrderIds, &ids);
    }
    // Saturating: an order placed before the count existed was never counted.
    let open = open_orders_of(env, &order.seller);
    set_open_orders_of(env, &order.seller, open.saturating_sub(1));
}

#[contract]
pub struct AssetExchange;

#[contractimpl]
impl AssetExchange {
    /// Deploy-time initialization (runs exactly once, atomically with deploy).
    ///
    /// * `registry` - compliance registry that gates both sides of a trade.
    /// * `fee_to` - receives the platform commission from every fill.
    /// * `commission_bps` - commission in basis points (200 = 2%), <= 3000.
    /// * `min_rate`/`max_rate` - allowed per-share price band, in minimal
    ///   units of the payment token.
    ///
    /// Trading starts enabled: unlike the primary sale there is no inventory
    /// to deposit first - the book simply starts empty.
    #[allow(clippy::too_many_arguments)]
    pub fn __constructor(
        env: Env,
        admin: Address,
        share_token: Address,
        payment_token: Address,
        registry: Address,
        fee_to: Address,
        commission_bps: u32,
        min_rate: i128,
        max_rate: i128,
    ) {
        if commission_bps > MAX_COMMISSION_BPS || min_rate <= 0 || max_rate < min_rate {
            panic_with_error!(&env, Error::InvalidConfig);
        }
        access::init(&env, &admin);
        env.storage()
            .instance()
            .set(&DataKey::ShareToken, &share_token);
        env.storage()
            .instance()
            .set(&DataKey::PaymentToken, &payment_token);
        env.storage().instance().set(&DataKey::Registry, &registry);
        env.storage().instance().set(&DataKey::FeeTo, &fee_to);
        env.storage()
            .instance()
            .set(&DataKey::CommissionBps, &commission_bps);
        env.storage().instance().set(&DataKey::MinRate, &min_rate);
        env.storage().instance().set(&DataKey::MaxRate, &max_rate);
        env.storage().instance().set(&DataKey::Available, &true);
        env.storage().instance().set(&DataKey::NextOrderId, &1_u64);
        env.storage()
            .instance()
            .set(&DataKey::OrderIds, &Vec::<u64>::new(&env));
        access::extend_instance_ttl(&env);
    }

    /// List `amount` shares for sale at `rate` per share, in minimal units of
    /// the payment token. The shares move into contract escrow in the same
    /// transaction, before the order is visible to anyone. Returns the new
    /// order id.
    ///
    /// While listed, the shares are held by this contract, so the income on
    /// them accrues to this contract's address, which has no way to claim it.
    /// What the seller had already earned is banked for them as the shares
    /// leave; cancelling the order makes the shares earn for them again.
    pub fn add_order(env: Env, seller: Address, amount: i128, rate: i128) -> u64 {
        seller.require_auth();
        require_available(&env);
        require_whitelisted(&env, &seller);

        if amount <= 0 {
            panic_with_error!(&env, Error::InvalidAmount);
        }
        let min_rate: i128 = get(&env, &DataKey::MinRate);
        let max_rate: i128 = get(&env, &DataKey::MaxRate);
        if rate < min_rate || rate > max_rate {
            panic_with_error!(&env, Error::RateOutOfBand);
        }
        let mut ids: Vec<u64> = get(&env, &DataKey::OrderIds);
        if ids.len() >= MAX_OPEN_ORDERS {
            panic_with_error!(&env, Error::BookFull);
        }
        let open = open_orders_of(&env, &seller);
        if open >= MAX_ORDERS_PER_SELLER {
            panic_with_error!(&env, Error::TooManyOrders);
        }

        // Escrow the shares. The token contract itself rejects the call if
        // the seller's balance is insufficient - no separate check needed.
        let share_token: Address = get(&env, &DataKey::ShareToken);
        token::Client::new(&env, &share_token).transfer(
            &seller,
            env.current_contract_address(),
            &amount,
        );

        let order_id: u64 = get(&env, &DataKey::NextOrderId);
        env.storage()
            .instance()
            .set(&DataKey::NextOrderId, &(order_id + 1));

        let order = Order {
            id: order_id,
            seller: seller.clone(),
            rate,
            amount,
            remaining: amount,
            created_at: env.ledger().timestamp(),
        };
        save_order(&env, &order);

        ids.push_back(order_id);
        env.storage().instance().set(&DataKey::OrderIds, &ids);
        set_open_orders_of(&env, &seller, open + 1);
        access::extend_instance_ttl(&env);

        events::OrderAdded {
            seller,
            order_id,
            amount,
            rate,
        }
        .publish(&env);

        order_id
    }

    /// Buy `amount` shares from order `order_id`. Partial fills allowed.
    ///
    /// One buyer authorization covers the whole atomic exchange: payment to
    /// the seller (net) and to `fee_to` (commission), then shares out of
    /// escrow to the buyer. The buyer pays the full asking price and the
    /// commission comes out of the seller's proceeds.
    ///
    /// No slippage bound is needed here: the price is `order.rate`, fixed when
    /// the order was placed and not something the admin or the seller can move
    /// under a buyer who is mid-transaction.
    pub fn swap_order(env: Env, buyer: Address, order_id: u64, amount: i128) {
        buyer.require_auth();
        require_available(&env);
        require_whitelisted(&env, &buyer);

        if amount <= 0 {
            panic_with_error!(&env, Error::InvalidAmount);
        }
        let mut order = load_order(&env, order_id);
        if order.seller == buyer {
            panic_with_error!(&env, Error::OwnOrder);
        }
        // The seller too, not only the buyer. The shares leave from this
        // contract's own address and the payment is a plain SAC transfer, so
        // without this check nothing in the stack ever consults the registry
        // about the seller, and a revoked holder could still liquidate their
        // whole position and be paid for it.
        if !allowed(&env, &order.seller) {
            panic_with_error!(&env, Error::SellerNotWhitelisted);
        }
        if amount > order.remaining {
            panic_with_error!(&env, Error::ExceedsOrderSize);
        }

        let cost = amount
            .checked_mul(order.rate)
            .unwrap_or_else(|| panic_with_error!(&env, Error::Overflow));
        let commission_bps: u32 = get(&env, &DataKey::CommissionBps);
        // Checked to keep every money path uniform, though bps is capped at
        // 10_000 and cost already fits i128.
        let commission = cost
            .checked_mul(commission_bps as i128)
            .unwrap_or_else(|| panic_with_error!(&env, Error::Overflow))
            / BPS;
        let payout = cost - commission;

        let payment_token: Address = get(&env, &DataKey::PaymentToken);
        let payment = token::Client::new(&env, &payment_token);
        payment.transfer(&buyer, &order.seller, &payout);
        if commission > 0 {
            let fee_to: Address = get(&env, &DataKey::FeeTo);
            payment.transfer(&buyer, &fee_to, &commission);
        }

        let share_token: Address = get(&env, &DataKey::ShareToken);
        token::Client::new(&env, &share_token).transfer(
            &env.current_contract_address(),
            &buyer,
            &amount,
        );

        order.remaining -= amount;
        if order.remaining == 0 {
            delete_order(&env, &order);
        } else {
            save_order(&env, &order);
        }
        access::extend_instance_ttl(&env);

        events::OrderSwap {
            buyer,
            seller: order.seller,
            order_id,
            amount,
            cost,
            payout,
        }
        .publish(&env);
    }

    /// Cancel your own order: the remaining escrowed shares return to you.
    /// Allowed even when trading is disabled - sellers can always exit.
    pub fn close_order(env: Env, seller: Address, order_id: u64) {
        seller.require_auth();
        let order = load_order(&env, order_id);
        if order.seller != seller {
            panic_with_error!(&env, Error::NotOrderSeller);
        }
        refund_and_close(&env, &order, false);
    }

    // Admin

    /// Force-cancel any order. Admin or operator - the escrow returns to its
    /// seller and can go nowhere else, so the worst a stolen hot key does here
    /// is hand people their own shares back.
    ///
    /// If the registry will not let the seller receive shares - revoked,
    /// frozen, or the deployment halted - the order is still removed from the
    /// book, and the shares are held here in the seller's name until
    /// `withdraw_held`. Without that, a seller who lost eligibility would keep
    /// their slots in a book of `MAX_OPEN_ORDERS` for as long as they stayed
    /// ineligible, and enough of them would close the market to everyone else.
    pub fn close_order_by(env: Env, caller: Address, order_id: u64) {
        access::require_manager(&env, &caller);
        let order = load_order(&env, order_id);
        if allowed(&env, &order.seller) {
            refund_and_close(&env, &order, true);
            return;
        }
        let key = DataKey::Held(order.seller.clone());
        let held = held_for(&env, &order.seller)
            .checked_add(order.remaining)
            .unwrap_or_else(|| panic_with_error!(&env, Error::Overflow));
        env.storage().persistent().set(&key, &held);
        access::extend_persistent_ttl(&env, &key);
        delete_order(&env, &order);
        access::extend_instance_ttl(&env);

        events::EscrowHeld {
            seller: order.seller.clone(),
            order_id: order.id,
            amount: order.remaining,
        }
        .publish(&env);
        events::OrderClosed {
            seller: order.seller,
            order_id: order.id,
            by_admin: true,
        }
        .publish(&env);
    }

    /// Collect the shares held for you from force-closed orders. Signed by the
    /// seller, and the token still asks the registry about them, so this
    /// succeeds once they are eligible again and not before. The shares can go
    /// to nobody else: there is no entrypoint that sends them anywhere but
    /// their seller.
    pub fn withdraw_held(env: Env, seller: Address) {
        seller.require_auth();
        let amount = held_for(&env, &seller);
        if amount <= 0 {
            panic_with_error!(&env, Error::NothingHeld);
        }
        env.storage()
            .persistent()
            .remove(&DataKey::Held(seller.clone()));
        let share_token: Address = get(&env, &DataKey::ShareToken);
        token::Client::new(&env, &share_token).transfer(
            &env.current_contract_address(),
            &seller,
            &amount,
        );
        access::extend_instance_ttl(&env);
        events::HeldWithdrawn { seller, amount }.publish(&env);
    }

    /// Disable trading: admin or operator. Enable it: admin only.
    ///
    /// The same asymmetry as the registry's `pause` and `resume`. Stopping a
    /// market that turns out to be fine costs an hour; re-opening one the
    /// admin closed during an incident is exactly what a stolen hot key would
    /// be used for. Cancelling stays open either way, so a halted market never
    /// locks a seller's escrow in.
    pub fn set_available(env: Env, caller: Address, available: bool) {
        access::require_switch(&env, &caller, available);
        env.storage()
            .instance()
            .set(&DataKey::Available, &available);
        access::extend_instance_ttl(&env);
        events::AvailabilityChanged { available }.publish(&env);
    }

    // Governance - identical in all five contracts, see `sabai_access`.

    pub fn admin(env: Env) -> Address {
        access::admin(&env)
    }

    /// The hot key that may halt trading and force-cancel an order.
    pub fn operator(env: Env) -> Address {
        access::operator(&env)
    }

    pub fn set_operator(env: Env, operator: Address) {
        access::set_operator(&env, operator);
    }

    pub fn transfer_admin(env: Env, new_admin: Address) {
        access::transfer_admin(&env, new_admin);
    }

    pub fn cancel_transfer_admin(env: Env) {
        access::cancel_transfer_admin(&env);
    }

    pub fn accept_admin(env: Env) {
        access::accept_admin(&env);
    }

    pub fn pending_admin(env: Env) -> Option<Address> {
        access::pending_admin(&env)
    }

    pub fn upgrade(env: Env, new_wasm_hash: BytesN<32>) {
        access::upgrade(&env, new_wasm_hash);
    }

    // Views

    /// Every open order, oldest first. Bounded by `MAX_OPEN_ORDERS`, so the
    /// whole book fits in one call.
    pub fn orders(env: Env) -> Vec<Order> {
        let ids: Vec<u64> = get(&env, &DataKey::OrderIds);
        let mut out = Vec::new(&env);
        for id in ids.iter() {
            if let Some(order) = env.storage().persistent().get(&DataKey::Order(id)) {
                out.push_back(order);
            }
        }
        out
    }

    /// How many open orders `seller` has, out of `max_orders_per_seller`.
    pub fn open_orders(env: Env, seller: Address) -> u32 {
        open_orders_of(&env, &seller)
    }

    /// Most orders the book carries at once.
    pub fn max_open_orders(_env: Env) -> u32 {
        MAX_OPEN_ORDERS
    }

    /// Most open orders one seller may have.
    pub fn max_orders_per_seller(_env: Env) -> u32 {
        MAX_ORDERS_PER_SELLER
    }

    /// Shares held for `seller` from force-closed orders, waiting for
    /// `withdraw_held`.
    pub fn held(env: Env, seller: Address) -> i128 {
        held_for(&env, &seller)
    }

    /// A single open order, if it exists.
    pub fn order(env: Env, order_id: u64) -> Option<Order> {
        env.storage().persistent().get(&DataKey::Order(order_id))
    }

    pub fn available(env: Env) -> bool {
        get(&env, &DataKey::Available)
    }

    pub fn commission_bps(env: Env) -> u32 {
        get(&env, &DataKey::CommissionBps)
    }

    pub fn min_rate(env: Env) -> i128 {
        get(&env, &DataKey::MinRate)
    }

    pub fn max_rate(env: Env) -> i128 {
        get(&env, &DataKey::MaxRate)
    }

    pub fn fee_to(env: Env) -> Address {
        get(&env, &DataKey::FeeTo)
    }

    /// The compliance registry this market defers eligibility to.
    pub fn registry(env: Env) -> Address {
        get(&env, &DataKey::Registry)
    }

    pub fn share_token(env: Env) -> Address {
        get(&env, &DataKey::ShareToken)
    }

    pub fn payment_token(env: Env) -> Address {
        get(&env, &DataKey::PaymentToken)
    }
}

/// Shared tail of both cancel paths: return the escrow, drop the order.
///
/// This contract asks for no eligibility here, but the share token does, and
/// it checks the receiving side. A seller revoked while an order is open
/// therefore cannot cancel it themselves until they are admitted again. That
/// is a freeze, not a loss - the same rule that stops a revoked holder moving
/// shares they already own. The manager's path does not come here for such a
/// seller: `close_order_by` takes the order off the book and holds the shares
/// for them instead.
fn refund_and_close(env: &Env, order: &Order, by_admin: bool) {
    let share_token: Address = get(env, &DataKey::ShareToken);
    token::Client::new(env, &share_token).transfer(
        &env.current_contract_address(),
        &order.seller,
        &order.remaining,
    );
    delete_order(env, order);
    access::extend_instance_ttl(env);

    events::OrderClosed {
        seller: order.seller.clone(),
        order_id: order.id,
        by_admin,
    }
    .publish(env);
}

#[cfg(test)]
mod test;
