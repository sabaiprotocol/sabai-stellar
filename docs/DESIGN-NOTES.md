# Design notes: what is simplified, and the questions a reviewer asks first

This is a proof of concept that was built in a short window. An honest reduction
of scope is part of the deliverable. Everything below is a decision, not an
oversight.

## What is deliberately simplified

**The KYC decision is simulated, the mechanism is not.** The registry has a
`kyc_provider` role. A key that is separate from `admin` holds that role.
`register_verified` / `revoke` are the only production paths that write the
investor list. A licensed provider that makes the decision is missing. The demo
collects no personal data anywhere. To handle real PII in a public testnet demo
would be a liability, not a feature. `register` is a demo shortcut. It lets you
admit yourself, so that you can follow the flow. It is behind the `demo` cargo
feature, so a build without that feature does not contain it. The testnet
artifact is built with the feature. A mainnet artifact is not.
[KYC.md](KYC.md) gives the full design and the known gaps.

**The buyback pool is an addition, not a port.** Our Polygon product has no
buyback at all. There, an investor exits only through the secondary order book.
The pool exists here for two reasons. A reviewer who walks through the demo alone
can complete a round trip without a counterparty. It also shows a Soroban
contract that holds the payment asset in custody and pays out.

The pool also includes a decision that is important to state plainly: it buys
back **5% below** the primary price. At par, anyone could buy and immediately
sell in a loop. That would move the entire pool into the treasury for the price
of transaction fees. Genuine holders would then have nothing to exit against.
The test `round_trip_cannot_drain_the_buyback_pool` checks this behaviour. The
constructor fixes the discount, and there is no setter. Thus nobody can move the
discount against a holder who is about to sell. In production, a promise to buy
back is a capital and regulatory commitment before it is a contract feature.

**Income follows the shares because the token reports every movement of them.**
The distributor is the usual accumulator. It keeps the cumulative income per
share. It also keeps a position for each holder, stamped with the level at the
last settlement. This is sound only if the position is stamped again each time
the balance changes. If the distributor learns about a balance late, somebody
else may already have received payment for that balance.

So the share token tells the distributor. Every path that writes a balance
(`transfer`, `transfer_from`, `mint`, `burn`, `revoke_shares`) calls the `sync`
of the distributor with the balance before and after. The distributor accepts
`sync` only from the token. Thus a position is always equal to the balance that
it describes. Three things follow, with no call from the holder:

- shares earn for their holder from the ledger in which they arrive;
- they stop earning in the ledger in which they leave;
- the distributor banks the income earned in between for the holder who earned
  it. Thus a holder loses nothing if they sell, list or transfer before they
  claim.

Rounds that were distributed before you owned the shares are still not yours.

The token *passes* the balances to `sync`, and the distributor does not read them
back. A call from the distributor to `share_token.balance()` inside `sync` would
enter the token again while the token is still on the stack. The host forbids
that. When the token passes the numbers, no call in that direction is necessary.

**This replaced a version that was wrong, and how it was wrong is worth
stating.** Until v0.2, the token had no hook. The distributor learned of a
balance only when somebody called a permissionless `settle`. It counted
`min(balance_now, balance_at_settle)` shares as earning. That stopped the obvious
attack: claim, move the shares to a new wallet, claim again. These notes said
that the same shares could not be paid twice. They could be paid twice.

The attack was as follows. Move the shares to a second wallet over a round and
collect there. Bring them back and collect again. The position of the first
wallet still recorded the shares. Thus `min` of two equal numbers let it earn a
round during which it had not held the shares. The pool paid twice, and the last
honest holder did not get the full amount. A review found this error. Nobody
exploited it. The regression test is
`a_round_trip_through_a_second_wallet_cannot_pay_twice`. Also,
`test_invariants.rs` now checks the accounting against generated histories and
not only against the histories that somebody thought of.

Three things make the fix hold, and not only pass its tests:

