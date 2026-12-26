## What and why

<!-- Describe what changes and why. Link the issue if there is one. -->

## How it was checked

<!-- List the commands that you ran and what they showed. For anything that
touched testnet, give the script and the transaction or explorer links. -->

- [ ] `npx biome ci .`
- [ ] `npm run typecheck` in `packages/chain`, `packages/soroban` and `scripts`, and `npx tsc --noEmit --project web/tsconfig.json`
- [ ] `npm test`
- [ ] Contracts changed: `npm run test:contracts`, `cargo fmt --all --check`,
      `cargo clippy --all-targets --locked -- -D warnings`

## Contract changes

<!-- Delete this section if you did not change contracts/. -->

- [ ] New behaviour has tests, including the failure paths
- [ ] `CHANGELOG.md` has an entry
- [ ] Interface changed: bindings regenerated (`npm run bindings --workspace scripts`) and committed, src/ and dist/ together
- [ ] Storage layout changed: the migration is described, or `npm run upgrade` is safe as is
