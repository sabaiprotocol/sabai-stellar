# Who controls this asset

There are four keys, and no key can do the job of another key.
`npm run governance-drill` checks the core of this page on-chain, against the
live testnet deployment, in about a minute:

- the network refuses one admin signature with `txBadAuth`, and two signatures
  go through;
- `transfer_admin` names a successor and leaves the admin unchanged, and
  `cancel_transfer_admin` withdraws the offer;
- the operator can halt the deployment and cannot lift the halt, and the admin
  quorum can lift it;
- the operator cannot reprice, promote itself, withdraw from the buyback pool or
  withdraw unsold inventory;
- the operator can close the sale and cannot open it again, and the admin quorum
  can open it;
- the contracts refuse a second issuance, also with the signatures of the
  quorum;
- a stranger cannot halt anything;
- the network refuses `upgrade` with one signature and accepts it with two.
  After that, the roles, provider and participant list of the registry read back
  unchanged.

The drill does not check two things. It never calls `accept_admin`, because that
call needs the key of the successor. Its `upgrade` points the registry at the
wasm hash that the registry already runs, and does not install different code
(see [Replacing the code](#replacing-the-code)). `npm run compliance-drill`
exercises the powers of the KYC provider. This drill does not.

## The roles

| Role | What it is | What it can do | What it cannot |
| --- | --- | --- | --- |
| **Admin** | A Stellar account with 3 signers, medium threshold 2, master key weight 0 | Issue shares, confiscate them, reprice the sale, withdraw funds, admit protocol contracts, rotate the KYC provider, lift a halt, replace the code, hand the role on | Admit an investor |
| **Operator** | One ordinary key | Halt the deployment, close either market, force-cancel an order, distribute a rent round | Move a share, change a price, withdraw anything, lift a halt, open a market again, promote itself |
| **KYC provider** | One key, usually the key of the licensed provider | Admit, suspend and revoke investors | Everything else, including the suspension of a protocol contract |
| **Treasury** | Custody | Hold the issuance, fund the sale with a tranche | Issue. It is the fixed destination of a forced revocation and does not choose that destination |

The deployer key appears in the scripts but holds no role. It uploads the wasm
and pays the deploy fees. The commission of the platform goes to its account.

The contracts enforce these roles. The question of who must *hold* them is a
corporate question. The legal pack answers it in
[08-OPERATING-POLICY.md](legal/08-OPERATING-POLICY.md) §3. Three people in
deliberately different positions hold the three admin signers:

- a director of the manager of the issuing company;
- the engineering lead of the platform;
- an independent custodian who signs only on written instruction.

They use hardware signers in separate locations. The operator is a hot key that
rotates with the on-call duty. The split has a meaning only if no two of the
three people answer to the same person. That is a policy that the contracts
cannot check.

## Why the admin is an account and not a contract

On most chains, "2-of-3 multisig" means that you deploy a Safe and audit it. On
Stellar, it is a property of an ordinary account. The account has a signer list
and three thresholds. The network checks them on every transaction that the
account sources.

Thus this deployment has no extra contract and nothing else to audit. Any
explorer shows the signer set:

```
thresholds  low 2 / med 2 / high 3
signer  G…76TFG  weight 1
signer  G…YBMFJ  weight 1
signer  G…3ZX57  weight 1
master  G…43B4D  weight 0
```

The weight 0 of the master key is the important part. Without it, the account
would still accept one signature from the key that created it. The multisig
arrangement would then give no protection.

`high 3` applies to a change of the signer set, so that change needs all three
signatures. Thus the loss of one key freezes the signer list. It does not freeze
the asset, because two of three signers can still authorize `transfer_admin`.
The two-step handover exists for exactly this migration to a new multisig
account.

## The asymmetry: stopping is cheap, starting is not

The operator can call `pause`. Only the admin can call `resume`.

A halt of an asset that is in fact correct costs an hour of downtime. A start of
an asset that is not correct can cost an investor their money. Also, a person who
is awake at 3am is likely to make that decision. Thus the low-cost direction
needs one hot signature. The high-cost direction needs two of three cold
signatures.

A stolen operator key can stop this deployment. It cannot start the deployment
again, and it cannot take anything while the deployment is stopped.

![The operator console](screenshots/07-admin.webp)

The `/admin` page of the dApp offers only these functions: the halt, the two
market switches, a forced cancel, a rent deposit and the buyback top-up. It has
no Resume button, because a browser wallet holds one signature.

## What each entrypoint answers to

| Contract | Admin only | Admin or operator |
| --- | --- | --- |
| compliance-registry | `resume`, `set_participant`, `set_kyc_provider` | `pause` |
| share-token | `mint`, `revoke_shares`, `set_terms`, `set_rewards_hook` *(once)* | — |
| asset-sale | `set_price`, `withdraw_buyback`, `withdraw_shares`, `set_available(true)` | `set_available(false)` |
| asset-exchange | `set_available(true)` | `set_available(false)`, `close_order_by` |
| rewards-distributor | — | `deposit` |
| all five | `upgrade`, `set_operator`, `transfer_admin`, `cancel_transfer_admin` | — |

Three powers of the operator seem to move value, but they do not:

- `deposit` moves money **into** the reward pool. That contract has no
  entrypoint that sends the money anywhere, except to a holder who claims their
  own share.
- `close_order_by` returns escrowed shares to their seller and can send them
  nowhere else. The registry can refuse to let the seller receive shares. The
  order then still leaves the book, and the contract holds the shares in the name
  of the seller until the seller calls `withdraw_held`.
- `set_available(false)` stops trade, and the operator cannot start trade again.
  To open a market needs the admin quorum, the same as to lift a halt. `sell`
  and `close_order` stay open in both cases, so a closed market never traps a
  holder who wants to exit. The deployment-wide halt is a different switch. The
  sale back and the refund of a cancelled order both move shares through the
  registry check. Thus both stop during a halt, and they also stop for a holder
  who is frozen or revoked.

`set_price` is not on that list, although it looks routine. With a price of one
stroop, the first person who sees it can take all the inventory. Thus a stolen
hot key would have the value of the whole tranche.

## Handing the admin role on

The handover has two steps. `transfer_admin(new)` names a successor. That
successor signs `accept_admin()`. Until the second call, the old admin is still
the admin, and `cancel_transfer_admin` withdraws the offer.

A one-step setter would give the asset to any address that a person typed. Here,
that address is a multisig account of 56 characters that nobody reads twice. The
two-step version cannot give the role to an address that did not sign for it.

Each contract stores its own roles, so a handover needs five transactions.
`npm run admin -- transfer-admin G…` sends the change to all five contracts and
does not leave four of them behind. If one of the five fails, the command shows
which contracts have the change and which do not. A second run skips the
contracts that already have the change. `set-operator` and `cancel-transfer`
operate in the same way. The successor then calls `accept_admin` on each of the
five contracts.

## Replacing the code

`upgrade(new_wasm_hash)` points a contract at wasm that is already installed on
the network. Only the admin can call it, so it needs two of three signatures.
The call does not change storage. If an upgrade changes the shape of the stored
data, a later call must migrate the data.

The drill does not only describe who can reach that entrypoint. It proves it.
The network refuses one signature and accepts two. After the call, the roles,
provider and participant list of the registry all read back unchanged. To do
this, the drill points the registry at the wasm hash that it already runs. The
drill stops if the deployment record and the ledger disagree about that hash. It
does not install different code.

`npm run upgrade` replaces the code. It uploads the new build, sends `upgrade`
with the quorum and records the new hash, contract by contract. The 0.2.0 and
0.2.1 releases each replaced all five contracts in that way.
[WHY-STELLAR.md](WHY-STELLAR.md) gives the transactions and their cost.

The *contract* requires two signatures. The legal pack also requires these
items, all before the quorum signs:

- an independent audit of the new code;
- a notice to holders that names the hash to be adopted;
- a corporate approval in the minutes.

See [operating agreement](legal/04-OPERATING-AGREEMENT.md) §7.4 and
[operating policy](legal/08-OPERATING-POLICY.md) §4. That clause also states the
consequence plainly, and it is important to repeat it here. Every restriction on
the manager applies because the deployed code applies it. Thus the power to
replace the code is above all of those restrictions. The quorum, the audit and
the notice are the protection. The contract does not protect itself from its own
admin.

**What production adds and this does not: a timelock.** The obvious next step is
propose → wait N ledgers → apply. Holders could then see a code change before it
takes effect, and they could exit first. This deployment does not have a
timelock, and the reason is as follows. A timelock justifies its complexity only
if the delay cannot be changed at will. If an admin can set the delay to zero,
the timelock has no meaning. A correct design also puts a timelock on the setter
of the delay. That is a governance design and needs more than an afternoon of
work. Also, a demo that needs 48 hours to complete is not a demo. Today the
deployment enforces the multisig and the two-step handover.

## What is still a single point of failure

- **The KYC provider is one key.** In production, the key belongs to the
  licensed provider. It should be their multisig, for exactly the reasons above.
- **The treasury is one key.** In the steady state, it holds no shares. The
  contract mints the issuance to the treasury. The deploy then moves all of it
  into the sale contract in a second transaction that the treasury signs. But
  the treasury is the destination of every forced revocation, so it should also
  be a multisig.
- **All the keys are in one `.env` on one machine.** That is the demo part of
  this setup. It is also the exact difference between this setup and
  [08-OPERATING-POLICY.md](legal/08-OPERATING-POLICY.md) §3. A real 2-of-3 needs
  two people, two machines, and transaction XDR that moves between them. The
  contracts cannot see the difference. The operational practice makes the 2-of-3
  real.
- **Nothing here produces the second record.** The policy requires two records
  of every privileged action. The first is the on-chain event, which the
  contracts already publish. The second is a corporate record that names the
  authority for the action. Examples are a pricing memo for a new price, or a
  court order or probate grant for a forced transfer. The first record is
  automatic. The second record is manual paperwork.
- **No hardware signers.** The setup uses Varial (Freighter) and a file. Ledger support
  is a wallet question, not a contract question.

## Reproducing all of it

```bash
cd scripts
npm run setup-multisig    # builds the account: 3 signers, med 2, master 0
npm run deploy            # every admin call in it is a 2-of-3 transaction
npm run governance-drill  # the checks listed at the top, against the live deployment
```

The output of the drill names each property when the drill proves it. If a
property does not hold, the drill fails with a clear message and does not skip
the check. See also [KYC.md](KYC.md) for the separate powers of the provider.
[LEGAL-STRUCTURE.md](LEGAL-STRUCTURE.md) explains what the admin role would mean
when a real entity supports the shares. The documents in
[docs/legal/](legal/) assign a person and a duty to each of these keys.
