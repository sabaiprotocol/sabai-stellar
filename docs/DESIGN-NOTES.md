# Design notes: what is simplified, and the questions a reviewer asks first

This is a proof of concept built in a short window, and cutting scope honestly
is part of the deliverable. Everything below is a decision, not an oversight.

## What is deliberately simplified

**The KYC decision is simulated, the mechanism is not.** The registry has a
`kyc_provider` role held by a key separate from `admin`, and
`register_verified` / `revoke` are the only production paths that write the
investor list. What is missing is a licensed provider making the decision. No
personal data is collected anywhere: handling real PII in a public testnet demo
would be a liability, not a feature. `register` is a demo shortcut that lets you
admit yourself so the flow is walkable. It sits behind the `demo` cargo feature,
so a build without that feature does not contain it - the testnet artifact is
built with it, a mainnet one is not. Full design and known gaps in
[KYC.md](KYC.md).

**The buyback pool is an addition, not a port.** Our Polygon product has no
buyback at all; an investor exits only through the secondary order book. It
exists here so a reviewer walking the demo alone can complete a round trip
without needing a counterparty, and because it shows a Soroban contract
custodying the payment asset and paying out.

It also carries a decision worth stating plainly: the pool buys back **5% below**
the primary price. At par, anyone could buy and immediately sell in a loop and
move the entire pool into the treasury for the price of transaction fees,
leaving genuine holders with nothing to exit against.
`round_trip_cannot_drain_the_buyback_pool` is the test that pins this down. The
discount is fixed in the constructor with no setter, so it cannot be moved
against a holder who is about to sell. In production, standing ready to buy back
is a capital and regulatory commitment before it is a contract feature.

**Income follows the shares because the token reports every movement of them.**
The distributor is the usual accumulator: cumulative income per share, and a
position per holder stamped with the level it was last settled at. That is only
sound if a position is re-stamped whenever its balance changes. A balance the
distributor learns about late is a balance somebody else may already have been
paid for.

So the share token tells it. Every path that writes a balance - `transfer`,
`transfer_from`, `mint`, `burn`, `revoke_shares` - calls the distributor's
`sync` with the balance before and after, and the distributor accepts `sync`
from the token alone. A position is therefore always equal to the balance it
describes, and three things follow with no call from the holder:

- shares earn for whoever holds them from the ledger they arrive;
- they stop earning the ledger they leave;
- what was earned in between is banked for the holder who earned it, so
  selling, listing or transferring before claiming costs nothing.

Rounds distributed before you owned the shares are still not yours.

The balances are *passed* to `sync` rather than read back. The distributor
reading `share_token.balance()` from inside that call would re-enter the token
while it is still on the stack, which the host forbids; handing the numbers
over needs no call in that direction at all.

**This replaced a version that was wrong, and how it was wrong is worth
stating.** Until v0.2 the token had no hook. The distributor learned of a
balance only when somebody called a permissionless `settle`, and counted
`min(balance_now, balance_at_settle)` shares as earning. That closed the
obvious attack - claim, move the shares to a fresh wallet, claim again - and
these notes said the same shares could not be paid twice. They could. Park the
shares with a second wallet over a round and collect there, bring them back,
and collect again: the first wallet's position still recorded the shares, so
`min` of two equal numbers let it earn a round it had not held them through.
The pool paid twice and the last honest holder was left short. It was found in
review, not exploited. `a_round_trip_through_a_second_wallet_cannot_pay_twice`
is the regression test, and `test_invariants.rs` now checks the accounting
against generated histories rather than only the ones somebody thought of.

Two things make the fix hold rather than merely pass its tests:

- **The hook is connected once, before the issuance, and it is checked.**
  `set_rewards_hook` is admin-only and refuses a second call. A hook that could
  be detached and re-attached would leave a stretch in which shares move
  unobserved, and that stretch is the same bug. Since 0.2.1 it also refuses to
  connect once shares exist, so a distributor never starts with holders it has
  not seen, and it refuses any address that does not answer `share_token` with
  this token, so a mistyped address cannot be wired in for good. A distributor
  that needs replacing is upgraded in place, behind the same 2-of-3.
- **No round is taken until it is connected.** `deposit` fails with
  `HookNotWired` unless the token names this distributor as its hook, so every
  round accepted since 0.2.0 was divided among positions the token was keeping
  in step.
