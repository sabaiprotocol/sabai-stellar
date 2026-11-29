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
//!   share-token ────┘
//!   rewards-distributor ──> compliance-registry (frozen)
//! ```
//!
//! No arrow points back at the contract it starts from, which is what the host
//! requires: a contract cannot be re-entered inside one call stack.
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
}
