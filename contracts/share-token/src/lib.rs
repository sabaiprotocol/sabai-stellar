//! Fractional share token: SEP-41 compatible, permissioned.
//!
//! One token is one indivisible share of the tokenized asset (decimals = 0),
//! the same unit Sabai issues on Polygon.
//!
//! The interface is the standard one, but the token is not free-floating.
//! Every movement of shares (mint, transfer, transfer_from) asks the
//! compliance registry whether both sides may hold them. Putting the check
//! here rather than only in the sale and exchange contracts is what makes the
//! eligibility gate binding: without it a holder could send shares
//! wallet-to-wallet and step around it.
//!
//! Two entrypoints answer to the issuer rather than to the holder, both of
//! them modelled on the Polygon contracts: `mint` runs exactly once, and
//! `revoke_shares` moves shares back into custody without the holder's
//! signature. See each for what bounds them. Both are admin-only, and the
//! admin is a 2-of-3 multisig - neither is reachable by the hot operator key.
//!
//! The token also carries the pointer to the legal wrapper the shares are
//! shares *of*: see `Terms`.
#![no_std]

mod errors;
mod events;

pub use errors::Error;

use sabai_access as access;
use sabai_interfaces::{BalanceHookClient, HookedToken, RegistryClient};
use soroban_sdk::{
    contract, contractimpl, contracttype, panic_with_error, token, Address, BytesN, Env,
    MuxedAddress, String,
};

/// The legal wrapper these shares represent an interest in.
///
/// A tokenized building is two things that have to stay tied together: an
/// entry in this contract's balance map, and a share of the company that holds
/// title to the property. Nothing on-chain can enforce the second half, but a
/// token that does not even *name* it leaves a holder with no way to find out
/// what they own. So the pointer and the hash live on-chain, and the documents
/// they point at live wherever the issuer publishes them.
///
/// `doc_hash` is what makes it more than a link: a subscription agreement
/// quietly rewritten after investors signed no longer hashes to the value the
/// ledger recorded, and anyone can check that without asking the issuer.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Terms {
    /// The entity holding title - normally a per-asset SPV.
    pub issuer: String,
    /// Law the SPV and the offering are governed by.
    pub jurisdiction: String,
    /// Where the signed document bundle is published (IPFS CID or https URL).
    pub uri: String,
    /// sha256 of that bundle.
    pub doc_hash: BytesN<32>,
    /// False while the asset is a demonstration rather than a property. This
    /// is a field rather than a README line because a wallet reading the
    /// contract has to be able to tell.
    pub is_real_asset: bool,
}

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    Name,
    Symbol,
    TotalSupply,
    /// Hard ceiling on TotalSupply, fixed at deployment.
    MaxSupply,
    /// Set by the one and only `mint`.
    Issued,
    /// Custody address: receives the issuance, and the only destination a
    /// forced revocation can send shares to. Fixed at deployment.
    Treasury,
    /// Compliance registry consulted on every movement of shares.
    Registry,
    /// The legal wrapper behind the asset. Unset until the issuer publishes it.
    Terms,
    /// The contract told about every balance change. Unset until connected.
    RewardsHook,
    Balance(Address),
    Allowance(Address, Address),
}

#[contracttype]
#[derive(Clone)]
pub struct AllowanceValue {
    pub amount: i128,
    pub expiration_ledger: u32,
}

fn checked_add(env: &Env, a: i128, b: i128) -> i128 {
    a.checked_add(b)
        .unwrap_or_else(|| panic_with_error!(env, Error::Overflow))
}

fn check_non_negative(env: &Env, amount: i128) {
    if amount < 0 {
        panic_with_error!(env, Error::NegativeAmount);
    }
}

/// Stricter than `check_non_negative`, for the two entrypoints where a zero is
/// not a harmless no-op: `mint` would spend the one issuance on nothing and
/// brick the asset permanently, and `revoke_shares` would publish a
/// confiscation that never happened.
fn check_positive(env: &Env, amount: i128) {
    if amount <= 0 {
        panic_with_error!(env, Error::NegativeAmount);
    }
}

/// Reading a balance keeps it alive, as in the reference token: a holder who
/// only ever collects income never writes their balance, and it must not be
/// archived under them.
fn read_balance(env: &Env, id: &Address) -> i128 {
    let key = DataKey::Balance(id.clone());
    match env.storage().persistent().get::<DataKey, i128>(&key) {
        Some(balance) => {
            access::extend_persistent_ttl(env, &key);
            balance
        }
        None => 0,
    }
}

