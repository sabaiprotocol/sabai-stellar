//! Pro-rata distribution of income to share holders.
//!
//! Rent income becomes reward rounds that holders claim, the flow Sabai runs
//! in production on Polygon. The issuer deposits a round in the payment token;
//! every holder can then claim their slice of the rounds distributed *while
//! they held the shares*.
//!
//! ## How a position stays right
//!
//! The accounting is the usual accumulator: `AccPerShare` only ever grows, and
//! a holder is owed `balance * (acc_now - acc_at_last_stamp)`. That is sound
//! only if a holder's position is re-stamped every time their balance changes.
//! Otherwise the same shares can be counted at two addresses for one round.
//!
//! The share token guarantees it. Every path that writes a balance calls
//! `sync` here with the balance before and after, and this contract accepts
//! `sync` from the token alone. So for every holder
//!
//!   Settled(u) = { balance: what u holds now, acc: the level when that began }
//!   pending(u) = Owed(u) + balance * (acc_now - acc) / SCALE
//!
//! and three things follow with no call from the holder: shares earn from the
//! ledger they arrive, they stop earning the ledger they leave, and what was
//! earned in between stays banked for whoever earned it.
//!
//! The balances are passed to `sync` rather than read back, because reading
//! would call the token while it is still on the stack and the host forbids
//! re-entering a contract. For the same reason the token is only *read* from
//! the constructor, `deposit`, `claim`, `settle` and the views, none of which
//! the token ever calls.
//!
//! `deposit` refuses a round until the token names this contract as its hook.
//! The token connects a hook once, only before it issues, and only to a
//! distributor that names it back. Together those mean that on a deployment
//! made from this code every round is divided among positions the token has
//! kept in step since the first share existed.
//!
//! ## Positions from before the connection
//!
//! The testnet deployment is older than that rule. It was upgraded in place
//! from v0.1, where this contract learned of a balance only when somebody
//! called `settle`, and it took rounds in that state. Accrual therefore counts
//! `min(balance held, balance on record)`, which caps a position at the shares
//! actually held when it is next stamped.
//!
//! That cap is not a proof. It cannot tell whether the shares were held the
//! whole time: under v0.1 an address could settle, send its shares away and
//! receive them back, and still be counted for the rounds in between. So for
//! rounds deposited before the connection, on a deployment upgraded from v0.1,
//! a position can be over-counted, and `pool >= outstanding` is the figure to
//! watch there. A deployment made from this code has no such positions.
//! `settle` remains, permissionless, to bring an old address up to date; for
//! any other address it changes nothing.
//!
//! ## Solvency
//!
//! `total_shares` is the token's supply cap, and the constructor refuses any
//! other number. The token issues exactly once and never above that cap, so
//! positions never add up to more than a round was divided by, and payouts
//! cannot exceed deposits. `pool` and `outstanding` let anyone check the
//! consequence of that on-chain instead of taking it on trust.
#![no_std]

mod errors;
mod events;

pub use errors::Error;

use sabai_access as access;
use sabai_interfaces::{BalanceHook, HookedTokenClient, RegistryClient};
use soroban_sdk::{
    contract, contractimpl, contracttype, panic_with_error, token, Address, BytesN, Env,
};

/// Fixed-point scale for the accumulator (1e12 keeps i128 far from overflow
/// at PoC magnitudes: deposits <= 1e12 minimal units * 1e12 / 1e3 shares ~ 1e21).
///
/// The ceiling is on lifetime deposits: `balance * acc` has to fit i128, which
/// holds up to roughly 1.7e26 minimal units deposited in total. That is out of
/// reach for a 7-decimal asset such as XLM or USDC on Stellar. A payment token
/// with 18 decimals would reach it at about 170 million tokens, and would need
/// a smaller scale.
const SCALE: i128 = 1_000_000_000_000;

/// A holder's position as of the last settle.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Position {
    /// Shares the holder had when the position was last settled.
    pub balance: i128,
    /// Accumulator level at that moment.
    pub acc: i128,
}

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    ShareToken,
    PaymentToken,
    /// Compliance registry, consulted on `claim` only.
    Registry,
    TotalShares,
    /// Cumulative rewards per share, scaled by `SCALE`. Only ever grows.
    AccPerShare,
    TotalDeposited,
    /// Lifetime total paid out across every holder.
    TotalClaimed,
    /// Last settled position of a holder.
    Settled(Address),
    /// Rewards banked by a settle and not yet paid out.
    Owed(Address),
    /// Lifetime total the holder has claimed.
    Claimed(Address),
}