- **The hook is connected once, before the issuance, and it is checked.**
  `set_rewards_hook` is admin-only and refuses a second call. If a hook could be
  detached and attached again, shares could move unobserved for a period. That
  period is the same bug. Since 0.2.1, `set_rewards_hook` also refuses to
  connect after shares exist. Thus a distributor never starts with holders that
  it has not seen. It also refuses any address that does not answer
  `share_token` with this token. Thus a mistyped address cannot be connected
  permanently. A distributor that needs replacement is upgraded in place, behind
  the same 2-of-3.
- **The distributor takes no round until the hook is connected.** `deposit`
  fails with `HookNotWired` unless the token names this distributor as its hook.
  Thus every round accepted since 0.2.0 was divided among positions that the
  token kept in step.
- **The divisor is the divisor of the token.** The constructor of the distributor
  asks the token for its supply cap. It refuses a `total_shares` that is
  different, because a smaller value would promise more than was deposited.

The price is the one that an earlier version of these notes declined to pay. A
transfer now depends on an answer from the distributor, so a broken distributor
would stop all share movement. We decided the other way for two reasons. First,
an earlier proposal here was a hook that swallows the failure of the
distributor. That is not a safer form of this design. Each time the call fails,
it is the unsound design again. Second, the dependency is between two contracts
under the same admin, and both can be upgraded in place. The same quorum that
could break a distributor can fix it.

One thing remains by design. Shares that a contract holds earn for the address
of that contract. The sale and the exchange have no way to claim. Thus the income
on unsold inventory and on shares in an open order stays in the pool of the
distributor. Tests check both behaviours
(`unsold_inventory_accrues_a_slice_nobody_can_claim`,
`listing_keeps_earned_income_and_pauses_the_accrual_on_escrowed_shares`). A
seller earns on the shares again as soon as an order is cancelled.

A deployment that was upgraded in place keeps the positions written before the
connection. The testnet deployment is such a deployment: it ran 0.1.0 and took
rounds in that state. The distributor counts those positions with
`min(held, recorded)`. An earlier version of these notes said that this can only
under-count. That was wrong. `min` limits a position to the shares held when the
position is next stamped. It does not show whether the holder had them the whole
time. Thus, for rounds deposited under 0.1.0, a position that left and came back
can still be over-counted. We know of no address on testnet where that happened.
The comparison of `pool` with `outstanding` would show it. A deployment made from
the current code has no such positions, because the hook exists before the first
share. `settle` remains, to bring an old address up to date.

**The admin sets the price, with no oracle.** The primary sale has `set_price`.
The secondary market has a band of 50%-200%. No on-chain price feed exists for
real-estate valuation. Production uses a periodic appraisal by a third party,
which is an off-chain input under a governance process in both cases. `buy` and
`sell` take a slippage limit. Thus a price change cannot apply to a transaction
that is already signed.

**Every key in one `.env`.** The admin is a real 2-of-3 multisig account, and
the network enforces it. But all three of its signers are in one file on one
machine, next to the operator, treasury and provider keys. The contracts cannot
see the difference. The operational practice would make the multisig real, and
that needs two people and two machines. See [GOVERNANCE.md](GOVERNANCE.md).

**The issuer has the powers that a security token needs, and no more.** Three of
these powers look alarming until their limits are stated:

- `pause` on the registry halts every movement of shares that asks the registry:
  minting, transfers, burns, purchases, buybacks, listings, fills and the refund
  of a cancelled order. It applies across all five contracts at the same time.
  It does not stop `deposit` or `claim`. To freeze rent that a holder already
  earned would be confiscation, not incident response. It also does not stop
  `revoke_shares`, which skips the registry on purpose.
- `freeze` on the registry suspends one investor and does not withdraw their
  verification. Their shares do not move in either direction. Their rent
  continues to accrue and is paid in full when the suspension is lifted. This
  power *does* block their claim, and that is its purpose. A sanctions hit means
  that the payout stops, not that the entitlement disappears.