fn write_balance(env: &Env, id: &Address, amount: i128) {
    let key = DataKey::Balance(id.clone());
    env.storage().persistent().set(&key, &amount);
    access::extend_persistent_ttl(env, &key);
}

/// Tell the rewards hook that `holder`'s balance changed.
///
/// The distributor pays income pro rata to balances, and it can only do that
/// soundly if it sees every change: a balance it learned about late is a
/// balance somebody else may already have been paid for. So every path that
/// writes a balance ends here - transfer, mint, burn and forced revocation.
///
/// The balances are passed rather than read back by the distributor, because
/// reading would call this token while it is still on the stack.
fn notify(env: &Env, holder: &Address, before: i128, after: i128) {
    if before == after {
        return;
    }
    if let Some(hook) = env
        .storage()
        .instance()
        .get::<DataKey, Address>(&DataKey::RewardsHook)
    {
        BalanceHookClient::new(env, &hook).sync(holder, &before, &after);
    }
}

fn read_allowance(env: &Env, from: &Address, spender: &Address) -> i128 {
    let key = DataKey::Allowance(from.clone(), spender.clone());
    match env.storage().temporary().get::<_, AllowanceValue>(&key) {
        Some(a) if a.expiration_ledger >= env.ledger().sequence() => a.amount,
        _ => 0,
    }
}

fn spend_allowance(env: &Env, from: &Address, spender: &Address, amount: i128) {
    let allowance = read_allowance(env, from, spender);
    if allowance < amount {
        panic_with_error!(env, Error::InsufficientAllowance);
    }
    let key = DataKey::Allowance(from.clone(), spender.clone());
    if let Some(mut a) = env.storage().temporary().get::<_, AllowanceValue>(&key) {
        a.amount = allowance - amount;
        env.storage().temporary().set(&key, &a);
    }
}

fn move_tokens(env: &Env, from: &Address, to: &Address, amount: i128) {
    let from_before = read_balance(env, from);
    if from_before < amount {
        panic_with_error!(env, Error::InsufficientBalance);
    }
    if from == to {
        // Nothing changes hands. The entry is rewritten only to refresh its
        // TTL, as a transfer always has.
        write_balance(env, from, from_before);
        return;
    }
    let from_after = from_before - amount;
    let to_before = read_balance(env, to);
    let to_after = checked_add(env, to_before, amount);
    write_balance(env, from, from_after);
    write_balance(env, to, to_after);
    notify(env, from, from_before, from_after);
    notify(env, to, to_before, to_after);
}

/// Ask the registry whether an address may hold shares.
///
/// The registry is a separate contract rather than a callback into
/// asset-sale: the sale invokes this token during a purchase, so a check that
/// called back into the sale would re-enter it inside the same call stack,
/// which the host forbids.
fn require_allowed(env: &Env, addr: &Address) {
    let registry: Address = env.storage().instance().get(&DataKey::Registry).unwrap();
    if !RegistryClient::new(env, &registry).allowed(addr) {
        panic_with_error!(env, Error::NotAllowed);
    }
}

fn burn_supply(env: &Env, from: &Address, amount: i128) {
    let before = read_balance(env, from);
    if before < amount {
        panic_with_error!(env, Error::InsufficientBalance);
    }
    write_balance(env, from, before - amount);
    notify(env, from, before, before - amount);
    let supply: i128 = env
        .storage()
        .instance()
        .get(&DataKey::TotalSupply)
        .unwrap_or(0);
    env.storage()
        .instance()
        .set(&DataKey::TotalSupply, &(supply - amount));
    events::Burn {
        from: from.clone(),
        amount,
    }
    .publish(env);
}

#[contract]
pub struct ShareToken;

#[contractimpl]
impl ShareToken {
    /// Deploy-time initialization (runs exactly once, atomically with deploy).
    ///
    /// * `registry` is shared across every asset on the platform - an investor
    ///   verified once can hold shares of all of them.
    /// * `treasury` receives the issuance and is the only address a forced
    ///   revocation can move shares to. No setter: the key that can confiscate
    ///   must not also be able to choose where the shares land.
    /// * `max_supply` is the asset's share count and cannot be raised later.
    ///   rewards-distributor divides income by that same number, so a token
    ///   able to mint past it could promise more rent than was ever deposited.
    pub fn __constructor(
        env: Env,
        admin: Address,
        name: String,
        symbol: String,
        registry: Address,
        treasury: Address,
        max_supply: i128,
    ) {
        if max_supply <= 0 {
            panic_with_error!(&env, Error::InvalidSupplyCap);
        }
        access::init(&env, &admin);
        env.storage().instance().set(&DataKey::Registry, &registry);
        env.storage().instance().set(&DataKey::Treasury, &treasury);
        env.storage().instance().set(&DataKey::Name, &name);
        env.storage().instance().set(&DataKey::Symbol, &symbol);
        env.storage().instance().set(&DataKey::TotalSupply, &0_i128);
        env.storage()
            .instance()
            .set(&DataKey::MaxSupply, &max_supply);
        env.storage().instance().set(&DataKey::Issued, &false);
        access::extend_instance_ttl(&env);
    }