- **The divisor is the token's.** The distributor's constructor asks the token
  for its supply cap and refuses a `total_shares` that differs, since a smaller
  one would promise more than was deposited.

The price is the one an earlier version of these notes declined to pay: a
transfer now depends on the distributor answering, so a broken distributor
would stop shares moving. We decided the other way for two reasons. The
alternative proposed here before - a hook that swallows the distributor's
failure - is not a safer form of this design; whenever the call fails it is the
unsound one again. And the dependency is between two contracts under the same
admin, both upgradeable in place: a distributor that misbehaves is fixed by the
same quorum that could have broken it.

What remains by design: shares held by a contract accrue to that contract's
address, and neither the sale nor the exchange has a way to claim. Income on
unsold inventory and on shares sitting in an open order therefore stays in the
distributor's pool. Both are pinned by tests
(`unsold_inventory_accrues_a_slice_nobody_can_claim`,
`listing_keeps_earned_income_and_pauses_the_accrual_on_escrowed_shares`), and a
seller earns on the shares again the moment an order is cancelled.

A deployment upgraded in place keeps positions written before the connection,
and the testnet deployment is one: it ran 0.1.0 and took rounds in that state.
Those positions are counted with `min(held, recorded)`. An earlier version of
these notes said that can only under-count. That was wrong. `min` caps a
position at the shares held when it is next stamped; it says nothing about
whether they were held throughout, so for rounds deposited under 0.1.0 a
position that left and came back can still be over-counted. We know of no
address on testnet where that happened, and `pool` against `outstanding` is
the figure that would show it. A deployment made from the current code has no
such positions: the hook is there before the first share. `settle` remains to
bring an old address up to date.

**Price is set by the admin, with no oracle.** `set_price` on the primary sale
and a 50%-200% band on the secondary market. Real-estate valuation has no
on-chain price feed to read; production uses periodic third-party appraisal,
which is an off-chain input under a governance process either way. `buy` and
`sell` take a slippage bound so a price change cannot land on a transaction that
is already signed.

**Every key in one `.env`.** The admin is a real 2-of-3 multisig account and
the network enforces it, but all three of its signers sit in one file on one
machine, next to the operator, treasury and provider keys. The contracts cannot
tell the difference; the operational practice is what would make it real, and
that means two people and two machines. See [GOVERNANCE.md](GOVERNANCE.md).

**The issuer's powers are the ones a security token needs, and no more.**
Three of them are worth naming because they look alarming until their bounds
are stated:

- `pause` on the registry halts every movement of shares that asks it -
  minting, transfers, burns, purchases, buybacks, listings, fills and the
  refund of a cancelled order - across all five contracts at once. It does not
  stop `deposit` or `claim`: freezing rent a holder has already earned would be
  confiscation rather than incident response. Nor does it stop `revoke_shares`,
  which skips the registry on purpose.
- `freeze` on the registry suspends one investor without withdrawing their
  verification. Their shares stop moving in either direction and their rent
  keeps accruing; it is paid in full when the suspension is lifted. This one
  *does* block their claim, which is the point - a sanctions hit means the
  payout stops, not that the entitlement disappears.
- `revoke_shares` on the token moves shares out of an address without its
  signature. Real registers of ownership need this: a court order, a probate
  transfer, keys that are gone. It is bounded by construction rather than by
  policy - the destination is the treasury address fixed at deployment with no
  setter, so the key that can confiscate cannot choose where the shares land,
  and every confiscation publishes `shares_revoked` alongside the standard
  `transfer` so it can never be read as an ordinary trade.

`npm run compliance-drill` exercises all three against the live deployment and
fails if any of them lets its transaction through, or fails to release.

**Upgrades have no timelock.** `upgrade` exists on all five contracts behind
the 2-of-3 admin. `npm run upgrade` is what replaces the code in place - the
0.2.0 and 0.2.1 releases each replaced all five that way, with the state intact - and
`npm run governance-drill` checks on testnet that only a quorum reaches the
entrypoint and that the state survives a call to it. What it does not have is a delay
between announcing a new wasm hash and applying it, which is what would let
holders exit ahead of a change they dislike. The reason is worth stating rather
than hiding: a timelock only means something if the delay itself cannot be
changed at will, so doing it properly means the delay setter is timelocked too.
That is a governance design rather than an afternoon's work, and a demo that
takes 48 hours to complete is not a demo. The gap is admitted in the paperwork
too rather than only here: [operating agreement](legal/04-OPERATING-AGREEMENT.md)
§7.4 requires an audit, a published hash and a corporate approval before the
quorum signs, and says in the same clause that a waiting period long enough for
a member to exit first is roadmap and not deployment.