- `revoke_shares` on the token moves shares out of an address without the
  signature of that address. Real registers of ownership need this: a court
  order, a probate transfer, lost keys. The construction limits this power, not
  a policy. The destination is the treasury address, fixed at deployment with no
  setter. Thus the key that can confiscate cannot choose where the shares go.
  Every confiscation publishes `shares_revoked` with the standard `transfer`, so
  nobody can read it as an ordinary trade.

`npm run compliance-drill` exercises all three against the live deployment. It
fails if any of them lets its transaction through, or does not release.

**Upgrades have no timelock.** `upgrade` exists on all five contracts behind the
2-of-3 admin. `npm run upgrade` replaces the code in place. The 0.2.0 and 0.2.1
releases each replaced all five in that way, and the state stayed intact.
`npm run governance-drill` checks two things on testnet. Only a quorum reaches
the entrypoint, and the state survives a call to it. The contracts have no delay
between the announcement of a new wasm hash and its application. Such a delay
would let holders exit before a change that they do not like. The reason for its
absence is important to state. A timelock has a meaning only if the delay itself
cannot be changed at will. Thus a correct design also puts a timelock on the
setter of the delay. That is a governance design and needs more than an
afternoon of work. Also, a demo that needs 48 hours to complete is not a demo.

The paperwork also admits this gap, not only this document.
[Operating agreement](legal/04-OPERATING-AGREEMENT.md) §7.4 requires an audit, a
published hash and a corporate approval before the quorum signs. The same clause
says that a waiting period long enough for a member to exit first is roadmap and
not deployment.

**The order book returns whole.** `orders()` returns every open order in one
call. That is a convenience of the PoC. In production, an indexer discovers the
book, and orders are settled by order id against the contract.

**Fictional asset, testnet only.** No company is incorporated, and there is no
title deed. Nothing here gives ownership of anything. The contract says so in a
field and not only in a disclaimer: `share_token.terms().is_real_asset` is false.
[LEGAL-STRUCTURE.md](LEGAL-STRUCTURE.md) sets out what must exist for it to be
true: the entity, the jurisdictions, the exemptions, the transfer agent and the
money path.

The legal **wrapper**, however, is no longer the missing half.
[docs/legal/](legal/) is the document set that was drafted around these
contracts. The register anchors the four constitutional documents of the
per-asset company. The hash in `terms()` is the sha256 of those files. You can
reproduce it with `cat docs/legal/0[3-6]-*.md | sha256sum`. The set is a
specimen: the company is not incorporated, and each document says so in its
header. But the specimen shows the contract addresses on its face and names an
entrypoint for every operative clause. That is different from a placeholder.

## Reviewer FAQ

**"A token is a number in a contract. What would a holder actually own?"**
A membership interest in a Wyoming DAO LLC that is formed for one property and
nothing else: one asset, one company, one token. The whole document set that says
so is [docs/legal/](legal/). Our counsel drafted it around these contracts. It
was not adapted to them afterwards. Check its table of operative clauses: each clause
names the entrypoint that executes it.

- The member register is the `share-token` balances.
- The transfer restriction is the registry, which is checked on both sides.
- The forced transfer for a court order or a probate is `revoke_shares`. Its
  destination is fixed at deployment, so the manager cannot choose it.
- The fixed denominator is the one-shot `mint`.

Three rules of the legal pack are *not* code yet, and the same table says which:

- the 9.99% concentration cap and the member-count limit;
- escrowed subscriptions before Final Closing;
- proposal voting. The operating agreement deliberately conducts it off-chain
  against a register snapshot.

On this deployment, the company is a specimen and `is_real_asset` is `false`,
on-chain.