    /// Issue the asset's shares. Admin only, and callable **once** - a second
    /// call fails whatever the amount, so the amount has to be positive: a
    /// `mint(to, 0)` would otherwise spend the single issuance on nothing and
    /// leave the asset permanently unable to have any shares at all.
    ///
    /// A tokenized building is issued, not printed on demand: the share count
    /// is a property of the asset and of the legal wrapper behind it, so the
    /// contract enforces it rather than trusting an operator to stop. That is
    /// also what makes `total_shares` in rewards-distributor an invariant
    /// instead of an agreement - the supply it divides income by is fixed
    /// before the first investor arrives and cannot be diluted afterwards.
    ///
    /// Issuing less than `max_supply` is allowed and safe: the distributor
    /// still divides by the cap, so the unissued fraction of every round
    /// simply stays in the pool. It is never over-promised.
    ///
    /// `to` is normally the treasury, which then funds the sale contract with
    /// whatever tranche is actually being offered. It is a parameter rather
    /// than the stored treasury because a real issuance may go to a custodian
    /// the platform does not control.
    pub fn mint(env: Env, to: Address, amount: i128) {
        check_positive(&env, amount);
        let admin = access::require_admin(&env);
        require_allowed(&env, &to);

        if env
            .storage()
            .instance()
            .get(&DataKey::Issued)
            .unwrap_or(false)
        {
            panic_with_error!(&env, Error::AlreadyIssued);
        }

        let supply: i128 = env
            .storage()
            .instance()
            .get(&DataKey::TotalSupply)
            .unwrap_or(0);
        let new_supply = checked_add(&env, supply, amount);
        let max_supply: i128 = env.storage().instance().get(&DataKey::MaxSupply).unwrap();
        if new_supply > max_supply {
            panic_with_error!(&env, Error::SupplyCapExceeded);
        }
        env.storage()
            .instance()
            .set(&DataKey::TotalSupply, &new_supply);
        env.storage().instance().set(&DataKey::Issued, &true);
        let before = read_balance(&env, &to);
        let credited = checked_add(&env, before, amount);
        write_balance(&env, &to, credited);
        notify(&env, &to, before, credited);
        access::extend_instance_ttl(&env);

        events::Mint { admin, to, amount }.publish(&env);
    }

    /// Move `amount` shares from `from` to the treasury without the holder's
    /// signature. Admin only.
    ///
    /// A security token needs this and a payment token does not: a court order,
    /// a probate transfer, a sanctions confiscation, or a holder whose keys are
    /// gone are all cases where the register of ownership has to change and the
    /// holder cannot or will not sign. Our Polygon contracts carry the same
    /// entrypoint. Three things bound it:
    ///
    /// * the destination is the treasury fixed at deployment, so this cannot be
    ///   used to move shares to an address of the admin's choosing;
    /// * it publishes `SharesRevoked` next to the standard `Transfer`, so a
    ///   confiscation can never be mistaken for a trade in the log;
    /// * it is the only path in this contract that skips the registry check on
    ///   purpose - the address being confiscated from is usually the one that
    ///   was frozen or revoked, and requiring it to be eligible would make the
    ///   entrypoint useless in exactly the case it exists for.
    ///
    /// It is deliberately not blocked by the deployment-wide pause: an incident
    /// is when this is most likely to be needed.
    ///
    /// Two addresses it refuses. The treasury, because moving shares from the
    /// treasury to the treasury would publish a confiscation that never
    /// happened. And any protocol contract: the shares a sale or an exchange
    /// holds belong to its inventory or to its sellers' orders, and taking
    /// them from under the contract would leave it owing shares it no longer
    /// has. Unsold inventory leaves through the sale's own `withdraw_shares`.
    pub fn revoke_shares(env: Env, from: Address, amount: i128) {
        check_positive(&env, amount);
        access::require_admin(&env);

        let treasury: Address = env.storage().instance().get(&DataKey::Treasury).unwrap();
        let registry: Address = env.storage().instance().get(&DataKey::Registry).unwrap();
        if from == treasury || RegistryClient::new(&env, &registry).participant(&from) {
            panic_with_error!(&env, Error::NotRevocable);
        }
        move_tokens(&env, &from, &treasury, amount);
        access::extend_instance_ttl(&env);

        events::SharesRevoked {
            from: from.clone(),
            amount,
        }
        .publish(&env);
        events::Transfer {
            from,
            to: treasury,
            amount,
        }
        .publish(&env);
    }

