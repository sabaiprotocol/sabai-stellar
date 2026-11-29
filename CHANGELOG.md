# Changelog

What changed in each version, in the order a holder or a reviewer would care
about it. Versions are tagged; the wasm hashes each one deploys are in
[`deployments/testnet.json`](deployments/testnet.json).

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