**The order book returns whole.** `orders()` hands back every open order in one
call. That is a PoC affordance; a production book is discovered through an
indexer and settled by order id against the contract.

**Fictional asset, testnet only.** No company incorporated, no title deed.
Nothing here conveys ownership of anything, and the contract says so in a field
rather than only in a disclaimer: `share_token.terms().is_real_asset` is false.
What would have to exist for it to be true - the entity, the jurisdictions, the
exemptions, the transfer agent, the money path - is set out in
[LEGAL-STRUCTURE.md](LEGAL-STRUCTURE.md).

The **wrapper**, though, is no longer the missing half. [docs/legal/](legal/) is
the document set drafted around these contracts, and the four constitutional
documents of the per-asset company are what the register anchors: the hash in
`terms()` is the sha256 of those files, reproducible with `cat docs/legal/0[3-6]-*.md | sha256sum`.
It is a specimen — the company is not incorporated and each document says so in
its header — but it is a specimen with the contract addresses on its face and an
entrypoint named against every operative clause, which is a different thing from
a placeholder.

## Reviewer FAQ

**"A token is a number in a contract. What would a holder actually own?"**
A membership interest in a Wyoming DAO LLC formed for one property and nothing
else — one asset, one company, one token. The whole document set that says so is
[docs/legal/](legal/), drafted by our counsel around these contracts rather than
adapted afterwards, and the thing worth checking is its table of operative
clauses: each one names the entrypoint that executes it. The member register is
`share-token` balances. The transfer restriction is the registry, checked on both
sides. The forced transfer for a court order or a probate is `revoke_shares`,
with its destination fixed at deployment so the manager cannot choose it. The
fixed denominator is the one-shot `mint`.

Three of the pack's rules are *not* code yet, and the same table says which:
the 9.99% concentration cap and the member-count limit, escrowed subscriptions
before Final Closing, and proposal voting — which the operating agreement
deliberately conducts off-chain against a register snapshot. On this deployment
the company is a specimen and `is_real_asset` is `false`, on-chain.

**"How would you upgrade a contract that holds investor assets?"**
`upgrade(new_wasm_hash)` on all five, behind the 2-of-3 admin account, using
Soroban's `update_current_contract_wasm`. Storage survives it; a change to the
shape of stored data needs a migration call afterwards. `npm run upgrade` does
it for real: the 0.2.0 and 0.2.1 releases each replaced all five contracts on
the live deployment, every balance, order and role intact ([the
transactions](WHY-STELLAR.md)). `npm run governance-drill` checks the
authorization on every run without changing the code - it re-points the
registry at the hash it already runs, one signature refused, two accepted, and
the registry's roles, provider and participant list all read back unchanged.
What is still missing is the timelock, and why is above under "Upgrades have no
timelock".

**"Who decides the price, and what stops the admin from manipulating it?"**
The admin sets the primary price; the secondary market clamps listings to an
admin-set band. Nothing on-chain stops a malicious admin from moving the price,
which is true of every RWA platform, because the asset's value is an off-chain
fact. What the contracts do provide is a bound and a trail: `buy` takes a
`max_cost` and `sell` a `min_payout`, so a repricing cannot land on a
transaction already signed, and every change emits `price_changed`. On mainnet
the rest of the mitigation is procedural: third-party appraisal, multisig on the
setter, and the SPV's constitutional documents.

**"What exactly can the admin key do?"**
There is no single admin key. The admin is a 2-of-3 multisig account, and the
day-to-day switches belong to a separate hot operator key that cannot reach any
of the rest.

Two of three admin signatures: issue the shares once, set the price, withdraw
from the buyback pool, withdraw unsold shares, confiscate shares to the
treasury, lift a halt, admit a protocol contract, rotate the KYC provider,
record the legal terms, replace the code, hand the admin role on.

One operator signature: halt the deployment, close the primary sale or the
secondary market, force-close a stale order, deposit income. None of those
can take anything - the escrow of a force-closed order goes back to its seller,
or waits for them in the exchange if they cannot receive it; a deposit moves
money inward; and a closed market still lets holders sell back and cancel.
Opening a market again is not on the list: like lifting a halt, it takes the
admin quorum. (The deployment-wide halt stops those two as well, since both move
shares; it takes the admin quorum to lift it.)

