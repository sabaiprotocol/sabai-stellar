use soroban_sdk::contracterror;

/// Codes are unique across every contract in this deployment (registry 1xx,
/// share-token 2xx, sale 3xx, exchange 4xx, rewards 5xx). A cross-contract
/// call surfaces the INNER contract's code, and a shared numbering is what
/// lets the UI turn that code into the right sentence instead of guessing
/// from whichever contract it happened to call.
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NegativeAmount = 201,
    InsufficientBalance = 202,
    InsufficientAllowance = 203,
    InvalidExpirationLedger = 204,
    /// One side of the transfer is not cleared to hold shares.
    NotAllowed = 205,
    /// A balance or the total supply would exceed i128. Unreachable at any
    /// real supply, checked because release-mode Rust wraps instead of
    /// trapping.
    Overflow = 206,
    /// The mint would push the total supply past the cap fixed at deployment.
    SupplyCapExceeded = 207,
    /// `max_supply` must be a positive number of shares.
    InvalidSupplyCap = 208,
    /// The issuance already happened. There is no second one.
    AlreadyIssued = 209,
    /// `set_terms` was given an empty document hash, jurisdiction or URI.
    IncompleteTerms = 210,
    /// The rewards hook is connected once and cannot be changed afterwards.
    RewardsHookAlreadySet = 211,
}
