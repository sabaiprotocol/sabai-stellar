use soroban_sdk::{contractevent, Address, BytesN, String};

// SEP-41 style: the amount is the event's single data value.

#[contractevent(data_format = "single-value")]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Mint {
    #[topic]
    pub admin: Address,
    #[topic]
    pub to: Address,
    pub amount: i128,
}

#[contractevent(data_format = "single-value")]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Transfer {
    #[topic]
    pub from: Address,
    #[topic]
    pub to: Address,
    pub amount: i128,
}

#[contractevent(data_format = "vec")]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Approve {
    #[topic]
    pub from: Address,
    #[topic]
    pub spender: Address,
    pub amount: i128,
    pub live_until_ledger: u32,
}

#[contractevent(data_format = "single-value")]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Burn {
    #[topic]
    pub from: Address,
    pub amount: i128,
}

/// Shares taken from a holder without their signature and returned to
/// custody. Published alongside the standard `Transfer` so a SEP-41 indexer
/// stays correct while an auditor can still tell a confiscation from a trade.
#[contractevent(data_format = "single-value")]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SharesRevoked {
    #[topic]
    pub from: Address,
    pub amount: i128,
}

/// The issuer published or replaced the legal terms. The hash is in the log so
/// a holder can prove which version of the documents was in force when they
/// bought, without trusting whatever the URI serves today.
#[contractevent(data_format = "single-value")]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TermsSet {
    #[topic]
    pub doc_hash: BytesN<32>,
    pub uri: String,
}

/// The rewards distributor was connected. From this ledger on it is told about
/// every balance change, which is what its accounting rests on.
#[contractevent(data_format = "single-value")]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RewardsHookSet {
    #[topic]
    pub hook: Address,
}