**"How would you upgrade a contract that holds investor assets?"**
`upgrade(new_wasm_hash)` on all five, behind the 2-of-3 admin account, with
`update_current_contract_wasm` of Soroban. Storage survives the upgrade. A change
to the shape of stored data needs a migration call afterwards. `npm run upgrade`
does a real upgrade. The 0.2.0 and 0.2.1 releases each replaced all five
contracts on the live deployment, and every balance, order and role stayed intact
([the transactions](WHY-STELLAR.md)). `npm run governance-drill` checks the
authorization on every run and does not change the code. It points the registry
at the hash that the registry already runs. One signature is refused, and two are
accepted. Then the roles, provider and participant list of the registry all read
back unchanged. The timelock is still missing. The reason is above under
"Upgrades have no timelock".

**"Who decides the price, and what stops the admin from manipulating it?"**
The admin sets the primary price. The secondary market limits listings to a band
that the admin sets. Nothing on-chain stops a malicious admin from moving the
price. This is true of every RWA platform, because the value of the asset is an
off-chain fact. The contracts do give a limit and a trail. `buy` takes a
`max_cost`, and `sell` takes a `min_payout`, so a new price cannot apply to a
transaction that is already signed. Every change emits `price_changed`. On
mainnet, the rest of the mitigation is procedural: appraisal by a third party,
multisig on the setter, and the constitutional documents of the SPV.

**"What exactly can the admin key do?"**
There is no single admin key. The admin is a 2-of-3 multisig account. The
day-to-day switches belong to a separate hot operator key that cannot reach any
of the other powers.

With two of three admin signatures, the admin can do these things:

- issue the shares once;
- set the price;
- withdraw from the buyback pool;
- withdraw unsold shares;
- confiscate shares to the treasury;
- lift a halt;
- admit a protocol contract;
- rotate the KYC provider;
- record the legal terms;
- replace the code;
- hand the admin role on.

With one operator signature, the operator can do these things: halt the
deployment, close the primary sale or the secondary market, force-close a stale
order, and deposit income. None of these can take anything:

- the escrow of a force-closed order goes back to its seller. If the seller
  cannot receive it, it waits for the seller in the exchange;
- a deposit moves money inward;
- a closed market still lets holders sell back and cancel.

To open a market again is not on the operator list. Like the lift of a halt, it
needs the admin quorum. The deployment-wide halt also stops the sale back and
the cancel, because both move shares. The admin quorum must lift that halt.

The admin key **cannot** do these things:

- cancel the claim of a holder;
- take escrowed shares out of an order;
- issue more shares than the asset has, or issue twice;
- choose where a confiscation goes;
- redirect the proceeds.

Sale proceeds go directly to the treasury address that was fixed at
construction, and commissions go to `fee_to`. Both are constructor arguments with
no setter. The same is true of the supply cap of the token and the confiscation
destination. `require_auth` inside the contract gates every privileged call. Thus the
`/admin` screen is a convenience, not a permission: if you open it without the
admin key, you achieve nothing.

The deployment runs **four separate roles** (admin, operator, treasury, KYC
provider), and the contracts enforce the split. Unit tests sign as the provider
and as the operator. They assert that every entrypoint outside the role still
refuses. `npm run governance-drill` does the same on-chain.

One caveat needs a precise statement, because an earlier version of this document
overstated it. The admin cannot write the **investor** list: `register_verified`
and `revoke` check the caller against the stored `kyc_provider` and nothing else.
But eligibility is `investor OR participant`. `set_participant` is admin-only and
does not check that the address belongs to a contract. An admin can therefore
make an arbitrary address eligible: the admin admits it as protocol
infrastructure. The split does give one benefit. The two are different storage
maps. Different keys write them, and they emit different events. Thus an auditor
who reads the log can always distinguish an investor admitted after a KYC
decision from an address that the
admin admitted as infrastructure. To enforce the
difference, and not only show it, the entry needs a real identity claim. That is
the compliance-module work in the roadmap.