    /// Publish the legal wrapper behind the shares, or replace it when the
    /// documents are re-executed. Admin only.
    ///
    /// Replacing rather than appending is the honest shape for a PoC, and it
    /// is also the reason every version is announced in an event: the current
    /// value says what is in force, and the log says what was in force when
    /// any given investor bought. A production issuer keeps the superseded
    /// bundles published at their own URIs so both remain retrievable.
    pub fn set_terms(env: Env, terms: Terms) {
        access::require_admin(&env);
        // An all-zero hash is what a caller who has no document to hash ends up
        // passing, and it would sit on-chain looking exactly like a real one.
        // No sha256 of anything is 32 zero bytes.
        if terms.uri.is_empty()
            || terms.jurisdiction.is_empty()
            || terms.issuer.is_empty()
            || terms.doc_hash == BytesN::from_array(&env, &[0u8; 32])
        {
            panic_with_error!(&env, Error::IncompleteTerms);
        }
        env.storage().instance().set(&DataKey::Terms, &terms);
        access::extend_instance_ttl(&env);

        events::TermsSet {
            doc_hash: terms.doc_hash,
            uri: terms.uri,
        }
        .publish(&env);
    }

    /// Connect the rewards distributor, which is then told about every
    /// balance change. Admin only, only once, and only before the issuance.
    ///
    /// Before the issuance, because that is the only moment at which there is
    /// nothing to have missed: a distributor connected to shares already in
    /// holders' hands starts with no record of who holds what. Connected
    /// first, it sees the mint and every movement after it.
    ///
    /// The address is checked, not trusted. It has to answer `share_token`
    /// with this contract, which a mistyped address, an ordinary account or a
    /// distributor built for another asset cannot do. Without the check any of
    /// those would be wired in for good and every transfer would fail on it.
    ///
    /// Once, because the distributor's accounting is sound only if it has seen
    /// every movement of shares since it started counting. A hook that could
    /// be detached and re-attached would leave a window in which shares move
    /// unobserved, and whoever moved them could be paid twice for the rounds
    /// either side of it. A distributor that needs replacing is upgraded in
    /// place, behind the same 2-of-3, and keeps its address.
    ///
    /// The cost is that a transfer now depends on the distributor answering.
    /// It is the same admin that controls both contracts, and the distributor
    /// refuses to take a round until it is connected here, so the two cannot
    /// be half set up without that being visible.
    pub fn set_rewards_hook(env: Env, hook: Address) {
        access::require_admin(&env);
        if env.storage().instance().has(&DataKey::RewardsHook) {
            panic_with_error!(&env, Error::RewardsHookAlreadySet);
        }
        if env
            .storage()
            .instance()
            .get(&DataKey::Issued)
            .unwrap_or(false)
        {
            panic_with_error!(&env, Error::HookAfterIssuance);
        }
        // `try_`, so that an address with no contract behind it is reported as
        // a wrong hook and not as a host error nobody can read.
        match BalanceHookClient::new(&env, &hook).try_share_token() {
            Ok(Ok(token)) if token == env.current_contract_address() => {}
            _ => panic_with_error!(&env, Error::InvalidRewardsHook),
        }
        env.storage().instance().set(&DataKey::RewardsHook, &hook);
        access::extend_instance_ttl(&env);
        events::RewardsHookSet { hook }.publish(&env);
    }

    /// The legal wrapper, if the issuer has published one. `None` is a real
    /// answer and a wallet should show it as one: shares with no terms behind
    /// them are shares of nothing.
    pub fn terms(env: Env) -> Option<Terms> {
        env.storage().instance().get(&DataKey::Terms)
    }

    // Governance - identical in all five contracts, see `sabai_access`.

    pub fn admin(env: Env) -> Address {
        access::admin(&env)
    }

    pub fn set_operator(env: Env, operator: Address) {
        access::set_operator(&env, operator);
    }

