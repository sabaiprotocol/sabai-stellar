# Changelog

What changed in each version, in the order a holder or a reviewer would care
about it. 0.2.0 and later versions are tagged (`v0.2.0`, for
example); 0.1.0 has no tag. The wasm hashes of the version deployed now are in
[`deployments/testnet.json`](deployments/testnet.json), and earlier ones in that
file's history.

## Unreleased

The contracts did not change.

### Added

- **A platform service, `services/platform`.** An indexer stores the events of
  the five contracts in PostgreSQL, and a read-only API serves them. Public RPC
  keeps events for about a week, and the service keeps them for longer. It holds
  no key and sends no transaction. It is not deployed yet, and the app does not
  use it yet. The API is described in [`docs/openapi.json`](docs/openapi.json).
- **`describeEvent` in `packages/soroban`.** It gives the name and the fields of
  each of the 56 events of the five contracts. It takes them from the specs in
  the generated bindings, so there is no second list to keep up to date.
- **An optional `startLedger` in the deployment record.** The indexer starts at
  this ledger. The current testnet record does not have it.

## 0.2.2

This version changes the web app, the scripts and the documentation. The
contracts did not change: the crates stay at 0.2.1, and the deployed wasm and its
hashes are the same.

### Changed

- **`@stellar/stellar-sdk` is now 17.5.0.** It knows the protocol 30 types.
  With 16.3.1, `getLatestLedger()` failed on testnet with an XDR read error.
  In version 17 a hash is a plain byte array, and `toString('hex')` on it prints
  decimal numbers without an error. The code now converts transaction, wasm and
  document hashes to hex explicitly. A test covers each conversion.
- **New package `packages/chain`.** It holds the network, the deployment record
  and the payment asset. The web app and the scripts use it. Set
  `NEXT_PUBLIC_STELLAR_NETWORK` to select the network of a web build. Testnet is
  the default, and it is the only network with a deployment.
- **New package `packages/soroban`.** It holds the calls, reads, transactions and
  events of the five contracts. The web app and the scripts use it. The code came
  from them. Two texts are different: the message for a wrong signature says "your
  wallet" and not "Freighter", and a price of 1,000 or more has a thousands
  separator.
- **The web app connects through Stellar Wallets Kit 2.8.0.** The app knows one
  wallet interface, and each wallet is an adapter behind it. The app still
  offers one wallet only. The kit lists 12 more wallet SDKs, and this app
  does not install them. [`packages/not-installed`](packages/not-installed)
  gives the reason.