It **cannot** cancel a holder's claim, take escrowed shares out of an order,
issue more shares than the asset has or issue twice, choose where a confiscation
goes, or redirect the proceeds. Sale proceeds go straight to the treasury
address fixed at construction and commissions to `fee_to`; both are constructor
arguments with no setter, as are the token's supply cap and the confiscation
destination. Every privileged call is gated by `require_auth` inside the
contract, so the `/admin` screen is a convenience, not a permission: opening it
without the admin key achieves nothing.

The deployment runs **four separate roles** - admin, operator, treasury, KYC
provider - and the contracts enforce the split. Unit tests sign as the provider
and as the operator and assert every entrypoint outside their role still
refuses; `npm run governance-drill` does the same on-chain.

One caveat worth stating precisely, because an earlier version of this document
overstated it. The admin cannot write the **investor** list: `register_verified`
and `revoke` check the caller against the stored `kyc_provider` and nothing
else. But eligibility is `investor OR participant`, and `set_participant` is
admin-only with no check that the address belongs to a contract. An admin can
therefore make an arbitrary address eligible by admitting it as protocol
infrastructure. What the split does buy is that the two are different storage
maps written by different keys and emitting different events, so an auditor
reading the log can always tell an investor admitted after a KYC decision from
an address the operator waved through. Making the distinction enforceable
rather than merely visible needs a real identity claim on the entry, which is
the compliance-module work in the roadmap.

**"The rewards math looks too simple."**
It is the textbook accumulator, and the part that makes it sound is not in the
distributor at all. The pattern assumes the token reports every movement of
shares so that a position follows them. The token here does, through a hook
that passes the balances rather than letting the distributor read them back.
Two earlier versions tried to do without the hook - a per-address `debt`, then
a settled position with a `min` guard - and each could be made to pay the same
shares twice. The history, and the tests that now pin it down, are in the
section on income above.

**"What stops the issuer minting more shares and diluting the rent?"**
Two checks that bound different things. `mint` runs **exactly once** - a second
call fails whatever the amount - and it cannot exceed the supply cap fixed in
the constructor with no setter, which is the same number `rewards-distributor`
divides income by. The cap bounds how much, the one-shot flag bounds how many
times; either alone leaves the other reachable. Together they make
`total_shares` an invariant rather than an operating agreement, and after the
issuance supply can only fall, through `burn`.

Issuing *less* than the cap is allowed and safe: the distributor still divides
by the cap, so the unissued fraction of every round simply stays in the pool
rather than being over-promised.

You can check the consequence without trusting any of this: `pool()` and
`outstanding()` on the distributor are the XLM it holds and an upper bound on
what every holder could still claim. `pool >= outstanding` at all times, and
the smoke test asserts it after a full lifecycle. Our Polygon contracts expose
the same pair; the difference is that there the admin can withdraw the backing
and the discipline is off-chain, whereas this contract has **no withdrawal
entrypoint at all**. Deposited rent leaves only through a holder's `claim`.

**"Is there really no backend?"**
No server, no database, no indexer, no API key. The frontend reads contract
state from a public Soroban RPC endpoint, the wallet's XLM balance from Horizon,
and funds a test account through friendbot - public services all three, and
nothing else. That is a genuine constraint rather than only a boast: the
activity feed shows roughly the last 24 hours, because that is how far back the
app scans RPC's events in a browser (public RPC keeps about a week), and nothing
else is remembering them. The app says so on screen rather than hiding it.

Production is not backend-free and we do not claim it should be. It adds a KYC
provider, an indexer, a document store and fiat ramps, none of which gains
authority over the contracts. [ARCHITECTURE.md](ARCHITECTURE.md) sets out which
half is which.

**"There is no pause in four of these contracts. What happens in an incident?"**
There is one, and it is in the fifth. Every movement of shares anywhere in the
platform ends up asking `compliance-registry` whether an address may hold
shares - the token asks on both sides of every movement, and the sale and
exchange ask first for a better error message. So `pause` on the registry stops
minting, transfers, burns, purchases, buybacks, listings, fills and the refund
of a cancelled order in one transaction, with no pause code in the other four
contracts and no extra fee, because that call was already happening. What does
not ask is not stopped: rent deposits and claims move XLM, not shares, and
`revoke_shares` skips the registry on purpose. The drill proves the halt by
watching a purchase and a listing both fail. Same mechanism, same reason, as
the freeze list.