    /// Stored for symmetry with the other four contracts and unused here: this
    /// token has no entrypoint a hot key may call. Issuing and confiscating
    /// shares are exactly the decisions that must cost two signatures.
    pub fn operator(env: Env) -> Address {
        access::operator(&env)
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

    /// The compliance registry every movement of shares is checked against.
    pub fn registry(env: Env) -> Address {
        env.storage().instance().get(&DataKey::Registry).unwrap()
    }

    pub fn total_supply(env: Env) -> i128 {
        env.storage()
            .instance()
            .get(&DataKey::TotalSupply)
            .unwrap_or(0)
    }

    /// Has the one-time issuance already happened?
    pub fn issued(env: Env) -> bool {
        env.storage()
            .instance()
            .get(&DataKey::Issued)
            .unwrap_or(false)
    }

    /// Custody address: where the issuance went and the only place a forced
    /// revocation can send shares.
    pub fn treasury(env: Env) -> Address {
        env.storage().instance().get(&DataKey::Treasury).unwrap()
    }
}

/// What the rewards distributor asks beyond SEP-41. Implemented against the
/// shared trait so the two contracts cannot drift apart.
#[contractimpl]
impl HookedToken for ShareToken {
    /// The contract told about every balance change, or `None` until one is
    /// connected.
    fn rewards_hook(env: Env) -> Option<Address> {
        env.storage().instance().get(&DataKey::RewardsHook)
    }

    /// Ceiling on `total_supply`, fixed at deployment and with no setter.
    fn max_supply(env: Env) -> i128 {
        env.storage().instance().get(&DataKey::MaxSupply).unwrap()
    }
}

#[contractimpl]
impl token::TokenInterface for ShareToken {
    fn allowance(env: Env, from: Address, spender: Address) -> i128 {
        read_allowance(&env, &from, &spender)
    }

    fn approve(env: Env, from: Address, spender: Address, amount: i128, live_until_ledger: u32) {
        from.require_auth();
        check_non_negative(&env, amount);

        if amount > 0 && live_until_ledger < env.ledger().sequence() {
            panic_with_error!(env, Error::InvalidExpirationLedger);
        }

        let key = DataKey::Allowance(from.clone(), spender.clone());
        env.storage().temporary().set(
            &key,
            &AllowanceValue {
                amount,
                expiration_ledger: live_until_ledger,
            },
        );
        if amount > 0 {
            let live_for = live_until_ledger.saturating_sub(env.ledger().sequence());
            env.storage()
                .temporary()
                .extend_ttl(&key, live_for, live_for);
        }

        events::Approve {
            from,
            spender,
            amount,
            live_until_ledger,
        }
        .publish(&env);
    }

    fn balance(env: Env, id: Address) -> i128 {
        read_balance(&env, &id)
    }

    /// `to` is a MuxedAddress (CAP-67): wallets/exchanges may attach a mux id
    /// to one Stellar account. Balances are tracked per underlying Address.
    fn transfer(env: Env, from: Address, to: MuxedAddress, amount: i128) {
        from.require_auth();
        check_non_negative(&env, amount);
        let to_addr = to.address();
        // Both sides: a revoked holder must not be able to move shares out,
        // and no one may push shares onto an address that was never cleared.
        require_allowed(&env, &from);
        require_allowed(&env, &to_addr);
        move_tokens(&env, &from, &to_addr, amount);
        access::extend_instance_ttl(&env);
        events::Transfer {
            from,
            to: to_addr,
            amount,
        }
        .publish(&env);
    }

    fn transfer_from(env: Env, spender: Address, from: Address, to: Address, amount: i128) {
        spender.require_auth();
        check_non_negative(&env, amount);
        require_allowed(&env, &from);
        require_allowed(&env, &to);
        spend_allowance(&env, &from, &spender, amount);
        move_tokens(&env, &from, &to, amount);
        access::extend_instance_ttl(&env);
        events::Transfer { from, to, amount }.publish(&env);
    }

    /// Destroying shares is a movement of shares like any other, so it asks
    /// the registry first. Otherwise a holder who has been frozen pending an
    /// order to hand their shares over could simply delete them, and a halted
    /// deployment would still have its supply changing underneath it.
    fn burn(env: Env, from: Address, amount: i128) {
        from.require_auth();
        check_non_negative(&env, amount);
        require_allowed(&env, &from);
        burn_supply(&env, &from, amount);
    }

    fn burn_from(env: Env, spender: Address, from: Address, amount: i128) {
        spender.require_auth();
        check_non_negative(&env, amount);
        require_allowed(&env, &from);
        spend_allowance(&env, &from, &spender, amount);
        burn_supply(&env, &from, amount);
    }

    /// Shares are indivisible: decimals = 0.
    fn decimals(env: Env) -> u32 {
        let _ = env;
        0
    }

    fn name(env: Env) -> String {
        env.storage().instance().get(&DataKey::Name).unwrap()
    }

    fn symbol(env: Env) -> String {
        env.storage().instance().get(&DataKey::Symbol).unwrap()
    }
}

#[cfg(test)]
mod test;
