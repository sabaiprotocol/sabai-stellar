# Architecture: what belongs on-chain, and what a production deployment adds

The PoC has no backend. This is a property of the demonstration. It does not
mean that a production platform needs no servers. This document shows the line
that we use: **what must be trustless, and what must only be available.**

## The dividing line

| Must stay on-chain | Belongs off-chain |
| --- | --- |
| Who owns what | Personal data (KYC documents, identity) |
| Who is eligible to hold shares | Title deeds, SPV certificates, valuations |
| Settlement of a purchase or a trade | Search, filters, portfolio history, charts |
| Income entitlement and claims | History older than the RPC retention window |
| Order escrow and matching rules | Notifications, reporting, tax statements |
| Every privileged action, as an event | Fiat on and off ramps |
| | The process behind a price change |

One rule applies to all of this: **no off-chain service holds authority over
the core.** If a backend decides who can trade, the token is not permissioned.
It is then only a database with a blockchain name. Most of the shortcuts in
this industry are at this point.

## Today: the PoC

```mermaid
flowchart LR
  U([Investor])
  F[Varial, was Freighter]
  W["Next.js dApp<br/>static, no server"]
  RPC[[Soroban RPC]]
  HZ[[Horizon]]
  FB[[friendbot]]

  U --> F
  U --> W
  W -- "sign" --> F
  W -- "simulate · submit · getEvents" --> RPC
  W -- "XLM balance" --> HZ
  W -- "fund a test account" --> FB

  subgraph chain [Stellar testnet]
    REG[compliance-registry<br/>who may hold shares]
    TOKEN[share-token<br/>asks the registry and<br/>tells the distributor<br/>on every transfer]
    SALE[asset-sale]
    EX[asset-exchange]
    REW[rewards-distributor]
  end

  RPC --- SALE
  TOKEN -- "allowed?" --> REG
  SALE --> REG
  EX --> REG
  REW -- "frozen?" --> REG
  SALE --> TOKEN
  EX --> TOKEN
  TOKEN -- "sync(holder, before, after)" --> REW
  REW -. "balance, on claim" .-> TOKEN
```

Only the token and the distributor call each other. The host does not let a
call stack enter the same contract again. The two calls never overlap:

- When shares move, the token *gives* the balances to the distributor. The
  distributor reads nothing back.
- The distributor reads the token in `claim`, `settle`, `deposit` and its
  constructor. The token never calls these functions. It calls only `sync`.

The interfaces are declared one time, in `contracts/interfaces`. Both contracts
compile against them.

The interface uses three public testnet services, and no server of ours:

- It reads contract state from Soroban RPC at request time.
- It reads the XLM balance of the wallet from Horizon.
- It funds a test account through friendbot.

If you delete the frontend, every rule still applies. This is the reason to put
the rules in contracts and not in an API.

The app shows the cost of having no backend. The activity feed covers
approximately the last 24 hours. Public RPC keeps events for about a week. The
app reads only one day of them, because it reads page by page from a browser.
The service in `services/platform` keeps these events for longer. The app does
not read from it yet.

## The code in this repository

| Folder | Contents | Can import |
| --- | --- | --- |
| `contracts/` | the five Soroban contracts | — |
| `packages/bindings/*` | contract clients, generated from the wasm | the Stellar SDK |
| `packages/chain` | networks, the deployment record, the payment asset, amounts | nothing |
| `packages/soroban` | contract calls, reads, transactions, events | `chain`, bindings, the Stellar SDK |
| `web` | the dApp | `chain`, `soroban`, bindings, the Stellar SDK, Stellar Wallets Kit |
| `scripts` | deployment, administration and testnet drills | `chain`, `soroban`, bindings, the Stellar SDK |
| `services/platform` | the event indexer and the read-only API | `chain`, `soroban`, the Stellar SDK, NestJS, Prisma |
| `packages/not-installed` | an empty package in place of wallet SDKs that the app does not use | nothing |

`packages/soroban` has no React, no DOM, no file access and no keys. Thus the
dApp, the scripts and the service use the same code to read the contracts. The
network and the contract addresses come in as parameters.

In `web/src`, imports go in one direction:

```
app -> pages -> shared components -> base components
components -> hooks -> queries -> lib -> config -> packages/chain
```

A page does not import from another page. The tests
`web/src/architecture.test.ts` and `packages/soroban/test/architecture.test.ts`
check these rules.

`web`, `scripts` and `services` do not import from each other. The test
`services/platform/src/architecture.spec.ts` checks this rule.

**Wallet.** The app knows a wallet only through the interface in
`web/src/lib/wallet/port.ts`. The adapter in `adapters/kit.ts` uses a module of
Stellar Wallets Kit. The list of wallets is in `registry.ts`. It contains
Varial only. Before October 2026, the name of this wallet was Freighter. Before
the app sends a transaction, it compares the hash with the transaction that it
gave to the wallet.

