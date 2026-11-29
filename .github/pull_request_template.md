## What and why

<!-- What changes, and the reason for it. Link the issue if there is one. -->

## How it was checked

<!-- Commands run and what they showed. Anything that touched testnet: which
script, and the transaction or explorer links. -->

- [ ] `npx biome ci .`
- [ ] `npm run typecheck --workspace scripts` and `npx tsc --noEmit --project web/tsconfig.json`
- [ ] `npm test`
- [ ] Contracts changed: `npm run test:contracts`, `cargo fmt --all --check`,
      `cargo clippy --all-targets --locked -- -D warnings`

## Contract changes

<!-- Delete this section if contracts/ is untouched. -->

- [ ] New behaviour has tests, including the failure paths
- [ ] `CHANGELOG.md` has an entry
- [ ] Interface changed: bindings regenerated (`npm run bindings --workspace scripts`) and committed, src/ and dist/ together
- [ ] Storage layout changed: the migration is described, or `npm run upgrade` is safe as is
