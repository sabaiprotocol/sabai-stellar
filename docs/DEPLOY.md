# Hosting the dApp

The five contracts are already on testnet, and this page is not about them.
`npm run deploy`, run in `scripts/`, puts the contracts on the ledger. This page
is only about how to serve `web/`, the front end that communicates with the
contracts.

The app has no backend. It reads contract state from public Soroban RPC and the
XLM balance of the wallet from Horizon. Every signature is made inside the wallet.
Thus there is no server-side secret that can leak. Only the build itself needs
protection.

The live deployment is **<https://sabai-stellar.vercel.app>**. It is built from
`main` on every push.

## The one thing that makes this non-obvious

`web/` is an npm workspace, not a standalone app. It uses files outside its own
directory in two places:

| What reaches out | Where it goes |
| --- | --- |
| [`web/src/config/deployment.ts`](../web/src/config/deployment.ts), the one module that imports the deployment record | `deployments/testnet.json` at the repository root. It holds the contract addresses, the recorded wasm hashes and protocol, and the asset's figures as deployed |
| `@sabai/bindings-*`, `@sabai/chain` and `@sabai/soroban` dependencies | `packages/bindings/*`, `packages/chain` and `packages/soroban`, resolved from the repository root |

The app does not read the hash of the anchored legal documents from that file.
It reads the hash live, from `share_token.terms()`.

Thus, if a host copies only `web/` into the build container, module resolution
fails. The whole repository must be present, and the build must run from `web/`.
The rest of this page explains how to meet this one requirement on each host.

## Vercel

[`web/vercel.json`](../web/vercel.json) pins the framework, the build command and
the output directory. The other settings are project-level settings. Vercel keeps
them in its dashboard, not in the repository. Set them once at import:

| Setting | Value | Why |
| --- | --- | --- |
| Root Directory | `web` | The Next.js app is in this directory |
| Include files outside of the Root Directory | on | The two outside references above need it. If it is off, the build fails on `deployments/testnet.json` |
| Node.js Version | 24.x | Matches `engines.node` in the root `package.json` |

Import the project at [vercel.com/new](https://vercel.com/new). The repository is
in the `sabaiprotocol` organization. Install the Vercel GitHub App on that
organization, or the repository does not appear in the list. If it does not
appear, use *Adjust GitHub App Permissions*.

The repository declares Node 24, and the build is verified against Node 24. If
the dashboard does not offer 24.x, 22.x also builds the front end. The minimum of
24.18 comes from the deploy tooling in `scripts/`, not from Next.js.

## Environment

There are two variables. Both are optional, and the build reads both:

```ini
NEXT_PUBLIC_BASE_URL = https://sabai-stellar.vercel.app     # no trailing slash
NEXT_PUBLIC_STELLAR_NETWORK = testnet                       # the default
```

`NEXT_PUBLIC_STELLAR_NETWORK` selects the network profile and the deployment
record. Only `testnet` has both today. Any other name stops the build.

`NEXT_PUBLIC_BASE_URL` is the `metadataBase` in [`web/src/app/layout.tsx`](../web/src/app/layout.tsx).
It changes the Open Graph and Twitter card image paths into absolute URLs. If it
is not set, it falls back to `http://localhost:3030`. The only symptom is a
broken preview image when a person pastes the link into a chat. Set the variable
after the first deploy, when you know the domain, and redeploy.

The app reads nothing else from the environment. The contract addresses and the
wasm hashes come from `deployments/testnet.json`. That file is committed on
purpose, because all its contents are public on the ledger. Also, a reviewer who
checks the app against the chain must not need the addresses from another source.
The document anchor is not in that file. The app reads it from the share token.

Never set `DEPLOYER_SECRET`, `TREASURY_SECRET` or any other key from `.env` as a
hosting environment variable. The front end has no code path that reads one.

## Somewhere other than Vercel

`next build` prerenders all seven routes, and the app has no server-rendered
data. But the output is still a standard Next.js build, not a plain folder of
files. Any host can serve it if the host can do these two steps. The host runs
the repository's install from the root, and then `next start` from `web/`.

A static export (`output: 'export'`) is not a drop-in alternative.
[`web/next.config.ts`](../web/next.config.ts) sets the security headers through
`headers()`. The Content-Security-Policy is one of them. A static export does not
serve these headers. A host that serves `web/out/` must set every one of those
headers itself, from [`web/src/config/security.ts`](../web/src/config/security.ts).

```bash
npm install                 # from the repository root, links the workspaces
npm run build --workspace web
npm run start --workspace web   # port 3030
```

CI already runs this build on every push. A deployment can fail while the
[`.github/workflows/`](../.github/workflows/) run is successful. That is a
hosting configuration problem, not a code problem. In this repository, the cause
is almost always the two Root Directory settings above.
