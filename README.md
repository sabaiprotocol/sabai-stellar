# Sabai — Fractional Real-World Assets on Stellar

Buy a fractional share of a tokenized property, sell it back, trade it peer to
peer, and collect rental income. The product runs end to end on **Stellar
testnet**, with five Soroban contracts and an app that needs no backend.

[![Live demo](https://img.shields.io/badge/live%20demo-sabai--stellar.vercel.app-brightgreen)](https://sabai-stellar.vercel.app)
[![Soroban](https://img.shields.io/badge/Soroban-protocol%2030-black)](https://developers.stellar.org/docs/build/smart-contracts/overview)
[![soroban-sdk](https://img.shields.io/badge/soroban--sdk-30.0.0-orange)](https://crates.io/crates/soroban-sdk)
[![ci](https://github.com/sabaiprotocol/sabai-stellar/actions/workflows/ci.yml/badge.svg)](../../actions/workflows/ci.yml)
[![tests](https://img.shields.io/badge/contract%20tests-191%20passing-brightgreen)](contracts)
[![Next.js](https://img.shields.io/badge/Next.js-16-black)](https://nextjs.org)
[![License](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

> **Testnet demo, not an offering.** "Sabai Lagoon Residence No. 1" is a
> fictional property. No securities are offered, no ownership is conveyed and no
> personal data is collected. The eligibility gate is enforced on-chain. The KYC
> decision behind it is simulated.

**Contents** ·
[Watch it work](#watch-it-work) ·
[Try it](#try-it-in-three-minutes) ·
[What it does](#what-it-does) ·
[Security-token properties](#what-makes-it-a-security-token-rather-than-a-coin) ·
[Legal layer](#the-legal-layer-clause-by-entrypoint) ·
[Why Stellar](#why-stellar-in-three-numbers) ·
[Contracts](#contracts) ·
[Verify it yourself](#verify-it-yourself) ·
[Run it locally](#run-it-locally) ·
[Documentation](#documentation) ·
[Layout](#repository-layout) ·
[Security](#security)

Are you reviewing the code? **[docs/REVIEWING.md](docs/REVIEWING.md)** is the
ten-minute route through it. It tells you what to read and in what order. It also
shows where the known limits are written down.

## Watch it work

![Connecting Freighter, approving in the wallet, and landing on the on-chain eligibility gate](docs/screenshots/demo-connect.webp)

The full **3:07 walkthrough** is [`web/public/media/demo.webm`](web/public/media/demo.webm)
([H.264 copy](web/public/media/demo.mp4) for Safari). The **▶ Demo** button in
the app's header plays it in place. The video is one take against this
deployment. It shows these steps:

- connect Freighter and top up from friendbot;
- pass the eligibility gate and buy three shares;
- claim a rent round;
- sell one share back to the buyback pool;
- list one share on the secondary market;
- read all four tabs of the history back from the contract events;
- open the last transaction on a public explorer.

Every approval in the video is made with the real Freighter extension, and every
transaction is on the ledger. The clip above shows the wallet's own window beside
the app's window. It is not a mock-up. The hashes on the closing screen are live.
**[Verify it yourself](#verify-it-yourself)** below explains how to open them on
a public explorer. It also explains how to check the rest without trust in any of
this text.

## Try it in three minutes

**[sabai-stellar.vercel.app](https://sabai-stellar.vercel.app)** is this
repository's `web/`, deployed from `main` against the same testnet contracts. You
do not need to install anything to look around. To run the identical app locally,
use these commands:

```bash
git clone https://github.com/sabaiprotocol/sabai-stellar.git
cd sabai-stellar && npm install && npm run dev -w web    # localhost:3030
```

The app already points at the live testnet contracts below. Install
[Varial](https://varialwallet.com) (before October 2026: Freighter) and switch it
to testnet. Then, in the UI, fund your account from friendbot, pass the demo KYC
and buy a share. Every screen reads contract state from Soroban RPC at request time. Thus you can check
anything that it shows on
[stellar.expert](https://stellar.expert/explorer/testnet) in one click.

## What it does

| Flow | What happens on-chain |
| --- | --- |
| **Get admitted** | Until the compliance registry lists your address, nothing moves: no purchase, no trade, no wallet-to-wallet transfer. The reason is that the share token asks the registry on every movement of shares. In production only the KYC provider's key writes that list. |
| **Buy shares** | XLM goes to the treasury and `SLR1` shares go to your wallet. This is one atomic invocation with one signature and no approve step. `max_cost` limits what a repricing can charge you. |
| **Sell back** | The issuer funds a buyback pool and repurchases shares 5% below the primary price. Thus a holder can exit without a wait for a counterparty. The discount is fixed at deployment and has no setter. |
| **Trade peer to peer** | List at your own price inside a band that the admin sets. Anyone eligible fills part or all of the order. Shares stay in contract escrow while listed. The platform takes 2% per fill. |
| **Claim income** | The issuer deposits a round, and every holder pulls their pro-rata slice at any time. The share token reports every movement of shares to the distributor. Thus the distributor has a record of a buyer from the transfer itself. What a holder earned stays with that holder after they sell, list or move the shares. Rounds distributed before you owned the shares are not yours. |

The app needs no database, no indexer and no API server. If you delete the
frontend, every rule still applies. This is the reason to put the rules in
contracts and not in an API.

The repository also has a small service, [services/platform](services/platform/).
It keeps a copy of the contract events for longer than public RPC does. It is read
only and holds no key. The app does not use it yet.

| | |
| --- | --- |
| ![Asset market](docs/screenshots/01-market.webp) | ![Secondary market](docs/screenshots/02-secondary-market.webp) |
| **Asset market**: price, inventory and the purchase feed, each read from the sale contract at request time | **Secondary market**: the live order book from the exchange contract, with the current sellers and prices |
| ![On-chain tab](docs/screenshots/03-asset-onchain.webp) | ![The anchored legal bundle](docs/screenshots/04-legal-anchor.webp) |
| **On-chain**: every contract that the page depends on, with the wasm sha256 that the deployment record holds for it | **The anchor**: `terms()` read live. It shows the issuing entity, the governing law, and the sha256 of the documents in [docs/legal/](docs/legal/) |
| ![Portfolio](docs/screenshots/05-portfolio.webp) | ![Transaction history](docs/screenshots/06-transactions.webp) |
| **Portfolio**: a real holder with 2 shares. 1 of them is escrowed in an open order and earns nothing while listed. A rent round is already claimable without a second transaction | **History**: reconstructed from contract events through RPC. There is one tab for each kind of event and one row for each transaction. Each row links to the ledger |

The first four screens need no wallet at all. They use no session and no cache.
The contract state on them came from Soroban RPC when the page loaded. The
addresses and wasm hashes on the On-chain tab are the exception. They are the
committed deployment record, and the page says so. `verify-wasm` compares that
record with the ledger.

The last two screens show the throwaway testnet wallet from the walkthrough
above. That wallet registered and bought three shares from the primary sale. It
claimed a round, sold one share back to the buyback pool and listed one share on
the exchange. All of these actions are on-chain, and you can reach all of them
from the hashes in the screenshot.

## What makes it a security token rather than a coin

A regulated issuer must be able to demonstrate the six properties below. Each one
is a contract rule, not an operating promise. `npm run compliance-drill` and
`npm run governance-drill` exercise the controls among them against the live
deployment. These controls are the one-time issuance, the halt, suspension,
revocation, confiscation and the split between the keys. A drill fails if a
control lets a transaction through, or if a control fails to release it again.

**The supply is issued once.** `mint` runs exactly one time and cannot exceed the
cap fixed at deployment. A building has a fixed share count. A second issuance
would dilute every holder. It would also make the rent calculation wrong without
any visible sign, because `rewards-distributor` divides income by that same fixed
number. After the issuance, the supply can only decrease, through `burn`.

**Issuance and inventory are separate.** The shares are minted into the treasury.
A second transaction, signed by the treasury key, funds the sale contract. The
key that can issue cannot put the supply up for sale on its own. The sale
contract cannot reach any shares that are not offered.

**One transaction stops every share moving.** `compliance-registry.pause` stops
minting, transfers, burns, purchases, buybacks, listings, fills and the refund of
a cancelled order. It does this across all five contracts. The other four contracts
contain no pause logic, because each of these actions asks the registry whether
an address may hold shares.

Actions that do not ask the registry continue. Rent is still deposited and
claimed, because a halt of an asset must not withhold a holder's money.
`revoke_shares` also still works, because a forced transfer is most likely to be
needed during an incident.

**Suspension, revocation and confiscation are three different things.** The KYC
provider can `freeze` a verified investor. The investor is then blocked, the
verification stays intact, rent still accrues, and one call lifts the freeze. The
provider can also `revoke` the investor entirely, which withdraws the KYC
decision itself.

Separately, the admin can `revoke_shares`. This call moves shares out of an
address that will not or cannot sign. Examples are a court order, a probate
transfer or lost keys. This power is limited. The destination is the treasury
address, which is fixed at deployment and has no setter. Thus the key that can
confiscate cannot choose where the shares go. Every confiscation publishes
`shares_revoked` next to the standard `transfer`, so it can never look like a
trade.

**No single key can do any of it.** The admin of all five contracts is a
**2-of-3 multisig Stellar account**: three signers, medium threshold 2, master
key weight 0. A separate hot **operator** key runs the asset day to day. The
operator can halt the deployment and close the markets. It cannot move a share,
change a price, withdraw anything or promote itself. It also cannot lift a halt.
A stop
by mistake costs less than a start by mistake.

This is account multisig. The network enforces it on every transaction that the
account sources. There is no Safe-equivalent contract to deploy or audit, and
any explorer shows the signers. `npm run governance-drill` proves each of those
on-chain, including that one signature out of three is refused and two are
accepted. See **[docs/GOVERNANCE.md](docs/GOVERNANCE.md)**.

![The operator console: the incident switch, the two markets, a rent deposit and the buyback top-up](docs/screenshots/07-admin.webp)

This is the operator console at `/admin`, opened with the operator wallet. The
hot key is allowed to use every switch on it. Some actions need the 2-of-3 admin:
to lift a halt, change the price, withdraw, confiscate and upgrade. The same page
lists them further down as commands to run, not as buttons.

**The token points at the paperwork, and the paperwork exists.**
`share_token.terms()` carries the issuing entity, the jurisdiction and a URI. It
also carries the **sha256 of the anchored bundle**. If someone edits an
agreement after investors signed it, the agreement no longer matches the hash on
the ledger.

The bundle is not a placeholder. **[docs/legal/](docs/legal/)** is a reference
document set drafted around these contracts. It contains the framework license,
articles, operating agreement, subscription agreement, risk factors, platform
terms, operating policy and listing agreement. The register anchors its four
constitutional documents. The results of these two commands must agree, or one of
them is stale:

```bash
cat docs/legal/0[3-6]-*.md | sha256sum
stellar contract invoke --network testnet \
  --id CAAYJPFOVUHSQJEJA5G3WBBZRNX7GAYTT2C2IJG6TYB7RZCPRN3ZC4XQ -- terms
```

On this deployment `is_real_asset` is `false`. The contract states that it is a
demonstration in a field that a wallet can read, not only in a disclaimer.
**[docs/LEGAL-STRUCTURE.md](docs/LEGAL-STRUCTURE.md)** explains what must exist
for the value to be `true`.

## The legal layer, clause by entrypoint

The purpose of the pack is that its operative clauses are not promises. Each
clause names the mechanism that executes it. Clauses that have no mechanism yet
are listed as such, so that a reader does not have to discover them:

| Legal rule | Enforced by |
| --- | --- |
| The member register, in real time | `share-token` balances. The operating agreement makes them definitive, and no paper register controls over them |
| Only verified non-U.S. persons hold or receive units | `compliance-registry`, both sides of every movement. This is also the Regulation S stop-transfer |
| Fixed capital: 1,000 units, never recalculated | one-shot `mint` under an immutable cap |
| Distributions pro rata, post-tax | `rewards-distributor`: deposits leave only through a holder's own claim |
| Forced transfer on court order, probate, lost keys | `revoke_shares`, destination fixed at deployment |
| Suspension on a sanctions or compliance event | `freeze` / `unfreeze`, the provider's key only |
| Incident halt without touching earned income | registry `pause`; `claim` deliberately stays open |
| The documents themselves, tamper-evident | `set_terms`: URI plus sha256 on the ledger |
| **9.99% concentration cap, member-count limit** | **platform procedure**: needs the compliance module |
| **Subscriptions escrowed until Final Closing** | **platform procedure**: same |
| **Proposal voting** | **off-chain against an on-chain register snapshot, by design** |

Three tiers support these rules:

- Sabai Ecoverse licenses the framework and holds no keys in any deployment.
- An operator company that the client incorporates runs the platform inside its
  own regulatory perimeter.
- One Wyoming DAO LLC per asset is the issuer. Thus the liabilities of one asset
  never reach another.

For the reasoning and the road to mainnet, see **[docs/legal/](docs/legal/)** and
**[docs/legal/01-COMPLIANCE-ROADMAP.md](docs/legal/01-COMPLIANCE-ROADMAP.md)**.

## Where the comparison numbers come from

[Sabai Protocol](https://sabaiprotocol.com) has deployed Solidity contracts on
Polygon for the same flows: eligibility gate, primary sale, buyback, secondary
market and income distribution. The Polygon column of every table in this
repository is read from that deployment. The data are real mainnet transactions
on contracts that implement the same product. They are not from a benchmark
harness and they are not an estimate.

Thus this repository asks a narrow, technical question. What do these flows look
like when they are rebuilt natively on Stellar? What does the move cost and gain
per operation, measured on both chains and not modelled?

## Why Stellar, in three numbers

The numbers come from **2,285 real Polygon mainnet transactions** across five
Sabai assets. These assets were live during the measurement window (4 October
2025 – 4 August 2026). The numbers are compared against `feeCharged` on this
deployment. **[docs/WHY-STELLAR.md](docs/WHY-STELLAR.md)** has the full tables,
the methodology, per-transaction links and the current status of each asset.

- **Income distribution stops scaling with holders.** To pay out one round on
  Polygon, the system must push to every holder in batches. This window has
  **189** `addRewardsGroup` transactions, with a largest batch of **1,595,393
  gas**. A backend that keeps the holder list drives them. That one operation
  used a third of all the gas that these five assets spent. Soroban needs one
  `deposit` (0.0009 XLM) whether the asset has 20 holders or 20,000, and it keeps
  no holder list at all.
- **Predictability, not price.** The same Polygon operation cost between $0.0001
  and $0.0291, and the cost depended on the week. This is a **31x to 294x**
  spread per operation, and a buy alone swung 140x. Two consecutive warm runs of
  the whole Soroban lifecycle differed by no more than **0.07%**. Five of the
  nine operations were bit-identical. Soroban prices the resources that a
  transaction touches, and simulation returns the number before the investor
  signs. At these prices Stellar is *not* cheaper per transaction. A first
  purchase costs about 7x what it costs on Polygon. The reason is that it also
  does the income accounting that Polygon's backend does off-chain. It also pays
  rent on the entries that it creates.
- **One signature instead of two.** `require_auth` authorizes the exact
  sub-invocation inside one transaction. Thus the ERC-20 `approve` + call becomes
  a single prompt. Three of the measured flows lose a signature, and a fourth was
  removed completely. The share token itself reports each movement to the rewards
  distributor. Thus a buyer never has to send a second transaction before their
  shares start to earn.

## Contracts

| Contract | Address | Owns |
| --- | --- | --- |
| `compliance-registry` | [`CBNLW6LX…FZ6J`](https://stellar.expert/explorer/testnet/contract/CBNLW6LXBXALOBF3OQ2SAY2JVKP5YFN5VPKWM663FO3OCT5YXKGIFZ6J) | who may hold shares: **one per platform, shared by every asset** |
| `share-token` | [`CAAYJPFO…C4XQ`](https://stellar.expert/explorer/testnet/contract/CAAYJPFOVUHSQJEJA5G3WBBZRNX7GAYTT2C2IJG6TYB7RZCPRN3ZC4XQ) | `SLR1` balances, 1000 indivisible shares, the transfer-time gate |
| `asset-sale` | [`CCJXESXD…WD7J`](https://stellar.expert/explorer/testnet/contract/CCJXESXDL7EDQQJ53MVQDEBYIXNQLLD27RKWGNE5LPOQL45Q6CTGWD7J) | price, primary sale, buyback pool |
| `asset-exchange` | [`CA7RAEYC…L7EV`](https://stellar.expert/explorer/testnet/contract/CA7RAEYCZSQL2GWHSIOZNLBWUVJJYAC4GUUGT535HVC5A6GHFLAUL7EV) | escrowed sell orders, price band, 2% commission |
| `rewards-distributor` | [`CCEH6S5P…WPSN`](https://stellar.expert/explorer/testnet/contract/CCEH6S5P7T2JZDD5EIDKEL3ZAYVPVHD4JFYRLXSVNPXYAB2D775RWPSN) | income per share, per-holder claim accounting |
| native XLM SAC | `CDLZFC3S…CYSC` | payment asset, built into the protocol, not our code |

Addresses, wasm hashes and configuration are in
[`deployments/testnet.json`](deployments/testnet.json). The deploy script writes
this file, and both the app and the scripts read it. No address is hardcoded
anywhere else.

**Who can call what**

| Contract | Anyone | Holder | Operator *(hot key)* | Admin only *(2-of-3)* |
| --- | --- | --- | --- | --- |
| `compliance-registry` | `register` *(demo build only)* | — | `pause` | `resume`, `set_participant`, `set_kyc_provider` |
| `share-token` | — | `transfer`, `approve`, `burn`, … *(eligible)* | — | `mint` *(once)*, `revoke_shares` *(to the treasury)*, `set_terms`, `set_rewards_hook` *(once, before the issuance)* |
| `asset-sale` | `fund_buyback` | `buy`, `sell` *(eligible)* | `set_available(false)` | `set_available(true)`, `set_price`, `withdraw_buyback`, `withdraw_shares` |
| `asset-exchange` | — | `add_order`, `swap_order` *(eligible)*, `close_order` *(own order)*, `withdraw_held` *(own shares)* | `set_available(false)`, `close_order_by` | `set_available(true)` |
| `rewards-distributor` | `settle` *(moves no money)* | `claim` | `deposit` | — |
| all five | — | — | — | `upgrade`, `set_operator`, `transfer_admin` |

The operator has three powers that relate to money. They are on that list because
none of them can take anything:

- `deposit` moves XLM **into** the reward pool, and that contract can only pay it
  out to a holder who claims.
- `close_order_by` returns escrow to its seller and nowhere else. If the seller
  cannot receive the shares, the contract holds them in the seller's name.
- `set_available(false)` stops trade while `sell` and `close_order` stay open.
  Thus a closed market never traps a holder.

Only the admin can open a market again, as only the admin can lift a halt. The
deployment-wide halt is different. A sale back and the refund of a cancelled
order both move shares, so both stop while the halt is in force. Both also stop
for a holder who is frozen or revoked. `set_price` is admin-only for the mirror
reason. A price of one stroop lets the first person who notices it empty the
inventory.

One entrypoint belongs to none of those columns. `rewards-distributor.sync`
answers only to the share token, which calls it on every balance change. That
call keeps the income accounting correct. It is also why `set_rewards_hook` can
be used exactly once. See [docs/DESIGN-NOTES.md](docs/DESIGN-NOTES.md).

`register_verified`, `register_verified_batch`, `freeze`, `unfreeze` and `revoke`
are not in that table, because they belong to a fourth party. Only the address
stored as `kyc_provider` may call them. That key is separate from both the admin
and the operator. It does exactly one thing: it decides who is eligible. It
cannot move funds, change the price, halt anything, or grant itself any other
power.

The admin cannot write the investor list either. Note the exact scope.
Eligibility is `investor OR participant`. `set_participant` is admin-only and
does not check that the address belongs to a contract. Thus an admin *can* make
an address eligible, because the admin can admit it as infrastructure.

The two lists are different storage maps. Different keys write them, and they
emit different events. Thus the log always shows which of the two happened. To
enforce the distinction, and not only show it, the entry needs an identity claim.
That is the compliance-module work in the roadmap.

**The gate is in the token, not only in the markets.** `share-token` asks the
registry on every `mint`, `transfer`, `transfer_from` and `burn`. It asks about
both sides of the movement. A holder cannot send shares to an uncleared address,
and an approved spender cannot deliver them there. A revoked holder keeps their
shares but can no longer move them. If only the sale and exchange contracts
enforced eligibility, a plain wallet-to-wallet transfer would avoid all of it.

`share-token` implements Soroban's standard `TokenInterface`. This is the SEP-41
surface that the native XLM SAC also exposes. Thus any wallet or explorer that
supports it can read and move `SLR1` and needs no knowledge of this project.

**Where the ecosystem standards actually stand.** A mention of "SEP-12" in a
document is not the same as an integration:

| | Status |
| --- | --- |
| **SEP-41** token interface | **Implemented.** `share-token` exposes it. Varial (Freighter) and stellar.expert read `SLR1` through it with no knowledge of this repository |
| **SEP-12** KYC, **SEP-10** web auth | **Designed, not integrated.** The flow and the message sequence are in [docs/KYC.md](docs/KYC.md). A licensed provider is missing. That needs a signed contract, not new code. The registry already reserves a `kyc_provider` key that only that party can use. To connect a provider, send one `set_kyc_provider` transaction and use a build without the `demo` feature. Such a build removes the self-serve `register` |
| **SEP-24 / SEP-6** fiat ramps | **Roadmap.** Investors arrive with XLM today |

We say this here so that a reader does not have to discover it. The eligibility
*mechanism* is on-chain and drilled. The eligibility *decision* is simulated.

Errors are typed `contracterror` enums, and the UI shows them as sentences, not
codes. Events are the entire history that the app displays. Addresses are indexed
as topics on both sides of a trade. Thus one `order_swap` supplies the history of
the buyer and of the seller, each with the correct sign.

## Verify it yourself

There are seven checks. None of them requires trust in this README.

**1. The state is real.** Open
[the sale contract](https://stellar.expert/explorer/testnet/contract/CCJXESXDL7EDQQJ53MVQDEBYIXNQLLD27RKWGNE5LPOQL45Q6CTGWD7J)
and compare `remaining` and `price` with what the app shows.

**2. Your own transaction is in the log.** Buy a share. Then find your `buy`
event under the contract's events on the explorer. It has the same amount, the
same address and the same ledger.

**3. The deployed code is the published code.**

```bash
npm run build:contracts
cd scripts && npm run verify-wasm
```

This command reads all five contract instances from RPC. It compares three
values: the wasm hash that the network stores, the sha256 of the artifact that
you just built, and the hash in `deployments/testnet.json`. All three must agree.
Build with the pinned toolchain. Soroban embeds the contract spec, doc comments
included, in the wasm, so even a comment edit changes the hash.

`build:contracts` builds the registry with the `demo` feature, which this testnet
deployment runs. A plain `stellar contract build` produces the mainnet registry,
without the self-serve `register`, and a different hash. The
[verify-deployment workflow](../../actions/workflows/verify-deployment.yml)
runs the same comparison on every push and once a day.

Checks 4 and 5 send transactions signed by the keys of the deployment. Thus run
them against a deployment that you made yourself
([Run it locally](#run-it-locally) makes one in a few minutes). You can also read
every claim that they prove about *this* deployment from the ledger. The roles
are views on each contract, and the explorer shows the signers of the admin
account.

**4. The compliance controls actually bind.**

```bash
cd scripts && npm run compliance-drill
```

The drill halts the deployment and proves that a purchase and a listing both
fail. It suspends a holder and proves that their shares stop while their rent
continues to accrue. It then proves that the rent pays out in full when the
suspension is lifted. It confiscates shares from an address that never signs. If
any control lets its transaction through, the run fails.

**5. Nobody here holds a key that can do everything.**

```bash
cd scripts && npm run governance-drill
```

The drill does these actions:

- It sends an admin call signed by one of the three signers, and shows that the
  network refuses it with `txBadAuth`. The same call with two signatures goes
  through.
- It halts the deployment with the operator key, fails to lift the halt with that
  key, and lifts it with the admin quorum.
- It tries to reprice, withdraw, confiscate and self-promote from the hot key,
  and fails at all four.
- It sends `upgrade` to the registry with one signature (refused) and with two.
  The second call points the registry at the wasm hash that it already runs. The
  drill stops if the deployment record disagrees with the ledger. It then reads
  the roles, provider and participant list of the registry, and they are
  unchanged.

The last action proves who can reach `upgrade` and that storage survives the
call. It does not install different code. `npm run upgrade` replaces the code.
The 0.2.0 and 0.2.1 releases each used it to replace all five contracts in place.
[docs/WHY-STELLAR.md](docs/WHY-STELLAR.md) links the transactions. You can also
look at the
[admin account](https://stellar.expert/explorer/testnet/account/GDGDXKNKTBLG7Q6AXIVPXY7VAUB4BQDLQS7CPBKDRPJPDWFMQPD43B4D).
It has three signers of weight 1, medium threshold 2 and master key weight 0.

**6. The rules hold without the UI.**

```bash
stellar contract invoke --id CCJXESXDL7EDQQJ53MVQDEBYIXNQLLD27RKWGNE5LPOQL45Q6CTGWD7J \
  --source-account <your-key> --network testnet -- remaining
```

You can also try to break the rules. Call `buy` from an address that never
registered. The network rejects it with `Error(Contract, #306)`,
`NotWhitelisted`, because the check is in the contract and not in the button.
Error codes are unique across the five contracts: registry 1xx, token 2xx, sale
3xx, exchange 4xx, rewards 5xx, governance 9xx. Thus a failure inside a
cross-contract call always names the contract that actually rejected it.

**7. The ledger points at the documents in this repository.**

```bash
cat docs/legal/0[3-6]-*.md | sha256sum
stellar contract invoke --network testnet \
  --id CAAYJPFOVUHSQJEJA5G3WBBZRNX7GAYTT2C2IJG6TYB7RZCPRN3ZC4XQ -- terms
```

Both commands give
`be85e1da2a35a09395f36857300e40d35af6075e4214da14cfefe12bf82a3af4`, or one of
them is stale. This is the whole value of an anchored hash, compared with a link.
If you edit one character of the operating agreement, the two no longer match.
Anyone can establish this without a request to the issuer. Every version that was
ever anchored stays in the `terms_set` event history. Thus a holder can show
which text was in force on the day they bought.

## Run it locally

| Tool | Version |
| --- | --- |
| Node | 24.18+ |
| Rust | 1.100.1 with the `wasm32v1-none` target, pinned in `contracts/rust-toolchain.toml` |
| Stellar CLI | 30.0.1 exactly, to reproduce the published wasm hashes. CI pins this version. A newer 30.x also builds against soroban-sdk 30, but is not guaranteed to produce the same bytes |
| Wallet | [Varial](https://varialwallet.com) (before October 2026: Freighter) on testnet |

To deploy your own set of contracts is optional, and it needs nothing but
friendbot. `setup-multisig` generates every key that is blank in `.env` and funds
each account that must exist.

```bash
cp .env.example .env       # nothing to fill in: blanks are generated in the next step
cd scripts
npm run setup-multisig     # generate any missing keys, build the 2-of-3 admin account
npm run deploy             # build, deploy 5 contracts, issue into custody, fund the sale
npm run bindings           # regenerate typed clients from the new wasm
npm run smoke-buy          # full lifecycle from a fresh wallet, prints the real fee table
npm run deposit-round      # distribute rent income to whoever holds shares now
npm run compliance-drill   # halt, suspend and confiscate, then release all three
npm run governance-drill   # prove one signature is not enough and the hot key is bounded
```

`setup-multisig` writes the keys that it had to generate back into `.env`. It
prints only the `G…` addresses, because a secret on stdout stays in terminal
scrollback and in any screen recording. Every admin call that the deploy makes is
a transaction with two of the three signatures.

The treasury needs its own secret, not only its address. The issuance is minted
to the treasury. The treasury key, not the admin, signs the move of a tranche
into the sale contract.

Admin calls are not in the dApp, because a browser wallet holds one signature and
these calls need two:

```bash
npm run admin -- resume            # lift a halt
npm run admin -- set-price 120
npm run admin -- transfer-admin G… # names a successor on all five contracts
npm run admin -- set-terms         # re-anchor docs/legal/03-06 after an amendment
```

`set-terms` takes no argument on purpose. It hashes the files in the working
tree. Thus the value on the ledger is what a reader can check out, not a value
that a person typed.

The platform service is optional too. It needs PostgreSQL 18.
[services/platform/README.md](services/platform/README.md) tells how to run it.

Run the checks from the repository root:

```bash
(cd contracts && cargo fmt --all --check && cargo clippy --all-targets --locked -- -D warnings)
npm run test:contracts          # 191 test functions; cargo reports more, see below
npx biome ci . && npm test --workspaces --if-present
npm run build --workspace web
```

`test:contracts` runs the workspace, then the registry's suite a second time with
the `demo` feature. Thus the totals that cargo prints add up to more than the 191
`#[test]` functions in the source.

## Documentation

| Document | What is in it |
| --- | --- |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | What must be trustless and what only has to be available, and the production topology around this core |
| [docs/WHY-STELLAR.md](docs/WHY-STELLAR.md) | The full two-chain fee measurement, methodology and per-transaction links |
| [docs/KYC.md](docs/KYC.md) | The eligibility gate, the SEP-12 provider flow, and the known gaps |
| [docs/GOVERNANCE.md](docs/GOVERNANCE.md) | The four keys, the 2-of-3 admin account, what the hot key can and cannot reach, upgrades and handover |
| [docs/LEGAL-STRUCTURE.md](docs/LEGAL-STRUCTURE.md) | What must exist off-chain before a share means anything: the chosen structure, the jurisdictions, the exemptions, and the document anchor |
| [docs/legal/](docs/legal/) | The reference legal pack itself: the ten documents of one deployment, with the entrypoint that enforces each operative clause |
| [docs/DESIGN-NOTES.md](docs/DESIGN-NOTES.md) | What is deliberately simplified, reviewer FAQ, roadmap to mainnet |
| [services/platform/README.md](services/platform/README.md) | The event indexer and its API: how to run them, the settings, what to do after a testnet reset. The API is in [docs/openapi.json](docs/openapi.json) |
| [docs/DEPLOY.md](docs/DEPLOY.md) | How to host the dApp: why `web/` cannot be built in isolation, the Vercel settings, the two environment variables |
| [docs/REVIEWING.md](docs/REVIEWING.md) | A ten-minute route through the code for a reviewer, and the list of known limits |
| [CHANGELOG.md](CHANGELOG.md) | What changed in each version, including the bugs that our own review found |
| [SECURITY.md](SECURITY.md) · [CONTRIBUTING.md](CONTRIBUTING.md) | How to report a vulnerability; how to build, test and change the code |

## Repository layout

```
contracts/             Soroban contracts (Rust), 191 test functions
  access/                the admin, operator, upgrade and TTL rules all five share
  interfaces/            the typed interfaces the contracts call each other through
  compliance-registry/   who may hold shares, one instance for the whole platform
  share-token/           SLR1 balances and the transfer-time eligibility check
  asset-sale/            price, primary sale, buyback pool
  asset-exchange/        escrowed order book with a price band and commission
  rewards-distributor/   income per share, per-holder claims, kept in step by the token
scripts/               deploy, bindings, smoke test, wasm verification (TypeScript)
web/                   Next.js dApp: Varial (Freighter), Soroban RPC, no backend
services/platform/     event indexer and read-only API: NestJS, PostgreSQL, optional
packages/bindings/     generated typed clients, committed so the app builds without Rust
packages/chain/        network profile, deployment record, payment asset and amounts, shared by web, scripts and services
packages/soroban/      calls, reads, transactions and events of the five contracts, shared by web, scripts and services
packages/not-installed/  an empty stand-in for the wallet SDKs this app does not use
deployments/           testnet.json: addresses, wasm hashes, roles, configuration
docs/                  architecture, fee measurement, KYC, governance, legal structure, hosting
  legal/                 the reference legal pack; 03-06 are what the ledger anchors
  screenshots/           the seven screens the README shows, plus the animated clip
.github/workflows/     CI, advisories, daily check that deployed code equals published code
```

| Script | Where | What |
| --- | --- | --- |
| `npm run setup-multisig` | `scripts/` | Build the 2-of-3 admin account: three signers, medium threshold 2, master key weight 0 |
| `npm run deploy` | `scripts/` | Build, deploy all five contracts, issue the shares into the treasury, fund and open the sale, seed the buyback pool |
| `npm run redeploy` | `scripts/` | Restore everything after a testnet reset: re-fund, rebuild the multisig, deploy |
| `npm run upgrade` | `scripts/` | Replace the code of live contracts in place, 2-of-3. Their addresses and state do not change |
| `npm run admin -- <cmd>` | `scripts/` | The admin calls, signed by a quorum: `resume`, `set-price`, `withdraw-buyback`, `set-operator`, `transfer-admin`, `cancel-transfer`, `set-rewards-hook`, `set-terms` |
| `npm run bindings` | `scripts/` | Regenerate typed clients from the built wasm |
| `npm run smoke-buy` | `scripts/` | Full lifecycle from a fresh funded wallet, prints real fees |
| `npm run seed-demo` | `scripts/` | Distribute shares to a spread of real holders, open a book, fund the buyback, pay a rent round |
| `npm run compliance-drill` | `scripts/` | Prove the halt, the suspension and the forced revocation all bind |
| `npm run governance-drill` | `scripts/` | Prove one admin signature is refused, two are accepted, and the hot key is bounded |
| `npm run deposit-round` | `scripts/` | Distribute one round of rent income to current holders |
| `npm run verify-wasm` | `scripts/` | Compare repository, local build and on-chain wasm hashes |
| `npm run dev` | `web/` | Dev server on port 3030 |
| `npm run lint` | root | Biome across the workspace |

## Security

This repository is testnet only, so no real value is at risk. Even so, please
report anything that you find privately to **security@sabaiprotocol.com**. Do not
open a public issue.

Never commit `.env`. It holds every key in the deployment, including all three
admin signers. That is the demo half of this setup, and it is the one part of the
setup that is not a design. Real 2-of-3 means two people, two machines and the
transaction XDR that travels between them. The contracts cannot tell the
difference. The operational practice makes it real.

The scripts mask any `S…` seed in what they print **and** in what they throw.
Without the mask, a failed CLI call would show Node's
`Command failed: stellar … --source-account S…`. That text would go straight into
the terminal, CI output and any screen recording of a deploy. `setup-multisig`
generates missing keys straight into `.env` and prints only the `G…` addresses,
for the same reason.

No seed is put on a command line. The scripts sign with the SDK. Where the
Stellar CLI has to sign (to upload and deploy wasm), the key reaches it through
the child process environment.

Only some scripts can run from a `.env` that holds less than the whole set of
keys:

- `admin` needs only `ADMIN_PUBLIC` and two signer secrets.
- `deposit-round` needs only the operator key.
- `smoke-buy` needs only the optional operator and provider keys.
- `verify-wasm` and `bindings` need no keys.

`deploy`, `upgrade`, `redeploy`, `seed-demo` and both drills load and check every
key in the file. `setup-multisig` writes these keys. The keys are still in a file
on a workstation, which is acceptable for testnet. A mainnet deployment signs
from hardware. CI holds no secrets and sends no transaction. See
[`.github/workflows/ci.yml`](.github/workflows/ci.yml).

## Team and authorship

This repository belongs to the
[sabaiprotocol](https://github.com/sabaiprotocol) GitHub organization of Sabai
Ecoverse Pte. Ltd. (Singapore). That company holds the copyright under the MIT
license below.

| Person | Role at Sabai Ecoverse | Contribution |
| --- | --- | --- |
| Dmytro Kuts · [@dmytro-kuts](https://github.com/dmytro-kuts) | CTO | Author of every commit in this repository: the five Soroban contracts and the shared `sabai-access` and `sabai-interfaces` libraries, the 191 contract tests, the dApp and script tests, the deploy, drill and verification scripts, the generated TypeScript bindings, CI, the web dApp and the documentation |

The proof of concept was developed before this repository was published. It was
added on 5 August 2026 as a single commit,
[`7b3cb98`](https://github.com/sabaiprotocol/sabai-stellar/commit/7b3cb9880ad1a01b5bac0e87371e76478078e936).
The two commits before it only add `.gitignore` entries. Every change since then
is a separate commit. Contributors are listed in
[CONTRIBUTORS.md](CONTRIBUTORS.md).

## License

The code in this repository is under the MIT license, see [LICENSE](LICENSE).

[docs/legal/](docs/legal/) is different. It is reference documentation of the
framework, published for review and evaluation. The document templates stay part
of the licensed framework and do not pass under MIT. Every document in it is a
**specimen** and says so in its header. The operator and the per-asset company
are illustrative. Sabai Ecoverse Pte. Ltd. is the one real party, and none of the
documents is legal advice. Legal notices for this repository and the demo itself
are in [docs/legal/10-TERMS.md](docs/legal/10-TERMS.md).
