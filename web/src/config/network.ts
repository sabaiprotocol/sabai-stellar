/**
 * Network endpoints, and nothing else.
 *
 * Kept free of imports so `next.config.ts` can read the same constants the app
 * calls - the Content-Security-Policy is built from this list, and an endpoint
 * added here without being allowed there would simply stop working.
 */
export const NETWORK_PASSPHRASE = 'Test SDF Network ; September 2015';
export const RPC_URL = 'https://soroban-testnet.stellar.org';
export const HORIZON_URL = 'https://horizon-testnet.stellar.org';
export const FRIENDBOT_URL = 'https://friendbot.stellar.org';
export const EXPLORER = 'https://stellar.expert/explorer/testnet';

/** Every origin the browser makes a request to, besides the app's own. */
export const CONNECT_ORIGINS = [RPC_URL, HORIZON_URL, FRIENDBOT_URL].map(
  (url) => new URL(url).origin,
);
