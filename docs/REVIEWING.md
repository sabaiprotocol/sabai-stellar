# Reviewing this repository

A route through the code for someone who has ten minutes and wants to judge the
engineering, not the pitch. Everything here links to the place it is true.

## The one-paragraph model

Five contracts per deployment. `compliance-registry` decides who may hold
shares, once for every asset on the platform. `share-token` is a SEP-41 token
that asks the registry on both sides of every movement and tells
`rewards-distributor` about every balance change. `asset-sale` sells inventory
and buys it back; `asset-exchange` is an escrowed order book; the distributor
pays income pro rata. All five share one access model from `contracts/access`
and call each other through the typed interfaces in `contracts/interfaces`.

```mermaid
flowchart LR
  SALE[asset-sale] --> TOKEN[share-token]
  EX[asset-exchange] --> TOKEN
  TOKEN -- "allowed?" --> REG[compliance-registry]
  SALE -- "allowed?" --> REG
  EX -- "allowed?" --> REG
  TOKEN -- "sync" --> REW[rewards-distributor]
  REW -- "frozen?" --> REG
  REW -. "balance, on claim" .-> TOKEN
```

## Ten minutes, in this order

| Minutes | Read | What to look for |
| --- | --- | --- |
| 2 | [`contracts/access/src/lib.rs`](../contracts/access/src/lib.rs) | The whole authorization model: a 2-of-3 admin, a hot operator that can stop things and cannot start them again, a two-step handover, one TTL policy |
| 1 | [`contracts/interfaces/src/lib.rs`](../contracts/interfaces/src/lib.rs) | Every cross-contract call in the deployment, and which way each one points |
| 2 | [`contracts/share-token/src/lib.rs`](../contracts/share-token/src/lib.rs) — `move_tokens`, `notify`, `set_rewards_hook` | The eligibility gate is in the token, and every balance write reports to the distributor |
| 2 | [`contracts/rewards-distributor/src/lib.rs`](../contracts/rewards-distributor/src/lib.rs) — the module header, `stamp`, `sync`, `deposit` | Why the accounting is sound, and what makes it stay that way |
| 2 | [`contracts/rewards-distributor/src/test_invariants.rs`](../contracts/rewards-distributor/src/test_invariants.rs) | The accounting checked against generated histories and a model, not only chosen examples |
| 1 | [`docs/DESIGN-NOTES.md`](DESIGN-NOTES.md) | What is deliberately simplified, including a bug we shipped and how it was found |

## Check it rather than read it

```bash
npm ci
npm run test:contracts      # 191 test functions; needs the Rust toolchain pinned in contracts/
npm run build:contracts     # needs stellar-cli 30.0.1 to reproduce the deployed hashes
cd scripts && npm run verify-wasm   # the deployed code is the code you just built
```

Cargo reports more than 191 tests: `test:contracts` runs the registry's suite a
second time with the `demo` feature. And it is stellar-cli 30.0.1 exactly, the
version CI pins, that reproduces the deployed hashes; a newer 30.x builds, but is
not guaranteed to produce the same bytes.

`verify-wasm` needs no keys: it reads the five contract instances from public
RPC and compares the hash the network stores with your build and with
`deployments/testnet.json`. The
[verify-deployment workflow](../../../actions/workflows/verify-deployment.yml)
runs the same comparison on every push and daily.

## Where the weak points are, in our own words

| Limit | Where it is written down |
| --- | --- |
| The contracts are unaudited | [SECURITY.md](../SECURITY.md) |
| The KYC decision is simulated; `register` exists only in the `demo` build | [KYC.md](KYC.md) |
| A transfer depends on the distributor answering | [DESIGN-NOTES.md](DESIGN-NOTES.md), the income section |
| Income on escrowed shares and unsold inventory stays in the pool | same, and two tests named there |
| `upgrade` has no timelock | [GOVERNANCE.md](GOVERNANCE.md) |
| The order book holds 64 orders, 10 per seller | `MAX_OPEN_ORDERS` in [`asset-exchange`](../contracts/asset-exchange/src/lib.rs) |
| An admin can admit any address as a "participant" | [README](../README.md#contracts), under *Who can call what* |
| The concentration cap, member limit and subscription escrow are not on-chain yet | [legal/01-COMPLIANCE-ROADMAP.md](legal/01-COMPLIANCE-ROADMAP.md) |
| Prices are set by the admin, with no oracle | [DESIGN-NOTES.md](DESIGN-NOTES.md) |

## How changes are made

Contract changes come with tests and a note in [CHANGELOG.md](../CHANGELOG.md).
CI runs format, lint, the test suites, the wasm build and a dependency audit on
every push; the pinned toolchain is in
[`contracts/rust-toolchain.toml`](../contracts/rust-toolchain.toml).
[CONTRIBUTING.md](../CONTRIBUTING.md) has the commands.