**Submission.** A `TxSubmitter` sends the signed transaction and gives back its
hash. The app always reads the outcome from RPC, not from the submitter.

## Production: the same core, with services around it

```mermaid
flowchart TB
  subgraph offchain [Off-chain — no authority over the core]
    KYC[KYC provider<br/>SEP-12 anchor]
    BRIDGE[compliance bridge<br/>holds the provider key]
    IDX[(indexer<br/>Postgres)]
    DOCS[(document store<br/>per-investor access)]
    RAMP[fiat anchor<br/>SEP-24 / SEP-6]
    OPS[reporting · notifications<br/>cap table · tax]
  end

  subgraph chain [Stellar]
    REG[compliance-registry]
    CORE[share-token · sale<br/>exchange · rewards]
  end

  W[dApp] --> CORE
  W --> IDX
  W --> DOCS
  W --> RAMP
  KYC -- "decision only,<br/>never the data" --> BRIDGE
  BRIDGE -- "register_verified" --> REG
  CORE --> REG
  CORE -- "events" --> IDX
  IDX -. "read-only mirror" .-> OPS
```

**KYC provider.** The data of the investor goes to a licensed vendor. It never
goes to us and never on-chain. Two designs are possible:

- The vendor operates the SEP-12 anchor and signs `register_verified`.
- A thin bridge on our side receives the decision and signs. The decision is a
  boolean and a reference id, not the documents.

The second design is the realistic one today. In the two designs, the signing
key can admit investors and can do nothing else. The contract enforces this
limit, not the service. See [KYC.md](KYC.md).

**Indexer.** An indexer is necessary at scale. It is not optional. Public RPC
keeps events for about a week. It has no historical queries, no aggregation and
no filter for each user. The indexer in `services/platform` follows the ledgers
and writes our contract events to PostgreSQL. It is a **read cache of the chain
and must never be authoritative**:

> read from the chain everything the user *acts on*; read from the indexer
> everything the user *browses*.

The balance before a signature and the order state at fill time come from the
chain. The portfolio over time, charts, history and search come from the
indexer. The contract always validates again at submission. Thus a stale index
can cause inconvenience to a user, but it cannot corrupt the state.

The service has two processes. `indexer` reads RPC and writes to the database.
`api` only reads the database. These rules keep the copy complete:

- The events of a page and the new cursor are saved in one transaction. Thus a
  stop at any moment loses nothing and repeats nothing.
- An event is stored as RPC gave it, in XDR. The API decodes it with the event
  specs of the contracts. An event that the code does not know is stored too.
- If RPC no longer has some ledgers, the service records the gap. The API shows
  each gap in `/v1/status`.
- After a testnet reset, the indexer stops and waits for a new deployment record.
  A new set of contracts gets its own history. The old one stays.

The service exists, but it is not deployed yet, and the app does not use it yet.

The same applies to the order book. `orders()` returns the whole book in one
call, and this is acceptable only in a PoC. In production, the user finds an
order through the indexer. The settlement uses the contract id, against the
contract.

**Document store.** Title deeds, SPV certificates and valuations are in object
storage. Access is given for each investor and for each KYC status. If tamper
evidence is important, put the hash of the document on-chain. The file itself
never goes there.

**Fiat ramps.** With SEP-24 and SEP-6 anchors, an investor can arrive with money
and not with XLM. This is also a service of a vendor.

**Price and appraisal.** The action is on-chain (`set_price`). The process is
not. It contains a third-party appraisal, an approval workflow, and a multisig
that signs the resulting transaction.

## Why this is not a redesign

Our Polygon deployment already has this same structure. A backend bot writes
the whitelist. A server holds the documents. The contracts hold ownership and
settlement. On Stellar, the core changes. The topology around it does not.

## Contract topology per asset

One registry serves the whole platform. All other contracts are per asset:

| Contract | Scope | Why |
| --- | --- | --- |
| `compliance-registry` | **one per platform** | an investor who is verified one time can hold any asset. On Polygon, the same person is whitelisted separately for each asset |
| `share-token` | per asset | the shares *are* the asset |
| `asset-sale` | per asset | price, inventory and buyback pool are specific to the asset |
| `asset-exchange` | per asset | keeps the order book of one asset apart from the others |
| `rewards-distributor` | per asset | income per share of *that* property |

To issue a second asset, deploy four contracts and point them at the existing
registry. This is cheap on Soroban. The wasm is uploaded one time and its hash
identifies it. Each deployment is a new *instance* that refers to the same code.
A deployment with `--wasm-hash` does not upload the code again. EVM bytecode is
copied for each instance, but Soroban contract code is not.
