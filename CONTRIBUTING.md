# Contributing

Issues and pull requests are welcome. A security problem is not an issue:
see [SECURITY.md](SECURITY.md) and report it privately.

## Prerequisites

| Tool | Version | Notes |
| --- | --- | --- |
| Node | 24 (24.18 or later) | `engines` in `package.json` |
| Rust | 1.100.1, `wasm32v1-none` target | pinned by `contracts/rust-toolchain.toml`; `cd contracts && rustup toolchain install` installs it |
| Stellar CLI | 30.0.1 | `cargo install --locked stellar-cli@30.0.1`, or the release binary |
| Freighter | current | only to use the dApp on testnet |

The versions are exact on purpose. The wasm a contract compiles to depends on
the compiler and the CLI, and `npm run verify-wasm` proves that what runs on
testnet is this source by comparing hashes - which only works if everyone
builds with the same tools. CI installs the same Rust from
`rust-toolchain.toml` and the same CLI, checksum-verified, from
`.github/actions/contract-toolchain`.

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

The registry's `demo` feature adds the self-service `register` that the
public testnet demo relies on. It must never reach a mainnet build; CI builds
both sets and checks the registry interface of each.

TypeScript:

```bash
npx biome ci .                                 # lint and format check; npm run lint:fix fixes
npm run typecheck --workspace packages/chain
npm run typecheck --workspace packages/soroban
npm run typecheck --workspace scripts
npx tsc --noEmit --project web/tsconfig.json
npm test                                       # unit tests, offline
npm run build --workspace web
```

`npm test` needs no key and no network. The scripts that do touch testnet -
`deploy`, `upgrade`, `admin`, `seed-demo`, `smoke-buy`, the drills and the rest
listed in the README - read keys from `.env` (start from `.env.example`) and
are run by hand, never by CI.

### Contract bindings

The TypeScript clients in `packages/bindings/` are generated from the
contracts and committed, `dist/` included, so the dApp builds without Rust.
After any change to a contract's interface:

```bash
npm run bindings --workspace scripts
```

and commit `src/` and `dist/` together. CI rebuilds `dist/` and fails if it
differs from what is committed.

## Commits

- One coherent change per commit.
- Subject: `type: summary` or `type(scope): summary`, lower case, imperative,
  no full stop - for example `fix(token): refuse a zero-amount burn`. Types:
  `feat`, `fix`, `refactor`, `test`, `docs`, `ci`, `chore`.
- Body: why the change is needed, and anything a reviewer could not tell
  from the diff.
- Never commit `.env`, `deployments/demo-wallets.json` or any key.

Editors pick up formatting from [`.editorconfig`](.editorconfig); Biome is the
authority for TypeScript and JSON, `rustfmt` for Rust.

## Contract changes

A change under `contracts/` also needs:

- **tests**, for the new behaviour and for its failure paths - each error a
  caller can hit, by its code;
- **an entry in `CHANGELOG.md`**;
- **regenerated bindings**, if the interface changed (see above);
- **a note on storage**, if the stored data changes shape: `npm run upgrade`
  swaps the code and leaves storage as it is, so say what migrates it, or why
  nothing has to.

Any change to contract code changes its wasm hash. Until testnet runs the new
build and `deployments/testnet.json` records it, the daily
`verify deployment` workflow reports the difference - that is intended.

## Pull requests

Fill in the template. The `ci` workflow has to pass; `advisories` reports
known vulnerabilities in dependencies separately. Every change is reviewed by
the owners in [`.github/CODEOWNERS`](.github/CODEOWNERS).

## License

Contributions are accepted under the [MIT license](LICENSE). Add yourself to
[CONTRIBUTORS.md](CONTRIBUTORS.md) with your first commit.