**"Why five contracts instead of one?"**
So each owns exactly one thing and can be reasoned about alone: the registry
knows who is eligible, the token knows balances, the sale knows price and
inventory, the exchange knows orders, the distributor knows income. It also
means the exchange can be paused or replaced without touching the token that
records who owns what, the piece that must never be redeployed casually.

The split is not uniform, and the asymmetry is the interesting part. **Four are
per-asset; the registry is per-platform.** Issuing a second property means
deploying four more contracts pointed at the same registry, and every investor
already verified stays verified. On our Polygon deployment the whitelist is
per-asset, so the same person is admitted separately for every property they buy
into: 269 whitelist writes across five assets in the measured window.

Deploying those four is cheap on Soroban. The wasm is uploaded once and
identified by hash, and each deployment is a new instance referencing the same
code. Contract code is not copied per instance the way EVM bytecode is.

**"What happens if you revoke someone who has an open order?"**
Their escrowed shares freeze in both directions. The refund is a transfer into
their address and the token checks the receiving side, so neither the seller
nor the admin can close the order; and `swap_order` checks the seller against
the registry as well as the buyer, so nobody can fill it either. That second
check was missing until a second audit pass: the shares leave from the
exchange's own address and the payment is a plain SAC transfer, so without it
nothing in the stack ever asked about the seller and a sanctioned holder could
still liquidate the position and be paid for it.

A freeze, not a loss. Admitting them again releases both paths, and
`revoking_a_seller_freezes_the_escrow_until_they_are_admitted_again` pins the
whole behaviour down. Worth knowing before an operator revokes someone
mid-listing.

Suspending them with `freeze` does exactly the same to the escrow, through the
same `allowed` check, and needed no code in the exchange at all. The difference
is in the record: a suspension leaves the KYC decision standing, so lifting it
is one call rather than sending the investor back through verification.

## Roadmap to mainnet

| Area | Work |
| --- | --- |
| **Compliance** | Point `kyc_provider` at a licensed SEP-12 anchor and build the registry without the `demo` feature, which is what removes the self-serve `register`; add re-verification with expiry, sanctions screening and per-jurisdiction eligibility rules ([design](KYC.md)) |
| **Legal structure** | Done, on paper: the reference document set is [docs/legal/](legal/) — a Wyoming DAO LLC per asset under an operator company under the framework license, offered under Reg S, with the constitutional bundle anchored on the register. Still to do: instantiate it for a real structure with counsel in the asset's and the operator's jurisdictions, form the company, move the title in |
| **Compliance module** | The clauses the pack states and the contracts do not yet execute: the 9.99% concentration cap and the member-count limit (OA §4.6), verification expiry, per-jurisdiction eligibility, and subscriptions escrowed until Final Closing (OA §6). Each is a registry claim richer than "allowed: yes" — [sequencing](legal/01-COMPLIANCE-ROADMAP.md) |
| **Key management** | Done: 2-of-3 admin account plus a separate operator role. Still to do: the signers on different machines and hardware, and a multisig for the KYC provider and the treasury too |
| **Upgradeability** | Done: `upgrade` behind the multisig. Still to do: a published pending-hash window, with the delay itself under governance |
| **Security** | The Soroban contracts are unaudited. A third-party audit is required before any real value moves through them. Our own review has already found and fixed one accounting bug that would have cost holders money - see [CHANGELOG](../CHANGELOG.md) |
| **Rewards** | Done: the token reports every balance change to the distributor, so the accounting no longer depends on anyone calling `settle`. Still to do: income on shares held in escrow or in unsold inventory stays in the pool; a production deployment either routes it back to the issuer or lists without escrow |
| **Rewards, separately** | Time-weighting. A round is credited to whoever holds the shares when it is deposited, so someone who bought a minute earlier is paid the same as someone who held all quarter. Weighting by how long they held needs checkpointed balances |
| **Order book** | Done: the book is bounded, 64 open orders and 10 per seller. Still to do: order expiry, and paging through an indexer for a market that outgrows one call |
| **Ramps** | SEP-24 and SEP-6 anchors so investors arrive with fiat, not with XLM |
| **Data** | An indexer behind the activity feed, so history outlives the RPC retention window |
