/**
 * The network this build talks to, and nothing else.
 *
 * Imports only `@sabai/chain`, which imports nothing, so `next.config.ts` can
 * read the same constants the app calls - the Content-Security-Policy is built
 * from this list, and an endpoint added here without being allowed there would
 * simply stop working.
 */
import { forNetwork, type Network, TESTNET } from '@sabai/chain';

/**
 * Chosen when the app is built: `NEXT_PUBLIC_STELLAR_NETWORK`, testnet when it
 * is not set. Another network needs its profile here and its record in
 * config/deployment.
 */
export const NETWORK: Network = forNetwork(
  { testnet: TESTNET },
  process.env.NEXT_PUBLIC_STELLAR_NETWORK,
);

export const NETWORK_PASSPHRASE = NETWORK.passphrase;
export const RPC_URL = NETWORK.rpcUrl;
export const HORIZON_URL = NETWORK.horizonUrl;
export const FRIENDBOT_URL = NETWORK.friendbotUrl;
export const EXPLORER = NETWORK.explorerUrl;

/** Every origin the browser makes a request to, besides the app's own. */
export const CONNECT_ORIGINS = [RPC_URL, HORIZON_URL, FRIENDBOT_URL].map(
  (url) => new URL(url).origin,
);
