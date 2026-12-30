# Contributing

Issues and pull requests are welcome. Do not open an issue for a security
problem. See [SECURITY.md](SECURITY.md) and report the problem privately.

## Prerequisites

| Tool | Version | Notes |
| --- | --- | --- |
| Node | 24 (24.18 or later) | `engines` in `package.json` |
| Rust | 1.100.1, `wasm32v1-none` target | pinned by `contracts/rust-toolchain.toml`; `cd contracts && rustup toolchain install` installs it |
| Stellar CLI | 30.0.1 | `cargo install --locked stellar-cli@30.0.1`, or the release binary |
| PostgreSQL | 18 | only for the integration tests of `services/platform` |
| Varial (Freighter) | current | only to use the dApp on testnet |

The versions are exact on purpose. The wasm output of a contract depends on the
compiler and the CLI. `npm run verify-wasm` compares hashes to prove that the
code on testnet is this source. This proof works only if everyone builds with the
same tools. CI installs the same Rust from `rust-toolchain.toml`. It installs the
same CLI, checksum-verified, from `.github/actions/contract-toolchain`.

```bash
npm ci
```

## Build, test, lint

Contracts:

```bash
npm run build:contracts            # testnet set: every contract, the registry with `demo`
npm run build:contracts:mainnet    # mainnet set: no `demo` feature
npm run test:contracts             # cargo test, then the registry again with `demo`
cd contracts
cargo fmt --all --check
cargo clippy --all-targets --locked -- -D warnings
```

The registry's `demo` feature adds the self-service `register` function. The
public testnet demo relies on it. This feature must never reach a mainnet build.
CI builds both sets and checks the registry interface of each.

TypeScript:

```bash
npx biome ci .                                 # lint and format check; npm run lint:fix fixes
npm run typecheck --workspace packages/chain
npm run typecheck --workspace packages/soroban
npm run typecheck --workspace scripts
npm run typecheck --workspace services/platform
npx tsc --noEmit --project web/tsconfig.json
npm test                                       # unit tests, offline
npm run build --workspace web
```

`npm test` needs no key and no network. Some scripts do use testnet: `deploy`,
`upgrade`, `admin`, `seed-demo`, `smoke-buy`, the drills and the other scripts in
the README. These scripts read keys from `.env` (start from `.env.example`). A
person runs them by hand. CI never runs them.

### The platform service

The integration tests need a PostgreSQL database. They delete all its rows. Thus
they refuse a database whose name does not end in `_int`.

```bash
createdb sabai_stellar_int
INT_DATABASE_URL=postgresql://user:password@localhost:5432/sabai_stellar_int \
  npm run test:int --workspace services/platform
npm run build --workspace services/platform
```

- After a change of `contract.prisma`, run `npm run contract` and then
  `npm run migration -- --name <name>` in `services/platform`. Commit the results.
  Do not edit a migration that is in `main`.
- After a change of the API, run `npm run openapi` there. Commit
  `docs/openapi.json` and `docs/platform-api.ts`. A test fails if they are old.
- After a new event in a contract, regenerate the bindings. The service takes the
  names and the fields of the events from them.

### Contract bindings

The TypeScript clients in `packages/bindings/` are generated from the contracts.
They are committed, `dist/` included, so the dApp builds without Rust. After any
change to the interface of a contract, run this command:

```bash
npm run bindings --workspace scripts
```

Commit `src/` and `dist/` together. CI rebuilds `dist/`. CI fails if the result
differs from the committed files.

## Commits

- Make one coherent change in each commit.
- Write the subject as `type: summary` or `type(scope): summary`. Use lower case,
  the imperative and no full stop, for example
  `fix(token): refuse a zero-amount burn`. The types are `feat`, `fix`,
  `refactor`, `test`, `docs`, `ci` and `chore`.
- In the body, write why the change is needed. Also write anything that a
  reviewer cannot learn from the diff.
- Never commit `.env`, `deployments/demo-wallets.json` or any key.

Editors read the formatting rules from [`.editorconfig`](.editorconfig). Biome is
the authority for TypeScript and JSON. `rustfmt` is the authority for Rust.

## Contract changes

A change under `contracts/` also needs these items:

- **tests** for the new behaviour and for its failure paths. Test each error that
  a caller can get, by its code.
- **an entry in `CHANGELOG.md`**.
- **regenerated bindings**, if the interface changed (see above).
- **a note on storage**, if the stored data changes shape. `npm run upgrade`
  replaces the code and does not change storage. State what migrates the data, or
  why no migration is necessary.

Any change to contract code changes its wasm hash. The daily
`verify deployment` workflow reports the difference. It does so until testnet
runs the new build and `deployments/testnet.json` records it. This is
intentional.

## Pull requests

Fill in the template. The `ci` workflow must pass. The `advisories` workflow
separately reports known vulnerabilities in dependencies. The owners in
[`.github/CODEOWNERS`](.github/CODEOWNERS) review every change.

## License

Contributions are accepted under the [MIT license](LICENSE). Add your name to
[CONTRIBUTORS.md](CONTRIBUTORS.md) with your first commit.
