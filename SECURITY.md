# Security policy

## What this repository is

A proof of concept of fractional real-world-asset ownership on Stellar,
deployed to **testnet only**. The asset is a specimen, no offering is being
made, and nothing here holds real value.

**The Soroban contracts have not been audited.** They are tested - unit tests
in `contracts/`, and the compliance and governance drills in `scripts/` that
exercise the controls on-chain - but tests are not an audit. Do not deploy
them to mainnet, or to anything that holds value, as they stand.

## Reporting a vulnerability

Write to **[security@sabaiprotocol.com](mailto:security@sabaiprotocol.com)**. Please do not open a public issue, a
pull request or a discussion for it: a public report of a working attack is a
how-to for everyone who reads it before the fix.

Useful to include:

- the component and the commit (`git rev-parse HEAD`) or the deployment
  (`deployments/testnet.json`);
- what an attacker can do, and what they need to do it - which key, which
  role, which state;
- steps or a test that reproduces it, and for anything shown on testnet the
  transaction hashes.

Never send a secret key, a `.env` or a seed phrase, yours or anyone else's.

## What to expect

| | |
| --- | --- |
| Acknowledgement | within 3 working days |
| First assessment - confirmed or not, and how severe | within 10 working days |
| Fix | depends on severity; you are kept informed until it is resolved |

Reports are credited in the commit that fixes them and in `CHANGELOG.md`,
unless you ask not to be.

Testing on testnet is welcome. Where you can, test against a deployment of
your own (`npm run setup-multisig && npm run deploy` in `scripts/`, see the
README) rather than the public demo, and do not leave the demo halted or
drained for the next visitor.

## Scope

In scope:

- the contracts in `contracts/` - `compliance-registry`, `share-token`,
  `asset-sale`, `asset-exchange`, `rewards-distributor` and the shared
  `sabai-access` crate (`contracts/access`);
- the instances deployed on testnet listed in `deployments/testnet.json`;
- the operational scripts in `scripts/`, in particular anything that would
  expose a key, sign something other than what is printed, or record a
  deployment that does not match the chain;
- the dApp in `web/`;
- the CI workflows in `.github/`.

Out of scope:

- Stellar, Soroban, the Stellar SDK and CLI, Freighter and other third-party
  software - report those to their maintainers;
- denial of service against public testnet infrastructure, or anything that
  depends on it: testnet is reset periodically and friendbot is rate-limited
  by design;
- the absence of an audit, and findings that need a compromised admin quorum,
  operator or KYC-provider key - those keys are trusted by design (see
  `docs/GOVERNANCE.md`), and what each of them can and cannot do is part of
  the scope above;
- social engineering, and the physical security of anyone's machine.

## Supported versions

Only the latest commit on `main` and the deployment it records. There are no
maintained releases to backport fixes to.
