# not-installed

This package is empty. It replaces the wallet SDKs that Stellar Wallets Kit
lists as dependencies and that this app does not use.

The full set adds more than 140 packages. On 24 December 2026, `npm audit`
reported 31 advisories in them. With this package, it reports none.

The `overrides` in the root `package.json` point to this folder. The path there
starts at `node_modules/@creit.tech/stellar-wallets-kit`.

To add a wallet:

1. Check the origin of its SDK and run `npm audit`.
2. Remove its line from `overrides`.
3. Run `npm install`.
4. Add the wallet to `web/src/lib/wallet/registry.ts`.

If code imports a wallet that is not installed, the build fails.