**"The rewards math looks too simple."**
It is the textbook accumulator, and the part that makes it sound is not in the
distributor at all. The pattern assumes that the token reports every movement of
shares, so that a position follows them. The token here does that. It uses a
hook that passes the balances, so the distributor does not read them back. Two
earlier versions tried to work without the hook. The first used a per-address
`debt`, and the second used a settled position with a `min` guard. Each could be
made to pay the same shares twice. The section on income above gives the history
and the tests that now check the behaviour.

**"What stops the issuer minting more shares and diluting the rent?"**
Two checks that limit different things. `mint` runs **exactly once**: a second
call fails for any amount. Also, `mint` cannot exceed the supply cap. The
constructor fixes the cap with no setter, and `rewards-distributor` divides
income by the same number. The cap limits how much, and the one-shot flag limits
how many times. Each one alone leaves the other limit open. Together they make
`total_shares` an invariant and not an operating agreement. After the issuance,
the supply can only decrease, through `burn`.

To issue *less* than the cap is allowed and safe. The distributor still divides
by the cap. Thus the unissued fraction of every round stays in the pool, and
nobody is promised too much.

You can check the result without trust in any of this. On the distributor,
`pool()` is the XLM that it holds. `outstanding()` is an upper limit on what all
holders could still claim. `pool >= outstanding` at all times, and the smoke test
asserts it after a full lifecycle. Our Polygon contracts expose the same pair.
The difference is that there the admin can withdraw the backing, and the
discipline is off-chain. This contract has **no withdrawal entrypoint at all**.
Deposited rent leaves only through the `claim` of a holder.

**"Is there really no backend?"**
The app uses no server, no database, no indexer and no API key. The frontend reads
contract state from a public Soroban RPC endpoint. It reads the XLM balance of
the wallet from Horizon. It funds a test account through friendbot. All three are
public services, and there is nothing else. That is a real constraint and not
only a boast. The activity feed shows about the last 24 hours, because the app
scans the events of RPC that far back in a browser. Public RPC keeps about a
week. The app says so on screen and does not hide it.

The repository has a service that remembers the events: an indexer and a
read-only API in [services/platform](../services/platform/). It holds no key and
sends no transaction. If it stops, the app and the contracts continue to work. The
app does not read from it yet.

Production is not backend-free, and we do not claim that it should be. It adds a
KYC provider, the indexer, a document store and fiat ramps. None of them gets
authority over the contracts. [ARCHITECTURE.md](ARCHITECTURE.md) sets out which
half is which.

**"There is no pause in four of these contracts. What happens in an incident?"**
There is one pause, and it is in the fifth contract. Every movement of shares
anywhere in the platform asks `compliance-registry` whether an address may hold
shares. The token asks on both sides of every movement. The sale and the exchange
ask first, to give a better error message. So `pause` on the registry stops
minting, transfers, burns, purchases, buybacks, listings, fills and the refund of
a cancelled order in one transaction. The other four contracts have no pause
code, and there is no extra fee, because that call already happens. Operations
that do not ask are not stopped. Rent deposits and claims move XLM, not shares,
and `revoke_shares` skips the registry on purpose. The drill proves the halt: it
watches a purchase and a listing both fail. The freeze list uses the same
mechanism for the same reason.

**"Why five contracts instead of one?"**
So that each contract owns exactly one thing, and you can reason about it alone:

- the registry knows who is eligible;
- the token knows balances;
- the sale knows price and inventory;
- the exchange knows orders;
- the distributor knows income.

It also means that you can pause or replace the exchange and not touch the token.
The token records who owns what, so it must never be redeployed casually.

The split is not uniform, and the asymmetry is the interesting part. **Four are
per-asset; the registry is per-platform.** To issue a second property, you deploy
four more contracts that point at the same registry. Every investor who is
already verified stays verified. On our Polygon deployment, the whitelist is
per-asset. Thus the same person is admitted separately for every property that
they buy into: 269 whitelist writes across five assets in the measured window.