fn get<T: soroban_sdk::TryFromVal<Env, soroban_sdk::Val>>(env: &Env, key: &DataKey) -> T {
    env.storage().instance().get(key).unwrap()
}

fn persistent_get_or_zero(env: &Env, key: &DataKey) -> i128 {
    env.storage().persistent().get(key).unwrap_or(0)
}

fn persistent_set(env: &Env, key: &DataKey, value: &i128) {
    env.storage().persistent().set(key, value);
    access::extend_persistent_ttl(env, key);
}

/// An address nobody has settled yet has a zero balance on record, so
/// `earning` is zero and it inherits none of the accumulator's history.
fn read_position(env: &Env, user: &Address) -> Position {
    env.storage()
        .persistent()
        .get(&DataKey::Settled(user.clone()))
        .unwrap_or(Position { balance: 0, acc: 0 })
}

fn write_position(env: &Env, user: &Address, position: &Position) {
    let key = DataKey::Settled(user.clone());
    env.storage().persistent().set(&key, position);
    access::extend_persistent_ttl(env, &key);
}

fn share_balance(env: &Env, user: &Address) -> i128 {
    let share_token: Address = get(env, &DataKey::ShareToken);
    token::Client::new(env, &share_token).balance(user)
}

/// A suspended holder cannot be paid. This asks for `frozen` rather than
/// `allowed` on purpose, so the deployment-wide pause does not reach in here:
/// halting the asset must not withhold rent a holder has already earned.
/// Accrual continues throughout; the money waits in the pool.
fn require_not_frozen(env: &Env, user: &Address) {
    let registry: Address = get(env, &DataKey::Registry);
    if RegistryClient::new(env, &registry).frozen(user) {
        panic_with_error!(env, Error::HolderFrozen);
    }
}

/// What `user` has earned since their position was last stamped, given the
/// balance they held over that stretch.
///
/// `min` is the guard: only shares that were both on record and actually held
/// count. For a position the token keeps in step the two are equal and this is
/// the exact figure. For an address from before the token was connected it is
/// a cap on what is held now, not a record of what was held throughout - see
/// the module notes.
fn accrued(env: &Env, position: &Position, held: i128) -> i128 {
    let earning = held.min(position.balance);
    let acc: i128 = get(env, &DataKey::AccPerShare);
    earning
        .checked_mul(acc - position.acc)
        .map(|v| v / SCALE)
        .unwrap_or_else(|| panic_with_error!(env, Error::Overflow))
}

/// Rewards `user` could claim right now: what earlier stamps banked, plus
/// what has accrued since the last one.
fn pending(env: &Env, user: &Address) -> i128 {
    let position = read_position(env, user);
    persistent_get_or_zero(env, &DataKey::Owed(user.clone()))
        + accrued(env, &position, share_balance(env, user))
}

/// Bank what `user` earned while holding `before` shares, then record that
/// they hold `after` from this accumulator level on. Returns the banked total.
///
/// The one place a position is written, so the token's hook and a holder's own
/// claim cannot disagree about how it is done.
fn stamp(env: &Env, user: &Address, before: i128, after: i128) -> i128 {
    let position = read_position(env, user);
    let owed_key = DataKey::Owed(user.clone());
    let owed = persistent_get_or_zero(env, &owed_key) + accrued(env, &position, before);
    persistent_set(env, &owed_key, &owed);
    write_position(
        env,
        user,
        &Position {
            balance: after,
            acc: get(env, &DataKey::AccPerShare),
        },
    );
    owed
}

/// Stamp a position against the balance the token reports. Only reachable
/// from entrypoints the token does not call, so the token is never on the
/// stack when its balance is read.
fn settle_position(env: &Env, user: &Address) -> i128 {
    let balance = share_balance(env, user);
    stamp(env, user, balance, balance)
}

#[contract]
pub struct RewardsDistributor;

