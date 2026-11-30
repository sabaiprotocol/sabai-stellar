//! The interfaces the contracts call each other through.
//!
//! A cross-contract call names a function and passes values; nothing checks
//! either against the callee until the transaction runs. Declaring each
//! interface once, here, turns that into a compile-time check on both sides:
//! the caller uses the generated client, and the callee implements the trait,
//! so a signature that drifts stops either of them building.
//!
//! Only the functions another contract actually calls are listed. Each
//! contract's full interface is its own `#[contractimpl]`.
//!
//! ## Which way the calls go
//!
//! ```text
//!   asset-sale ─────┐
//!   asset-exchange ─┼──> compliance-registry   (allowed)
//!   share-token ────┘                          (and participant, from the token)
//!   rewards-distributor ──> compliance-registry (frozen)
//!   share-token ──> rewards-distributor         (sync, on every balance change;
//!                                                share_token, once, when connecting)
//!   rewards-distributor ──> share-token         (balance, rewards_hook, max_supply)
//! ```
//!
//! The last two lines are the only pair that points both ways, and the host
//! forbids re-entering a contract inside one call stack. So the two never
//! overlap: `sync` is handed the balances rather than reading them back,
//! `share_token` reads the distributor's own storage and calls nothing, and
//! the distributor only calls the token from entrypoints the token does not
//! call.
#![no_std]

use soroban_sdk::{contractclient, Address, Env};

/// What the other contracts ask the compliance registry.
#[contractclient(name = "RegistryClient")]
pub trait Registry {
    /// May this address hold shares right now? False while the deployment is
    /// halted or the address is frozen.
    fn allowed(env: Env, addr: Address) -> bool;

    /// Is this address suspended? Unlike `allowed`, not affected by the halt.
    fn frozen(env: Env, addr: Address) -> bool;

    /// Was this address admitted as a protocol contract - a sale holding
    /// inventory, an exchange holding escrow - rather than as an investor?
    fn participant(env: Env, addr: Address) -> bool;
}

/// What the share token tells the rewards distributor.
#[contractclient(name = "BalanceHookClient")]
pub trait BalanceHook {
    /// `holder`'s balance has changed from `before` to `after`.
    ///
    /// Called by the token for each side of every movement of shares, in the
    /// transaction that moves them. The implementation must authenticate the
    /// caller as the token - anyone else able to call this could rewrite a
    /// holder's position - and must not call the token back.
    fn sync(env: Env, holder: Address, before: i128, after: i128);

    /// The token this distributor pays the holders of. The token asks before
    /// it connects a hook, so a mistyped address, or a distributor built for
    /// another asset, is refused instead of being wired in for good. Must not
    /// call the token back.
    fn share_token(env: Env) -> Address;
}

/// What the rewards distributor asks the share token, beyond SEP-41.
#[contractclient(name = "HookedTokenClient")]
pub trait HookedToken {
    /// The contract told about every balance change, once one is connected.
    fn rewards_hook(env: Env) -> Option<Address>;

    /// Ceiling on the supply, fixed when the token was deployed. The
    /// distributor divides every round by it, so it checks the figure it was
    /// given against this one before it accepts either.
    fn max_supply(env: Env) -> i128;
}
