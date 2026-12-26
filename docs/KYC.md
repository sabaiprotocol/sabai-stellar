# Investor eligibility: the on-chain gate and the provider behind it

In this PoC, nothing moves shares unless the `compliance-registry` contract
lists the address. This document covers three subjects: who writes that list,
what the contracts already contain, and what is deliberately simulated.

## What is already in the contract

The registry holds two separate maps and two separate roles.

| Entrypoint | Who may call it | Purpose |
| --- | --- | --- |
| `register_verified(provider, user)` | only the stored `kyc_provider` | the production path: admits an investor after an off-chain decision |
| `register_verified_batch(provider, users)` | only the stored `kyc_provider` | the same, for up to 100 addresses cleared in one review run |
| `freeze(provider, user)` / `unfreeze` | only the stored `kyc_provider` | suspends an investor, does not withdraw the verification, and blocks their income claim; refuses a protocol contract (#104) |
| `revoke(provider, user)` | only the stored `kyc_provider` | withdraws eligibility after an expiry, a closed account, or a decision that is no longer valid; the investor can still claim income already earned |
| `register(user)` | the investor themselves | demo shortcut, so a person can follow the flow without a KYC vendor. Compiled in only with the `demo` cargo feature |
| `set_participant(addr, allowed)` | only `admin` (2 of 3) | admits a protocol contract that must hold shares |
| `set_kyc_provider(provider)` | only `admin` (2 of 3) | rotates providers without a new deployment |
| `pause(caller)` | `admin` or `operator` | halts every movement of shares that asks the registry, across the whole deployment. This is every movement except `revoke_shares` |
| `resume()` | only `admin` (2 of 3) | lifts the halt. This list of callers is deliberately narrower than the list for `pause` |

The provider check runs before `require_auth`. Thus a stranger gets
`NotKycProvider` and not an unclear authorization failure:

```rust
fn require_provider(env: &Env, provider: &Address) {
    let expected: Address = get(env, &DataKey::KycProvider);
    if provider != &expected {
        panic_with_error!(env, Error::NotKycProvider);
    }
    provider.require_auth();
}
```

This has four important consequences:

- **The provider has exactly one power.** It admits, suspends and revokes
  investors. It cannot move funds, issue shares, change the price, halt the
  deployment, cancel an order, or admit a contract. Until 0.2.1, the "halt"
  part of that sentence was false. `freeze` accepted any address, so the
  provider could freeze the sale and the exchange and stop the market. `freeze`
  now refuses an address that was admitted as a participant
  (`ProtocolContract`, #104). `npm run compliance-drill` checks this on testnet.
- **A revocation and a freeze have different effects on income.** A frozen
  holder cannot claim from the distributor until the freeze is lifted. A revoked
  holder can claim. The income that they earned while they held the shares is
  theirs, and an expired document is not a reason to keep it. A sanctions hit is
  a `freeze`. The test `provider_cannot_touch_admin_powers` signs as the
  provider. It asserts that every admin entrypoint, `pause` included, still
  refuses.
- **The admin cannot write the investor list.** `register_verified` and `revoke`
  check the caller against the stored `kyc_provider` and nothing else. Note the
  exact scope. Eligibility is `investor OR participant`. `set_participant` is
  admin-only and does not check that the address belongs to a contract. Thus an
  admin *can* make an address eligible: the admin admits it as infrastructure.
  The two are different storage maps. Different keys write them, and they emit
  different events, so the log always shows which one happened. To enforce the
  difference, and not only show it, the entry needs an identity claim. That is
  the compliance-module work in the roadmap.
- **The two registration paths emit different events**, `registered` and
  `registered_by_provider`. An audit cannot treat them as equal. A production
  build does not contain the self-serve path. `register` and its event are
  behind the `demo` cargo feature, which is off by default.

On this testnet deployment, the provider is a separate funded key and not the
deployer key. Thus the separation is visible on-chain and not only described
here. `npm run smoke-buy` admits its second buyer through `register_verified`.

## What the gate actually covers

`share-token` asks the registry on every `mint`, `transfer`, `transfer_from` and
`burn`, for **both sides** of a transfer. A check only in the sale and exchange
contracts would not be sufficient. A plain wallet-to-wallet transfer would then
bypass the whole gate.

A revocation freezes the shares and does not confiscate them. A revoked holder
keeps their shares and can no longer move or receive any shares.

## Suspension is not revocation

The registry has two separate maps. The difference is important to a person who
reads the log later.

| | `freeze` | `revoke` |
| --- | --- | --- |
| What it says | this verified investor is blocked | the verification is no longer valid |
| Typical cause | sanctions screening hit, court order, account under review | expired documents, closed account, the provider withdrew the decision |
| Shares | frozen in place, both directions | frozen in place, both directions |
| Rent | continues to accrue, payout blocked, paid in full on release | continues to accrue, `claim` still works |
| To reverse | `unfreeze`, one call | `register_verified` again, after a new verification |

That row of the table is a legal commitment before it is a code path.
[The operating agreement](legal/04-OPERATING-AGREEMENT.md) §4.4 makes two
promises. For a suspended member, entitlements continue to accrue and are paid
on release. For a revoked member, accrued distributions stay claimable. The two
different maps in the registry make it possible to keep these promises. They
publish different events, so the record shows which of the two happened.

`claim` in `rewards-distributor` asks the registry for `frozen`, not `allowed`.
This choice is deliberate in both directions. A suspended holder must not get
payment, because a sanctions hit means that the money stops. But the
deployment-wide halt must **not** reach the payout. To stop every holder from
claiming rent that they already earned is confiscation, not incident response.
The narrower question separates the two cases.

## The halt

`pause` is the incident switch. It is in the registry and not in each contract,
because all the contracts already consult the registry. One transaction, from
the operator or the admin, makes `allowed` return false for every address. This
stops the following operations across all five contracts at the same time:
minting, transfers, burns, purchases, buybacks, listings, fills and the refund
of a cancelled order. No other contract needs pause logic. There is no extra
fee, because the call was already part of every movement of shares. Rent
deposits and claims do not ask `allowed`, so income continues to move in and out
during a halt.

The exception is `share-token.revoke_shares`, which does not consult the
registry at all. An incident is the time when a forced revocation is most likely
to be necessary. Its target is usually the address that was just frozen or
revoked. A clawback that obeyed the gate would thus be useless in exactly the
case for which it exists.

Shares that are already in exchange escrow also freeze, in both directions. This
applies during a halt, and for a seller who is frozen or revoked. The seller
cannot cancel the order. The refund is a token transfer into the address of the
seller, and the token checks that address. The operator or the admin can remove
the order from the book with `close_order_by`. The exchange then holds the
shares in the name of the seller until the seller calls `withdraw_held`. That
call succeeds only when the seller is eligible again. `swap_order` also
refuses to fill the order, because it checks the seller and the buyer against
the registry. Without that second check, the escrow would be the one gap in the
gate. The shares leave from the address of the exchange, and the payment is a
plain SAC transfer. Thus nothing else in the stack would ever ask about the
seller. The seller can cancel, and a buyer can
fill, when one of these events occurs: the halt is lifted, the suspension is
lifted, or the seller is admitted again.

## What is simulated

The **decision** is simulated, not the mechanism. No licensed provider supports
this demo. The demo collects no personal data anywhere, deliberately. To handle
real PII in a public testnet demo would be a liability, not a feature.

The legal pack takes the same position as a rule and not as a demo convenience.
[07-PLATFORM-TERMS.md](legal/07-PLATFORM-TERMS.md) §2 and
[05-SUBSCRIPTION-AGREEMENT.md](legal/05-SUBSCRIPTION-AGREEMENT.md) §7 both say
that verification data stays with the provider and only the eligibility decision
reaches the ledger.
[08-OPERATING-POLICY.md](legal/08-OPERATING-POLICY.md) §2 permits only the key of
the provider to write admissions, suspensions and revocations. The platform
administrators cannot admit an investor. The test
`provider_cannot_touch_admin_powers` checks this split in the contract.

## Production flow (SEP-12)

[SEP-12](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0012.md)
is the Stellar standard for the exchange of KYC data between a client and an
anchor. The data of the investor goes to the licensed provider. Only the
decision reaches the chain.

```mermaid
sequenceDiagram
    autonumber
    participant I as Investor
    participant W as dApp + Freighter
    participant P as KYC provider<br/>(SEP-12 anchor)
    participant C as compliance-registry

    I->>W: connect wallet
    W->>P: GET /customer?account=G…
    P-->>W: status NEEDS_INFO + required fields
    W->>I: render the provider's field list
    I->>P: PUT /customer (name, DOB, document, …)
    Note over I,P: personal data goes to the provider,<br/>never to us and never on-chain
    P-->>W: status PROCESSING
    P->>P: screening, sanctions, jurisdiction rules
    P-->>W: status ACCEPTED
    P->>C: register_verified(provider, investor)
    C-->>C: investor admitted<br/>emit registered_by_provider
    W->>C: allowed(investor) -> true
    W->>I: investing unlocked
```

[SEP-10](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0010.md)
web auth authenticates those calls. The investor signs a challenge transaction
to prove control of their Stellar account. The provider then issues a JWT that
is limited to that account. There is no password and no account on our side.

## What changes when a real provider is wired in

| | Today | Production |
| --- | --- | --- |
| Registry writer | our provider key | key of the licensed provider |
| Decision | self-serve or scripted | SEP-12 review by the provider |
| `register` entrypoint | present: built with `--features demo` | absent: built without it |
| Personal data | none collected | held by the provider, never by us, never on-chain |
| Rules encoded | eligible or not | plus jurisdiction, accreditation, sanctions, expiry |

The transition on the contract side has two parts: one `set_kyc_provider`
transaction, and an upgrade to a registry that is built without the `demo`
feature (`npm run build:contracts:mainnet`). That registry has no `register` to
call. Everything else stays, including every investor that was already admitted.

## Known gaps

- **No expiry, and the TTL does not replace one.** A registry entry stays until
  its storage TTL ends: 90 days after the last write or extension.
  - Since 0.2.0, the `allowed` check also extends an admission, which is the
    investor entry or the participant entry. Every movement of shares makes that
    check. `read_admission` tops up the TTL after it has decreased by a day.
    Thus an address that continues to transact keeps its admission.
  - A suspension does not get this extension. The freeze entry is extended only
    when it is written.
  - Since 0.2.1, `allowed` extends the instance entry of the registry, which
    holds the halt flag and the provider. Before that, this entry lived about
    30 days after the last write to the registry, independent of the trading.

  The result when an entry expires needs a precise statement. It is not "the
  entry becomes false". The host rejects any transaction that touches an
  archived entry until the entry is restored. Thus an investor who does not
  transact for 90 days does not become ineligible without a sign. Their calls
  start to fail with an archival error and not with a clear `NotAllowed`. The
  direction is safe, because nothing opens by itself, but the failure is not
  clear. The same applies to a suspension that stays in place that long. It also
  applies to the whole registry if nothing asks it anything for 30 days.

  A production registry stores a valid-until ledger and enforces it in the check.
  It also extends the TTL well past that ledger, so the two never interact.
  [08-OPERATING-POLICY.md](legal/08-OPERATING-POLICY.md) §2 assumes this when it
  says that a lapsed verification results in suspension until it is renewed.
  Today, that sentence describes a person who notices, not a contract that
  decides.
- **No jurisdiction or accreditation data on-chain.** The gate is a boolean.
  Four rules of the legal pack need more than a boolean before the contracts can
  hold them:
  - the 9.99% concentration cap;
  - the member-count limit (for this limit and the cap, see
    [OA §4.6](legal/04-OPERATING-AGREEMENT.md));
  - eligibility per jurisdiction
    ([platform terms §3](legal/07-PLATFORM-TERMS.md));
  - verification expiry.

  All four are platform procedure until the compliance module ships.
  [01-COMPLIANCE-ROADMAP.md](legal/01-COMPLIANCE-ROADMAP.md) gives the sequence.
- **One provider at a time.** Several providers at the same time, across
  jurisdictions, would need a set and not one address.
- **The provider key is one key.** The admin is already a 2-of-3 multisig
  account (see [GOVERNANCE.md](GOVERNANCE.md)). The provider is not. In
  production, the key belongs to the licensed provider and should be their
  multisig, for the same reasons.