#[contractimpl]
impl RewardsDistributor {
    /// Deploy-time initialization.
    ///
    /// * `total_shares` - the fixed share supply the pro-rata math divides by.
    ///   It has to equal the share token's supply cap, and the constructor
    ///   asks the token: a smaller number would let the distributor promise
    ///   more than it holds, so a mismatch fails the deployment.
    pub fn __constructor(
        env: Env,
        admin: Address,
        share_token: Address,
        payment_token: Address,
        registry: Address,
        total_shares: i128,
    ) {
        if total_shares <= 0 {
            panic_with_error!(&env, Error::InvalidAmount);
        }
        if HookedTokenClient::new(&env, &share_token).max_supply() != total_shares {
            panic_with_error!(&env, Error::SupplyMismatch);
        }
        access::init(&env, &admin);
        env.storage()
            .instance()
            .set(&DataKey::ShareToken, &share_token);
        env.storage()
            .instance()
            .set(&DataKey::PaymentToken, &payment_token);
        env.storage().instance().set(&DataKey::Registry, &registry);
        env.storage()
            .instance()
            .set(&DataKey::TotalShares, &total_shares);
        env.storage().instance().set(&DataKey::AccPerShare, &0_i128);
        env.storage()
            .instance()
            .set(&DataKey::TotalDeposited, &0_i128);
        env.storage()
            .instance()
            .set(&DataKey::TotalClaimed, &0_i128);
        access::extend_instance_ttl(&env);
    }

    /// Deposit a reward round for everyone holding shares right now. Admin or
    /// operator; on the platform this is the writer bot distributing rent
    /// income, month after month, which is exactly the job a hot key exists
    /// for. It is also the safest call in the deployment to give away: the
    /// money moves from `from` into the pool, and this contract has no
    /// entrypoint that moves it back out to anyone but a holder claiming.
    ///
    /// Holders who acquire shares after this call earn nothing from it, which
    /// is the point: you cannot be paid rent for a month you did not own the
    /// property.
    pub fn deposit(env: Env, from: Address, amount: i128) {
        access::require_manager(&env, &from);
        if amount <= 0 {
            panic_with_error!(&env, Error::InvalidAmount);
        }
        // A round is divided among positions, and positions are only right if
        // the token reports every movement of shares here. Until it does,
        // taking a round would be promising money against a register this
        // contract cannot see.
        let share_token: Address = get(&env, &DataKey::ShareToken);
        if HookedTokenClient::new(&env, &share_token).rewards_hook()
            != Some(env.current_contract_address())
        {
            panic_with_error!(&env, Error::HookNotWired);
        }

        let payment_token: Address = get(&env, &DataKey::PaymentToken);
        token::Client::new(&env, &payment_token).transfer(
            &from,
            env.current_contract_address(),
            &amount,
        );

        let total_shares: i128 = get(&env, &DataKey::TotalShares);
        let acc: i128 = get(&env, &DataKey::AccPerShare);
        let delta = amount
            .checked_mul(SCALE)
            .map(|v| v / total_shares)
            .unwrap_or_else(|| panic_with_error!(&env, Error::Overflow));
        env.storage()
            .instance()
            .set(&DataKey::AccPerShare, &(acc + delta));

        let total: i128 = get(&env, &DataKey::TotalDeposited);
        env.storage()
            .instance()
            .set(&DataKey::TotalDeposited, &(total + amount));
        access::extend_instance_ttl(&env);

        events::Deposit { from, amount }.publish(&env);
    }

    /// Bring an address up to date without paying anything out. Permissionless
    /// and free of authorization on purpose: it can only ever move rewards
    /// from "accruing" to "banked" for the address named, so anyone may run it
    /// for anyone.
    ///
    /// The token's hook already does this on every movement of shares, so for
    /// a position it keeps in step this changes nothing. It is here for an
    /// address whose position predates the connection.
    pub fn settle(env: Env, user: Address) {
        let owed = settle_position(&env, &user);
        let earning = read_position(&env, &user).balance;
        access::extend_instance_ttl(&env);
        events::Settled {
            user,
            earning,
            owed,
        }
        .publish(&env);
    }

    /// Claim everything accrued to the caller. Settles first, so a claim is
    /// always against an up-to-date position.
    pub fn claim(env: Env, user: Address) {
        user.require_auth();
        require_not_frozen(&env, &user);

        let amount = settle_position(&env, &user);
        if amount <= 0 {
            panic_with_error!(&env, Error::NothingToClaim);
        }
        persistent_set(&env, &DataKey::Owed(user.clone()), &0_i128);

        let payment_token: Address = get(&env, &DataKey::PaymentToken);
        token::Client::new(&env, &payment_token).transfer(
            &env.current_contract_address(),
            &user,
            &amount,
        );

        let claimed = persistent_get_or_zero(&env, &DataKey::Claimed(user.clone()));
        persistent_set(&env, &DataKey::Claimed(user.clone()), &(claimed + amount));
        let total_claimed: i128 = get(&env, &DataKey::TotalClaimed);
        env.storage()
            .instance()
            .set(&DataKey::TotalClaimed, &(total_claimed + amount));
        access::extend_instance_ttl(&env);

        events::Claim { user, amount }.publish(&env);
    }

