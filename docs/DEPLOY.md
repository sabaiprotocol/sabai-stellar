# Hosting the dApp

The five contracts are already on testnet and this page has nothing to do with
them — `npm run deploy`, run in `scripts/`, is what puts contracts on the
ledger. What follows is only about serving `web/`, the front end that talks to
them.

The app has no backend. It reads contract state over public Soroban RPC and the
wallet's XLM balance from Horizon, and every signature happens inside Freighter,
so there is no server-side secret to leak and nothing to protect beyond the
build itself.

The live deployment is **<https://sabai-stellar.vercel.app>**, built from `main`
on every push.

## The one thing that makes this non-obvious

`web/` is an npm workspace, not a standalone app, and it reaches outside its own
directory twice:

| What reaches out | Where it goes |
| --- | --- |
| [`web/src/config/deployment.ts`](../web/src/config/deployment.ts), the one module that imports the deployment record | `deployments/testnet.json` at the repository root — the contract addresses, the recorded wasm hashes and protocol, and the asset's figures as deployed |
| `@sabai/bindings-*`, `@sabai/chain` and `@sabai/soroban` dependencies | `packages/bindings/*`, `packages/chain` and `packages/soroban`, resolved from the repository root |

The hash of the anchored legal documents is not read from that file: the app
reads it live, from `share_token.terms()`.

So a host that copies only `web/` into the build container will fail at module
resolution. The whole repository has to be present, with the build run from
`web/`. Everything below is that one requirement, spelled out per host.

## Vercel

[`web/vercel.json`](../web/vercel.json) pins the framework, the build command
and the output directory. The rest are project-level settings that Vercel keeps
in its dashboard rather than in the repository, so they have to be set once at
import:

| Setting | Value | Why |
| --- | --- | --- |
| Root Directory | `web` | Where the Next.js app lives |
| Include files outside of the Root Directory | on | The two reach-outs above. Off, the build fails on `deployments/testnet.json` |
| Node.js Version | 24.x | Matches `engines.node` in the root `package.json` |

Import at [vercel.com/new](https://vercel.com/new). The repository sits in the
`sabaiprotocol` organization, so the Vercel GitHub App has to be installed on
that organization before it appears in the list — *Adjust GitHub App
Permissions* if it does not.

Node 24 is what the repository declares and what the build is verified against.
If the dashboard does not offer 24.x, 22.x builds the front end too; the 24.18
floor comes from the deploy tooling in `scripts/`, not from Next.js.

## Environment

Two variables, both optional and both read when the app is built:

```ini
NEXT_PUBLIC_BASE_URL = https://sabai-stellar.vercel.app     # no trailing slash
NEXT_PUBLIC_STELLAR_NETWORK = testnet                       # the default
```

`NEXT_PUBLIC_STELLAR_NETWORK` picks the network profile and the deployment
record. Only `testnet` has both today; any other name stops the build.

`NEXT_PUBLIC_BASE_URL` is the `metadataBase` in [`web/src/app/layout.tsx`](../web/src/app/layout.tsx),
which turns the Open Graph and Twitter card image paths into absolute URLs.
Unset, it falls back to `http://localhost:3030` and the only symptom is a broken
preview image when the link is pasted into a chat. Set it after the first deploy,
once the domain is known, and redeploy.

Nothing else is read from the environment. The contract addresses and the wasm
hashes come from `deployments/testnet.json`, which is committed on purpose:
everything in it is public on the ledger anyway, and a reviewer checking the app
against the chain should not have to be told the addresses out of band. The
document anchor is not in that file; the app reads it from the share token.

Never set `DEPLOYER_SECRET`, `TREASURY_SECRET` or any other key from `.env` as a
hosting environment variable. The front end has no code path that would read one.

## Somewhere other than Vercel

`next build` prerenders all seven routes and the app has no server-rendered data,
but it is still a standard Next.js build rather than a plain folder of files. Any
host that can run the repository's install from the root and then `next start`
from `web/` will serve it.

A static export (`output: 'export'`) is not a drop-in alternative.
[`web/next.config.ts`](../web/next.config.ts) sets the security headers — the
Content-Security-Policy among them — through `headers()`, which a static export
does not serve. A host fed `web/out/` would have to set every one of those
headers itself, from [`web/src/config/security.ts`](../web/src/config/security.ts).

```bash
npm install                 # from the repository root, links the workspaces
npm run build --workspace web
npm run start --workspace web   # port 3030
```

CI already runs this build on every push, so a red deployment that is green in
[`.github/workflows/`](../.github/workflows/) is a hosting configuration problem
rather than a code problem — and in this repository it is almost always the
Root Directory pair above.
