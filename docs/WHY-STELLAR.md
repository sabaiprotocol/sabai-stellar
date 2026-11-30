# Why Stellar, measured on both chains

The Polygon column here is not a benchmark. It is **2,285 real mainnet
transactions** from five Sabai assets — Layan Green Park L-111 and Layan Verde
B2 304, B2 308, B9 305 and B3 210 — made between 2025-10-04 and 2026-08-04,
while all five were live, pulled from Blockscout and reduced to a median per
operation. Every successful transaction to each asset's three contracts is in
the sample; nothing is sub-sampled. The Stellar column is `feeCharged` from the
ledger, taken from the deployment this repository points at.

Status as of November 2026: B2 304, B2 308 and B9 305 are live and paid income
in November 2026; L-111 is in exit: 495 of the 516 tokens sold have been bought
back by the issuer; B3 210 has exited, with capital returned to holders.

Prices: POL $0.072795, XLM $0.174268 (CoinGecko, 2026-08-03), kept from the
first measurement so the two columns stay comparable. Every Stellar figure in
the table below comes from one warm run of `npm run smoke-buy` and the two
drills against the 0.2.0 contracts on protocol 30 (29 November 2026), so the
numbers and the explorer links describe the same transactions. [How
reproducible those figures
are](#the-one-thing-that-does-move-the-total-and-it-is-not-congestion) is
measured further down rather than asserted, including what a run after an idle
period costs and why.

| User action | Polygon (median, real) | Sigs | Stellar (measured) | Sigs |
| --- | --- | --- | --- | --- |
| Admit an investor (`addWhiteList` / `register_verified`) | $0.0004 | 1 | 0.0339346 XLM · $0.0059 | 1 |
| Buy shares on the primary sale ** | $0.0031 | **2** | 0.1255419 XLM · $0.0219 | 1 |
| Sell back to the buyback pool * | $0.0031 | **2** | 0.0020220 XLM · $0.0004 | 1 |
| List shares on the secondary market | $0.0021 | 1 | 0.1191969 XLM · $0.0208 | 1 |
| Fill someone else's order ** | $0.0039 | **2** | 0.1257751 XLM · $0.0219 | 1 |
| Cancel an order | $0.0016 | 1 | 0.0019883 XLM · $0.0003 | 1 |
| Claim rental income | $0.0022 | 1 | 0.0378964 XLM · $0.0066 | 1 |
| Distribute one income round (issuer) | $0.0093 *per batch* | 1 | 0.0009135 XLM · $0.0002 *total* | 1 |

The compliance controls, which are issuer actions rather than investor ones and
have no per-investor cost at all:

| Issuer / provider action | Signatures | Stellar (measured) |
| --- | --- | --- |
| Halt the whole deployment (`pause`) | 1, operator | 0.0003557 XLM · $0.0001 |
| Lift the halt (`resume`) | **2 of 3**, admin | 0.0003519 XLM · $0.0001 |
| Suspend one holder (`freeze`) | 1, KYC provider | 0.0339253 XLM · $0.0059 |
| Lift a suspension (`unfreeze`) | 1, KYC provider | 0.0004034 XLM · $0.0001 |
| Withdraw eligibility (`revoke`) | 1, KYC provider | 0.0004035 XLM · $0.0001 |
| Forced revocation of shares (`revoke_shares`) | **2 of 3**, admin | 0.1245363 XLM · $0.0217 |
| Name a successor admin (`transfer_admin`) | **2 of 3**, admin | 0.0053080 XLM · $0.0009 |
| Withdraw that offer (`cancel_transfer_admin`) | **2 of 3**, admin | 0.0003804 XLM · $0.0001 |
| Re-point a contract at code already installed (`upgrade`) | **2 of 3**, admin | 0.0004305 XLM · $0.0001 |
| Replace a contract's code with a **new** build (`upgrade`) | **2 of 3**, admin | 4.70 to 9.21 XLM · $0.82 to $1.61 |

Those last two rows are the same entrypoint, and the difference between them is
worth more than the row. The drill's `upgrade` re-points a contract at the wasm
hash it is already running, so nothing new enters the ledger and it costs a
fraction of a cent. A real upgrade to freshly uploaded code pays rent on a code
entry tens of kilobytes wide. Quoting only the cheap one - which an earlier
version of this page did - would have been quoting a no-op.

The expensive row is the 0.2.0 release itself, all five contracts replaced in
place: [registry](https://stellar.expert/explorer/testnet/tx/132596421f171538bd16f32555be223bdd3d10e5d57d585b669c78a423ca2c60) 4.70 ·
[share-token](https://stellar.expert/explorer/testnet/tx/8d23f668246ac61f0015f596a73919cb1c3ef358aaf60d15224d2a4c9dd199a6) 9.21 ·
[asset-sale](https://stellar.expert/explorer/testnet/tx/9622e63e4dbdaa6fc4cebdcab3c6b95318308f8dacd03b46375ae5655e87e6f5) 7.21 ·
[asset-exchange](https://stellar.expert/explorer/testnet/tx/f837c5dc0871792149e56632b15c285ab9a4b7013fad060be142d66d19e35802) 9.15 ·
[rewards-distributor](https://stellar.expert/explorer/testnet/tx/d5e0a1a10472a23295562fcc17882ef2db4446b5bb19bd45b4f9dcb4828ce9a9) 8.03 XLM,
then [one transaction](https://stellar.expert/explorer/testnet/tx/b4266109cdcf15d24301766d42f6f19aa5f43c8e12b2696d5b3cfba4616d0529)
connecting the token to the distributor. Between one and two dollars to replace
the code of a live contract without moving it or touching its state, and the
state surviving is the part that mattered: every balance, every open order and
every role read back unchanged afterwards.

The 0.2.1 release did the same a day later, on 30 November 2026:
[registry](https://stellar.expert/explorer/testnet/tx/3f3b746dd1ac4cd9dd0e2ad65a1ee0305ff32b265d5756fe0fc8df16ed7137f8) 3.77 ·
[share-token](https://stellar.expert/explorer/testnet/tx/0ec259f6bba9b892e6411be77f4ce5581aa289d7752ecd294681605535ab932c) 7.36 ·
[asset-sale](https://stellar.expert/explorer/testnet/tx/af957ae04b8b3790569d5d5db18069bf67c207b30e92e6da0bfb652f2402b65d) 5.47 ·
[asset-exchange](https://stellar.expert/explorer/testnet/tx/9a9d0160991a72e005a201fe7825aa1a2a0c610ce97b7c8bf162866d9665344b) 7.48 ·
[rewards-distributor](https://stellar.expert/explorer/testnet/tx/23942c93db0d81f11dfc278c3baa6ad8e30a38d411630504ca71f331f1a0b8d1) 6.27 XLM
($0.66 to $1.30). The table above was not re-based on it: its figures and
links are the 0.2.0 run. One warm run of `npm run smoke-buy` against 0.2.1
cost 0.4738252 XLM for the whole lifecycle and 0.1236066 for a purchase
([buy](https://stellar.expert/explorer/testnet/tx/b3c19597aae5edbca81a66329de3acefd0b13e96b575d9fbe1e47edc5f485fbb)),
against 0.4811654 and 0.1255419 before - inside the band measured below, and
we do not read the difference as an effect of the release.

Halting an entire asset costs a hundredth of a cent and one transaction,
because the contracts that stop are not the contract being called.
`npm run compliance-drill` and `npm run governance-drill` produce every row of
that table but the last, which is `npm run upgrade`, and assert every one of
those controls actually blocks what it should and releases it again.

**Multisig is not a cost centre here.** Halting with one hot signature cost
0.0003557 XLM; lifting the halt with two of three cold ones cost 0.0003519 -
the same operation class, and the two-signature transaction came in *lower*
than the one-signature one. A Soroban fee tracks the resources a call touches,
and a second signature is 64 more bytes on an envelope whose cost is already
dominated by the contract invocation. The EVM equivalent is a Safe contract
executing a nested call on the caller's behalf, and that is real extra gas on
every single transaction.

Both sides of the first row are written by the platform, not the investor:
Polygon's `addWhiteList` is called by our backend, and `register_verified` by
the KYC provider's key. Same operation, two chains.

\* The buyback row has no true Polygon counterpart, because our production
contracts have no buyback. The figure quoted there is the closest equivalent
transfer. See [DESIGN-NOTES.md](DESIGN-NOTES.md).

\*\* **Both purchase rows include the income accounting, and most of what they
cost is paid once.** The share token reports every movement of shares to the
rewards distributor, so a buyer is on its books from the transfer itself and
never has a second transaction to send. For a wallet buying for the first time
that means creating its ledger entries - a balance in the token, a position in
the distributor - and paying their rent up front. That is why `buy` costs sixty
times what `sell` does in the same run: the sale back touches entries that
already exist. We have not measured the split entry by entry; the two figures
side by side are the evidence.

These figures are higher than the ones this page carried for the 0.1.0 build
(a purchase was 0.0699 XLM, the whole lifecycle 0.258). Two things changed at
once - the contracts, which now do the accounting on every movement, and the
network, which moved from protocol 27 to 30 - and we did not measure them
apart, so we do not attribute the difference to either.

Every Stellar figure is a transaction you can open. All eight come from the same
warm run, so a figure and the link under it describe the same ledger:
[register_verified](https://stellar.expert/explorer/testnet/tx/7901b20e5d79b268f3f47691130261349141ac780f25fe842ead340a65d87116) ·
[buy](https://stellar.expert/explorer/testnet/tx/ee7bc5f27d6d8994999bd8f71f77661565550609b7f10db0d402dd521acc2981) ·
[sell](https://stellar.expert/explorer/testnet/tx/21482f99a1780a146a4a0ebf8df8dc49928d7c586148ed3a72003ea26a94e002) ·
[add_order](https://stellar.expert/explorer/testnet/tx/aafe81e1fad73dcd5a672a1b04ba9e5d939c96773b8f7f3fdfd6f4a54d067ec7) ·
[swap_order](https://stellar.expert/explorer/testnet/tx/ee744c54a7cce3494ad2981c63e9a79697264e34f9847fe1826fe13e5301b0b9) ·
[close_order](https://stellar.expert/explorer/testnet/tx/6417c16375e3685c5017d571755249638823216ab4ca9db4b067f0cbd8e9474a) ·
[claim](https://stellar.expert/explorer/testnet/tx/2028dacf8a3e494e0614e215ac976ae84d4c6b3fe59b3a3a82f6b9e1b6ef1561) ·
[deposit](https://stellar.expert/explorer/testnet/tx/7b8c7d0914b0647f8cf855fc25b792d3f6121261a15d7f82f6bd5d907b65cc55).

`npm run smoke-buy` reproduces the whole sequence from a fresh wallet and prints
this table from its own transactions.

The Polygon side is public too — the five asset contracts the measurement is
taken from:
[Layan Green Park L-111](https://polygonscan.com/address/0x3f110f6b66d8d966a3a695e24e3942789a590389) ·
[Layan Verde B2 304](https://polygonscan.com/address/0xb208912ddf8fbd72dc23b514033b02a34bfcfd27) ·
[B2 308](https://polygonscan.com/address/0xe37e45d1ff7b0c4dc85d55fc8e4b8f2234b4e194) ·
[B9 305](https://polygonscan.com/address/0x8aa32bc604bfe28f2396ef36ad2c6f3859885446) ·
[B3 210](https://polygonscan.com/address/0xFAAd588fC451D7B366c1AB317E7911fa91c7ed9F).

Each of those has a whitelist and an exchange contract beside it, and the
measurement reads all three per asset — fifteen contracts, because the
operations being compared do not all live in the same one.

## The honest reading

**At these prices Stellar is not cheaper per transaction.** A first purchase
costs about 7x what it does on Polygon, listing an order about 10x, claiming
income about 3x. Only the calls that touch existing state are cheaper: selling
back, cancelling, and above all distributing a round. Anyone selling Soroban
purely on per-transaction price is comparing against a different week's gas
market. What the move actually buys is elsewhere.

### Fee predictability

Across those 2,285 transactions the gas price ranged from 25 to 7,122 gwei: p10
45, median 251, p90 655. The *same* operation therefore cost between $0.0001 and
$0.0291 depending on when it landed.

| Operation | n | min | median | max | spread |
| --- | ---: | ---: | ---: | ---: | ---: |
| `addWhiteList` | 269 | $0.0001 | $0.0004 | $0.0260 | **294x** |
| `addOrder` | 30 | $0.0005 | $0.0021 | $0.0985 | **212x** |
| `approve` | 23 | $0.0001 | $0.0005 | $0.0109 | 151x |
| `sendTokens` | 281 | $0.0002 | $0.0026 | $0.0291 | **140x** |
| `claimRewards` | 1081 | $0.0002 | $0.0022 | $0.0226 | 136x |
| `addRewardsGroup` | 189 | $0.0007 | $0.0093 | $0.0777 | 111x |
| `swapOrder` | 22 | $0.0003 | $0.0039 | $0.0153 | 46x |
| `closeOrder` | 18 | $0.0002 | $0.0016 | $0.0052 | 31x |

`sendTokens` is the buy, and it is the row worth pausing on: the operation an
investor performs most visibly cost anywhere between a fiftieth of a cent and
three cents for exactly the same work, decided by nothing the investor did.

A Soroban fee is a function of the resource footprint the transaction actually
touches: CPU instructions, ledger entries read and written, their sizes, and
rent for the TTL extension. Congestion does not enter into it, and simulation
returns the number before the investor signs.

That is not the same as "always identical", and the honest measurement says so.
Two consecutive warm runs of the full lifecycle cost **0.4814804 and 0.4811654
XLM** - a difference of **3150 stroops out of 4.8 million, or 0.07%**. Per
operation:

| Operation | warm run 1 | warm run 2 | difference |
| --- | ---: | ---: | ---: |
| `sell` | 0.0020220 | 0.0020220 | **identical** |
| `deposit` | 0.0009135 | 0.0009135 | **identical** |
| `register_verified` | 0.0339346 | 0.0339346 | **identical** |
| `swap_order` | 0.1257751 | 0.1257751 | **identical** |
| `close_order` | 0.0019883 | 0.0019883 | **identical** |
| `register` | 0.0339307 | 0.0338967 | 340 stroops |
| `claim` | 0.0379334 | 0.0378964 | 370 stroops |
| `add_order` | 0.1193159 | 0.1191969 | 1190 stroops |
| `buy` | 0.1256669 | 0.1255419 | 1250 stroops |

Five of the nine are bit-identical. The rest move by hundreds of stroops, the
residue of ledger entries whose size shifts as the data in them changes: how
many ids the open-order vector holds that minute, how wide a balance has grown.

Against **31x to 294x** for the same operations on Polygon, driven by nothing
about the operation at all.

#### The one thing that does move the total, and it is not congestion

The first run after the 0.2.0 upgrade, with the deployment idle for eight weeks
before it, cost **0.8270658 XLM** - well above the warm figure. It is worth
being precise about why, because a reviewer who runs `npm run smoke-buy` once,
after a gap, will see a number like that and reasonably suspect the table
oversells.

Soroban charges rent when a call extends a ledger entry's time to live, and the
charge scales with how many ledgers are being added. An entry touched recently
needs nothing; the same entry after weeks of no activity has drifted towards
expiry and the extension back to full TTL costs proportionally more. So the
premium is paid by whichever calls reach each entry *first* - later calls find
them already refreshed and pay nothing for it.

| Operation | first run after the gap | next run |
| --- | ---: | ---: |
| `buy` | 0.2798187 | 0.1256669 |
| `add_order` | 0.2734677 | 0.1193159 |
| `sell` | 0.0205833 | 0.0020220 |
| `deposit` | 0.0194748 | 0.0009135 |
| `claim` | 0.0379334 | 0.0379334 |
| `swap_order` | 0.1259003 | 0.1257751 |
| `close_order` | 0.0019883 | 0.0019883 |
| **total** | **0.8270658** | **0.4814804** |

The totals are of the whole run, which also admits its two buyers. Those two
calls, `register` and `register_verified`, are not rows above; they make up the
rest of each total, 0.0678993 XLM together on the first run and 0.0678653 on
the next.

The second run is straight back in the band. Since 0.2.0 the contracts top an
entry up only once it has run down by a day, so within a day of activity the
calls after the first pay no rent at all.

Rent is also the one component a platform can plan for: it is a function of how
much state the asset keeps and how often it is touched, both of which the issuer
chooses. Gas priced by whoever else is bidding for the same block is not.

For a platform that has to quote an investor a total cost before they sign,
that difference is a product problem rather than an accounting one. And the
number simulation returns before the signature is the number charged, so the
quote does not have to be an estimate in the first place.

### Income distribution stops scaling with holder count

On Polygon, paying out a round means pushing to every holder in batches: 189
`addRewardsGroup` transactions across five assets in this window, and the
largest single batch consumed **1,595,393 gas**. That number grows with the
holder list. Those 189 transactions cost **31.26 POL** between them, a third of
the 95.47 POL every one of the 2,285 transactions cost in total — for an
operation that on Soroban is one call at a fixed price.

The Soroban design flips it. The issuer calls `deposit` once (0.0009 XLM, one
transaction), the contract records income per share, and each holder pays their
own `claim`. The issuer's cost is identical whether the asset has 20 holders or
20,000, because `deposit` writes one number and never walks the list.

The honest counterpart: **batching does much less on Soroban than on an EVM
chain**, and the registry's `register_verified_batch` shows why. Admitting one
investor cost 0.0234 XLM and admitting a hundred in one transaction 0.0203 per
investor, measured on the 0.1.0 build. About 13%, not an order of magnitude, because what is being paid
for is a ledger write per address and only the base fee amortizes. That is the
same fact from the other side: a fee that tracks the resources touched does not
reward packing work into fewer transactions, which is exactly why the reward
distribution had to stop walking the holder list rather than walk it in bigger
steps.

### One signature instead of two

ERC-20's `approve` plus call means the investor confirms two wallet prompts,
pays two fees, and can strand an allowance in between. Soroban's `require_auth`
authorizes the exact sub-invocation inside the same transaction, so buying is
one prompt that either fully succeeds or fully reverts. Three of the eight flows
above lose a signature this way.

### No second asset to acquire first

A Polygon investor needs POL for gas *and* USDT to invest. On Stellar, fees are
paid in XLM, the same asset used for the purchase. And when we would rather the
investor pay nothing at all, Stellar has fee sponsorship as a protocol
primitive: a fee-bump transaction lets the platform's account cover an
investor's fee with no relayer, no paymaster contract and no meta-transaction
scheme.

### Standards instead of bespoke integrations

SEP-12 for KYC data exchange with a licensed provider, SEP-24 and SEP-6 for
fiat on and off ramps, SEP-41 for the token interface, and a built-in DEX with
path payments so an investor can arrive holding something else. On the Polygon
deployment each of these is a partner integration we build and maintain
ourselves.

### Finality you can put in the UI

A ledger closes about every five seconds and a transaction is final when it
closes. There is no reorg window to wait out before telling an investor they own
something.