    // Governance - identical in all five contracts, see `sabai_access`.

    pub fn admin(env: Env) -> Address {
        access::admin(&env)
    }

    /// The hot key that may deposit a reward round.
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

    /// Rewards the holder can claim right now.
    pub fn claimable(env: Env, user: Address) -> i128 {
        pending(&env, &user)
    }

    /// Lifetime total the holder has already claimed.
    pub fn claimed(env: Env, user: Address) -> i128 {
        persistent_get_or_zero(&env, &DataKey::Claimed(user.clone()))
    }

    /// Lifetime rewards for the holder: already claimed + claimable now.
    pub fn earned(env: Env, user: Address) -> i128 {
        let claimed = persistent_get_or_zero(&env, &DataKey::Claimed(user.clone()));
        claimed + pending(&env, &user)
    }

    /// The holder's position as last stamped. `balance` is how many shares
    /// are earning for them. It equals what they hold, except for an address
    /// from before the token was connected, which `settle` brings up to date.
    pub fn position(env: Env, user: Address) -> Position {
        read_position(&env, &user)
    }

    /// Total rewards ever deposited by the issuer.
    pub fn total_deposited(env: Env) -> i128 {
        get(&env, &DataKey::TotalDeposited)
    }

    /// Total paid out across every holder.
    pub fn total_claimed(env: Env) -> i128 {
        get(&env, &DataKey::TotalClaimed)
    }

    /// Payment token this contract is actually holding.
    ///
    /// Together with `outstanding` this is the solvency check, and it is a
    /// check anyone can run from an explorer without trusting a word of this
    /// documentation. Our Polygon contracts expose the same pair
    /// (`rewardStorage` / `needRewardStorage`); the difference is that there
    /// the admin can withdraw the backing and the discipline is off-chain,
    /// whereas this contract has no withdrawal entrypoint at all. Deposited
    /// rent can only ever leave through a holder's `claim`.
    pub fn pool(env: Env) -> i128 {
        let payment_token: Address = get(&env, &DataKey::PaymentToken);
        token::Client::new(&env, &payment_token).balance(&env.current_contract_address())
    }

    /// Upper bound on what every holder could still claim.
    ///
    /// Deposited minus claimed, which over-states the real liability: rounds
    /// that accrued to shares held by the sale contract, or forfeited by a
    /// transfer before a settle, are counted here and will never be claimed.
    /// Over-stating is the safe direction - `pool >= outstanding` proves
    /// solvency, and it stays true even as the bound loosens.
    pub fn outstanding(env: Env) -> i128 {
        let deposited: i128 = get(&env, &DataKey::TotalDeposited);
        let claimed: i128 = get(&env, &DataKey::TotalClaimed);
        deposited - claimed
    }

    /// The compliance registry consulted before a payout.
    pub fn registry(env: Env) -> Address {
        get(&env, &DataKey::Registry)
    }

    pub fn payment_token(env: Env) -> Address {
        get(&env, &DataKey::PaymentToken)
    }

    pub fn total_shares(env: Env) -> i128 {
        get(&env, &DataKey::TotalShares)
    }
}

/// The share token reporting a balance change. See `sabai_interfaces`.
#[contractimpl]
impl BalanceHook for RewardsDistributor {
    /// Bank what `holder` earned on the shares they held, then start counting
    /// against the new balance. Callable by the share token and nobody else.
    ///
    /// This is what keeps every position equal to the balance it describes.
    /// Shares earn for whoever holds them from the ledger they arrive, stop
    /// the ledger they leave, and what was earned in between stays banked for
    /// the holder who earned it - none of which the holder has to ask for.
    ///
    /// No event: the token's own `Transfer`, `Mint` or `Burn` in the same
    /// transaction already says what moved, and an indexer can rebuild every
    /// position from those.
    fn sync(env: Env, holder: Address, before: i128, after: i128) {
        // The token is the direct caller, which is all its authorization
        // takes. Anyone else would need the token's own signature.
        let share_token: Address = get(&env, &DataKey::ShareToken);
        share_token.require_auth();
        stamp(&env, &holder, before, after);
        access::extend_instance_ttl(&env);
    }

    /// The token whose holders this contract pays. Reads storage and calls
    /// nothing, so the token can ask it while connecting the hook.
    fn share_token(env: Env) -> Address {
        get(&env, &DataKey::ShareToken)
    }
}

#[cfg(test)]
mod test;
#[cfg(test)]
mod test_invariants;