A deployment of those four contracts is cheap on Soroban. The wasm is uploaded
once and identified by hash. Each deployment is a new instance that references
the same code. Soroban does not copy the contract code for each instance, as EVM
does with bytecode.

**"What happens if you revoke someone who has an open order?"**
Their escrowed shares freeze in both directions. The refund is a transfer into
their address, and the token checks the side that receives. Thus the seller
cannot cancel the order. The admin or the operator can remove it from the book
with `close_order_by`. The exchange then holds the shares in the name of the
seller until the seller is eligible again and calls `withdraw_held`.
`swap_order` checks the seller and the
buyer against the registry, so nobody can fill the order either. That second
check was missing until a second audit pass. The shares leave from the address of
the exchange, and the payment is a plain SAC transfer. Thus, without that check,
nothing in the stack ever asked about the seller. A sanctioned holder could still
liquidate the position and get payment for it.

It is a freeze, not a loss. When the seller is admitted again, the seller
can cancel the order or collect the held shares.
The test
`revoking_a_seller_freezes_the_escrow_until_they_are_admitted_again` checks the
freeze. An operator should know this before they revoke someone who has
an active listing.

A suspension with `freeze` has exactly the same effect on the escrow, through the
same `allowed` check. It needed no code in the exchange at all. The difference is
in the record. A suspension keeps the KYC decision valid, so one call lifts it.
The investor does not go through verification again.

## Roadmap to mainnet

| Area | Work |
| --- | --- |
| **Compliance** | Point `kyc_provider` at a licensed SEP-12 anchor. Build the registry without the `demo` feature, which removes the self-serve `register`. Add re-verification with expiry, sanctions screening and eligibility rules per jurisdiction ([design](KYC.md)) |
| **Legal structure** | Done, on paper: the reference document set is [docs/legal/](legal/). It describes a Wyoming DAO LLC per asset under an operator company under the framework license, offered under Reg S, with the constitutional bundle anchored on the register. Still to do: instantiate it for a real structure with counsel in the jurisdictions of the asset and the operator, form the company, move the title in |
| **Compliance module** | The clauses that the legal pack states and the contracts do not execute yet: the 9.99% concentration cap and the member-count limit (OA §4.6), verification expiry, eligibility per jurisdiction, and subscriptions escrowed until Final Closing (OA §6). Each is a registry claim richer than "allowed: yes" ([sequencing](legal/01-COMPLIANCE-ROADMAP.md)) |
| **Key management** | Done: 2-of-3 admin account and a separate operator role. Still to do: the signers on different machines and hardware, and a multisig for the KYC provider and the treasury too |
| **Upgradeability** | Done: `upgrade` behind the multisig. Still to do: a published pending-hash window, with the delay itself under governance |
| **Security** | The Soroban contracts are unaudited. A third-party audit is required before any real value moves through them. Our own review already found and fixed one accounting bug that would have cost holders money. See [CHANGELOG](../CHANGELOG.md) |
| **Rewards** | Done: the token reports every balance change to the distributor, so the accounting no longer depends on a call to `settle`. Still to do: income on shares held in escrow or in unsold inventory stays in the pool. A production deployment either sends it back to the issuer or lists without escrow |
| **Rewards, separately** | Time-weighting. A round is credited to the holder of the shares at the time of the deposit. Thus a person who bought a minute earlier gets the same payment as a person who held the shares all quarter. To weight by holding time needs checkpointed balances |
| **Order book** | Done: the book is bounded, 64 open orders and 10 per seller. Still to do: order expiry, and paging through an indexer for a market that outgrows one call |
| **Ramps** | SEP-24 and SEP-6 anchors, so that investors arrive with fiat, not with XLM |
| **Data** | Done: an indexer that keeps the events longer than the RPC retention window, and a read-only API. Still to do: deploy the service, and read the activity feed of the app from it |
