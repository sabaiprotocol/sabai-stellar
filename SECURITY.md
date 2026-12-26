# Security policy

## What this repository is

This repository is a proof of concept of fractional real-world-asset ownership on
Stellar. It is deployed to **testnet only**. The asset is a specimen. No offering
is being made, and nothing here holds real value.

**The Soroban contracts have not been audited.** They are tested with unit tests
in `contracts/`. The compliance and governance drills in `scripts/` also exercise
the controls on-chain. Tests are not an audit. Do not deploy the contracts, as
they are now, to mainnet or to anything that holds value.

## Reporting a vulnerability

Write to **[security@sabaiprotocol.com](mailto:security@sabaiprotocol.com)**.
Please do not open a public issue, a pull request or a discussion about it. A
public report of a working attack gives instructions to everyone who reads it
before the fix.

It is useful to include these items:

- the component and the commit (`git rev-parse HEAD`) or the deployment
  (`deployments/testnet.json`);
- what an attacker can do, and what the attacker needs to do it: which key, which
  role, which state;
- steps or a test that reproduces the problem, and the transaction hashes for
  anything shown on testnet.

Never send a secret key, a `.env` or a seed phrase. This applies to your secrets
and to the secrets of other people.

## What to expect

| | |
| --- | --- |
| Acknowledgement | within 3 working days |
| First assessment: confirmed or not, and how severe | within 10 working days |
| Fix | depends on severity; you are kept informed until it is resolved |

The commit that fixes a problem and `CHANGELOG.md` give credit to the reporter,
unless you ask for no credit.

Testing on testnet is welcome. Where you can, test against your own deployment,
not the public demo (`npm run setup-multisig && npm run deploy` in `scripts/`,
see the README). Do not leave the public demo halted or drained for the next
visitor.

## Scope

In scope:

- the contracts in `contracts/`: `compliance-registry`, `share-token`,
  `asset-sale`, `asset-exchange`, `rewards-distributor` and the shared
  `sabai-access` crate (`contracts/access`);
- the instances deployed on testnet and listed in `deployments/testnet.json`;
- the operational scripts in `scripts/`. This includes, in particular, anything
  that can expose a key or sign something different from the printed data. It
  also includes anything that can record a deployment that does not match the
  chain;
- the dApp in `web/` and the shared code in `packages/`;
- the CI workflows in `.github/`.

Out of scope:

- Stellar, Soroban, the Stellar SDK and CLI, Varial (Freighter) and other
  third-party software. Report problems in them to their maintainers.
- denial of service against public testnet infrastructure, or anything that
  depends on it. Testnet is reset periodically, and friendbot is rate-limited by
  design.
- the absence of an audit.
- findings that need a compromised admin quorum, operator key or KYC-provider
  key. The design trusts those keys (see `docs/GOVERNANCE.md`). What each key can
  and cannot do is part of the scope above.
- social engineering, and the physical security of any person's machine.

## Supported versions

Only the latest commit on `main` and the deployment that it records are
supported. There are no maintained releases to receive backported fixes.
