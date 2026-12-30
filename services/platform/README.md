# The platform service

A copy of the events of the five Sabai contracts, and a read-only API for it.
Public RPC keeps events for about a week. This service keeps them for longer.

The chain is the source of truth. The service holds no key and sends no
transaction. If it stops, the contracts and the app continue to work.

| Process | What it does |
| --- | --- |
| `indexer` | Reads events from Stellar RPC and writes them to PostgreSQL |
| `api` | Reads PostgreSQL and answers HTTP requests. It never writes |

## Run it

You need Node 24.18 or later and PostgreSQL 18.

```bash
npm ci                                  # in the root of the repository
cd services/platform
cp .env.example .env                    # set DATABASE_URL
npm run migrate                         # makes the tables
npm run migrate:verify                  # compares the tables with the code
npm run build
npm run start:indexer                   # in one terminal
npm run start:api                       # in another terminal
curl http://127.0.0.1:3300/v1/status
```

Run it from a full copy of this repository. The packages `@sabai/chain` and
`@sabai/soroban` are TypeScript, and Node runs them only through the workspace
links. A copy of `dist/` alone does not start.

The Prisma CLI is a development package. Only `migrate` and the generators need it.
On a server, run `npm prune --omit=dev` after the build. This removes the CLI and
about 300 packages that the two processes do not use.

The settings are in [.env.example](.env.example).

## The API

| Path | Answer |
| --- | --- |
| `GET /health` | The process is alive. Do not make it public |
| `GET /ready` | 200 if the database answers and the indexer made progress in the last 2 minutes. If not, 503. Do not make it public |
| `GET /v1/status` | The network, the contracts, how far the indexer is, and the missing ledgers |
| `GET /v1/events` | The events, the newest first. Filters: `contract`, `name` |
| `GET /v1/accounts/{address}/events` | The events that name an address in the topics or in the data |

The two lists take `limit` (1 to 200, default 50) and `cursor`. Give the
`nextCursor` of a page as `cursor` to get the next page.

The full description is in [docs/openapi.json](../../docs/openapi.json), and the
TypeScript types are in [docs/platform-api.ts](../../docs/platform-api.ts). Both
are generated: `npm run openapi`.

- An amount is a string in the smallest units, because it can be larger than a
  JavaScript number can hold.
- An event that this version cannot decode has the status `unknown` or `failed`.
  It has its XDR in place of the fields.
- An error is `{ "error": { "code": "...", "message": "..." } }`.

The API has no rate limit of its own. Put it behind a proxy that has one before
you make it public.

The `api` process needs only SELECT. On a server, give it a `DATABASE_URL` with a
database user that has no other right.

## What the service trusts

The service does not trust RPC. It refuses a page that does not agree with the
question: an event of a different contract, an event or a cursor out of the
range, or an answer that is too large. It saves nothing of this page, writes a
warning and tries again. `/ready` then gives 503.

It cannot find an event that RPC left out. Use an RPC provider that you trust.
The amounts in the API are not a proof: the contracts are.

## Missing ledgers

`gaps` in `/v1/status` lists the ledgers whose events the service does not have.

- `rpc_retention`: RPC no longer had these ledgers when the indexer asked. This
  occurs if the indexer did not run for about a week. The deployment record can
  have `startLedger`. If it does not, the first gap has no start.
- `network_reset`: testnet started again from the first ledger. The indexer stops
  and `/ready` gives 503.

## After a testnet reset

1. Deploy the contracts again (`npm run redeploy` in `scripts/`). This writes new
   addresses to `deployments/testnet.json`.
2. Put the new file on the server of the service.

The indexer reads the file again each minute. With new addresses, it starts the
next generation. The events of the old one stay in the database, and the API shows
only the new ones. A page cursor from before the reset gives 400.

If the network did not reset, and the indexer stopped by mistake, RPC gave false
ledgers. Stop the indexer. Set the last ledger that is correct (compare with a
block explorer), and let the indexer read again from there:

```sql
BEGIN;
UPDATE ledger_cursor SET cursor = NULL, last_ledger = 1234567 -- the correct ledger
WHERE deployment_id = (SELECT id FROM deployments WHERE status = 'active');
UPDATE event_gaps SET resolved_at = now()
WHERE reason = 'network_reset' AND resolved_at IS NULL;
COMMIT;
```

An event that is already in the database is not stored a second time. This SQL does
not remove false events. If RPC gave some, delete the rows of `raw_events` after the
correct ledger in the same transaction. The indexer reads the real ones again.

The indexer reads a new deployment record only at its start or after a reset. After
a redeploy without a reset, start it again. Before that, wait until `lag` in
`/v1/status` is 0. The service does not read the old contracts after the restart.

## The code

```
src/apps/        the two processes
src/modules/     deployment, indexer, history, health
src/infra/       the database and Stellar RPC
src/platform/    HTTP: errors, headers, start
src/config/      the settings
migrations/      the changes of the database
openapi/         makes docs/openapi.json and docs/platform-api.ts
```

Only `src/infra/database` and the `*.store.ts` files know the ORM (Prisma 8).
`src/architecture.spec.ts` checks this rule and the other ones.

[CONTRIBUTING.md](../../CONTRIBUTING.md) tells how to run the tests.