- **The wallet name is now Varial (Freighter).** The Stellar Development
  Foundation changed the name in October 2026. The extension is the same. The
  install link opens [varialwallet.com](https://varialwallet.com).
- **New folder layout in the web app.** The components are grouped by function.
  A test makes sure that imports go in one direction.

### Fixed

- **The weekly `dependencies` report works.** `npm outdated` exits with code 1
  when a package is not up to date. This stopped each scheduled run before it
  wrote the report.

### Security

- **The web app checks the transaction that the wallet returns.** If its hash is
  different from the hash of the transaction that the app prepared, the app does
  not send it. Before, the app sent any transaction that the wallet returned.
- **`css-what` 8.1.0 and `semver` 7.8.6** close four npm advisories. They are set
  through `overrides`, because their parent packages still ask for vulnerable
  versions.
- **`axios` 1.22.0 and `domutils` 4.1.2** close six more advisories in the same
  way. These were published on 22 December 2026. The Stellar SDK uses `axios` for
  its requests. Only the build of the icon sprite uses `domutils`.
- **Three `serde_json` advisories stay open for now.**
  [`.cargo/audit.toml`](.cargo/audit.toml) gives the reason. The crate runs only
  when the contracts compile, but the fixed version changes the bytes of
  `share_token.wasm`. The next contract upgrade will include it.

## 0.2.1

A second review, run after 0.2.0 was released, went through the contracts again
looking for what a Soroban auditor would ask about. It found no way for an
outsider to take money. What it found were places where one key could do more
than the documents said, and one-time settings that were accepted without being
checked. Each is fixed here with a test, and the contract tests went from 171
to 191.

The testnet deployment was upgraded in place on 30 November 2026, by the admin
2-of-3, with every address and all state unchanged:
[registry](https://stellar.expert/explorer/testnet/tx/3f3b746dd1ac4cd9dd0e2ad65a1ee0305ff32b265d5756fe0fc8df16ed7137f8) ·
[share-token](https://stellar.expert/explorer/testnet/tx/0ec259f6bba9b892e6411be77f4ce5581aa289d7752ecd294681605535ab932c) ·
[asset-sale](https://stellar.expert/explorer/testnet/tx/af957ae04b8b3790569d5d5db18069bf67c207b30e92e6da0bfb652f2402b65d) ·
[asset-exchange](https://stellar.expert/explorer/testnet/tx/9a9d0160991a72e005a201fe7825aa1a2a0c610ce97b7c8bf162866d9665344b) ·
[rewards-distributor](https://stellar.expert/explorer/testnet/tx/23942c93db0d81f11dfc278c3baa6ad8e30a38d411630504ca71f331f1a0b8d1).
Both drills and the smoke test were then run against it.

### Fixed in the contracts

- **The KYC provider could halt the market.** `freeze` accepted any address,
  the sale and the exchange included. Freezing them stopped every purchase and
  locked every seller's escrow, and the admin could not lift it without first
  replacing the provider. `freeze` now refuses a protocol contract (#104), and
  admitting an address as a participant lifts any freeze on it.
- **A seller who lost eligibility kept their place in the order book.** Both
  cancel paths refund the seller, and the token refuses a refund to an address
  the registry does not clear, so the orders of revoked or frozen sellers could
  not be removed by anyone. Seven such sellers could fill the 64-order book for
  as long as they stayed ineligible. `close_order_by` now takes such an order
  off the book and holds the shares in the seller's name; the seller collects
  them with `withdraw_held` once eligible again. They can go to nobody else.
- **The rewards hook was not checked.** `set_rewards_hook` is set once and
  every transfer then calls the address it was given. A mistyped address, an
  ordinary account, or a distributor built for another asset would have stopped
  the shares moving until a code upgrade. The token now asks the address which
  token it was built for and refuses anything but itself (#212).
- **"Hook before issuance" was only the deploy script's rule.** The token now
  refuses to connect a hook once shares exist (#213), so a distributor never
  starts with holders it has not seen.
- **The distributor accepted any share count.** Every round is divided by
  `total_shares`; a figure below the token's supply cap would have promised
  holders more than was deposited. The constructor now asks the token and
  refuses a mismatch (#506).
- **`revoke_shares` could be pointed at the exchange or the sale.** Taking
  shares from under the exchange left other sellers' orders unbacked. It now
  refuses protocol contracts, and the treasury, where it would have logged a
  confiscation that moved nothing (#214).
- **The registry's own entry was not kept alive by use.** `allowed` extended
  an investor's admission and not the registry instance, so a month of trading
  with nobody admitted or revoked ran it down to archival. `allowed` now
  extends it.

### Changed in the contracts

- **Opening a market is the admin's.** `set_available(true)` on the sale and
  the exchange needs the 2-of-3; the operator can still close either with one
  signature. The same asymmetry as `pause` and `resume`: a stolen hot key can
  stop a market and cannot restart one the admin stopped.
  `npm run admin -- open-sale` and `open-exchange` are the commands.
- `revoke` is no longer described as the sanctions tool. A revoked holder can
  still claim income already earned; a frozen one cannot. A holder who must not
  be paid is frozen.
- New on the exchange: `withdraw_held`, the `held` view, the events
  `escrow_held` and `held_withdrawn`, error #414. The shared interfaces gain
  `Registry::participant`, `BalanceHook::share_token` and
  `HookedToken::max_supply`; all three already existed as plain entrypoints.

### Withdrawn

- **"A position from before the connection can only under-count."** These
  notes and the distributor's comments said so, and it is not true. The testnet
  deployment was upgraded in place from 0.1.0, which took rounds while the
  distributor learned of balances only from `settle`. For those rounds
  `min(held, recorded)` caps a position at what is held now; it does not show
  the shares were held throughout, so a position can be over-counted. We know
  of no address on testnet where it was. A deployment made from this code
  cannot have such positions, because the hook is connected before the first
  share exists.

### Known limits, unchanged

- Income on shares held by the sale (unsold inventory), in the exchange's
  escrow or held there, and on shares never issued, stays in the distributor's
  pool. There is no entrypoint that recovers it.
- Shares in an order, or held for a seller, cannot be confiscated:
  `revoke_shares` refuses the exchange, and there is no `seize`.
- `fee_to`, the treasury, the commissions and the rate band are fixed at
  deployment and have no setters.
- The token's `transfer` event is the legacy shape, without the muxed id, and
  `mint` carries the admin as its first topic.

### Fixed in the scripts and the dApp

- The governance drill follows the new rule: the operator closes the sale, is
  refused when it tries to re-open it (#901), and the admin re-opens it.
- The compliance drill checks that the provider cannot freeze the exchange or
  the sale, and force-closes a revoked seller's order on testnet.
- dApp: `/admin` no longer offers the operator an Open button; the portfolio
  shows shares held by the exchange and withdraws them.
- **The governance drill could downgrade the live registry.** Its no-op
  `upgrade` sent the hash in the deployment record rather than the one the
  registry runs, so a stale record would have re-pointed it at older code. It
  now reads the hash from the ledger, and stops, naming `npm run verify-wasm`,
  when the record disagrees.
- **`seed-demo` priced its purchases at the deploy-time price.** After
  `npm run admin -- set-price` every purchase failed with #309, once the wallets
  had already been funded and admitted. It now reads `price()`, and whether the
  sale is open, before funding anything.
- **`npm run admin` stopped at the first failure of a five-contract role
  change** and printed only the error, leaving the contracts with different
  roles. It now says which contracts have the change and which do not, and a
  rerun skips those already in place.
- **A failed protocol-version read was recorded as protocol 0** in the public
  deployment record. `deploy` now fails that step, which a rerun continues from;
  `upgrade` keeps the recorded value.
- **`setup-multisig` sent friendbot after any account Horizon failed to load.**
  Only a 404 means the account does not exist; anything else is now reported as
  the Horizon error.
- **The compliance drill passed when it could not return the shares it
  confiscated**, printing a note instead. It now refuses to start unless
  `TREASURY_SECRET` is the token's treasury, and a failed restore fails the
  drill.
- **The temporary copies of `.env` and the demo wallets' keys were not
  gitignored**, and a run killed between writing and renaming left one behind.
  They are now dot-prefixed `*.tmp` files, which are ignored, as is every
  `.env.*` but the template.
- The drills' "could not restore" banner masks secret seeds, like the rest of
  the scripts' output.
- The deployment record names protocol 30, and `upgrade` keeps it current.
- dApp: the payout is shown after a sell-back, and hashes appear as hex in the
  admin feed.
- dApp: clearer error and unknown-outcome handling, corrected terms and admin
  console copy.

### Documentation

- The governance drill re-points the registry at the wasm it already runs and
  never calls `accept_admin`. The pages that said it replaces code, or checks
  every claim about governance, now say what it checks; replacing code is
  `npm run upgrade`, as in the 0.2.0 release.
- A halt stops every movement of shares that asks the registry, the refund of a
  cancelled order included, and does not stop `revoke_shares`, deposits or
  claims. "Halts everything" and "a seller can always cancel" are corrected
  wherever they appeared.
- An admission is kept alive by the `allowed` check since 0.2.0, and the
  registry's own instance entry since 0.2.1; a suspension is not.
- The dApp also reads Horizon and uses friendbot, and its activity feed covers
  about a day because that is how far back it reads, not what RPC keeps.
- Smaller corrections: stellar-cli 30.0.1 exactly reproduces the hashes; the
  test count is of test functions; which scripts need which keys; a static export
  would drop the security headers; the platform terms and the legal pack's
  table of enforcement.

## 0.2.0

A review of 0.1.0 found one bug that would have cost holders money and several
places where the code was weaker than the documentation claimed. All are fixed
here, with a test for each.

### Fixed

- **Income could be paid twice on the same shares.** The distributor only
  learned of a balance when somebody called `settle`. Shares parked with a
  second wallet over a round could be collected on there, moved back, and
  collected on again; the pool paid both and the last honest holder was left
  short. The share token now reports every balance change to the distributor
  (`sync`), so a position always equals the balance it describes. The
  documentation had said this could not happen. It was found in review, not
  exploited.
- **The order book was unbounded.** One address could grow the list of open
  orders without limit, making every call to the exchange dearer, and at about
  a hundred orders `orders()` exceeded the per-transaction limit on ledger
  entries. The book now holds 64 orders, 10 per seller.
- **`burn` skipped the registry.** A frozen holder could destroy shares they
  had been ordered to hand over, and supply could change while the deployment
  was halted. Burning now asks the registry like any other movement.
- **The dApp bid about twice the intended fee.** The padded transaction counted
  the resource fee twice. Outside surge pricing the network charged the right
  amount, but the wallet showed double and a low balance could fail the check.
- **A fresh deployment could not complete its own smoke test**, because the
  deploy script never connected the distributor.

### Changed

- **Selling, listing or transferring before claiming no longer forfeits
  income.** What a holder earned is banked for them as the shares leave, and
  shares earn for a buyer from the ledger they arrive, with no second
  transaction.
- **`register`, the demo's self-registration, is compiled in only with the
  `demo` cargo feature.** A plain build of the registry does not contain it.
- **Cross-contract calls go through typed interfaces** declared once in
  `contracts/interfaces`, instead of function names in strings.
- **One TTL policy** for every contract, with a threshold, and entries that are
  only ever read are kept alive from the read.
- `asset-sale` and `asset-exchange` lose `set_rewards` and `rewards`; the hook
  on the token makes them redundant.
- soroban-sdk 27.0.2 to 30.0.0, stellar-cli 27 to 30, Rust 1.97.1 to 1.100.1.

### Added

- `share-token`: `set_rewards_hook` (admin, once), `rewards_hook`.
- `rewards-distributor`: `sync` (the share token only); `deposit` refuses a
  round until the token is connected (`HookNotWired`, 505).
- `asset-exchange`: `max_open_orders`, `max_orders_per_seller`, `open_orders`;
  errors `BookFull` (412) and `TooManyOrders` (413).
- Tests that generate histories of transfers, burns, rounds and claims and
  check the accounting against a model after every step.
- Unit tests for the dApp and the scripts, a continuous check that the deployed
  code equals the published code, a dependency audit for the contracts.

### Upgrading a 0.1.0 deployment in place

Storage is compatible. Upgrade all five contracts, then call
`share_token.set_rewards_hook(<distributor>)` once; `deposit` is refused until
that is done. Positions written before the connection are counted with
`min(held, recorded)`, so they can only under-count, and `settle` brings one up
to date.

## 0.1.0

The first public version: five Soroban contracts, a Next.js dApp, deployment and
drill scripts, and the reference legal pack, deployed on Stellar testnet.
