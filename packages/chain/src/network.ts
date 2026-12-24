/** A Stellar network and the endpoints used to reach it. */
export interface Network {
  /** The label of its deployment record: `deployments/<name>.json`. */
  name: string;
  rpcUrl: string;
  /** What a signature commits to. */
  passphrase: string;
  horizonUrl: string;
  friendbotUrl: string;
  /** Base URL of a block explorer for this network; links are built on it. */
  explorerUrl: string;
}

/** The public demo, and what everything uses when nothing says otherwise. */
export const TESTNET: Network = {
  name: 'testnet',
  rpcUrl: 'https://soroban-testnet.stellar.org',
  passphrase: 'Test SDF Network ; September 2015',
  horizonUrl: 'https://horizon-testnet.stellar.org',
  friendbotUrl: 'https://friendbot.stellar.org',
  explorerUrl: 'https://stellar.expert/explorer/testnet',
};

/**
 * Pick one of the known things by network name, testnet when none is given.
 *
 * An unknown name is an error rather than testnet again: a build meant for
 * another network must not quietly come out as the public demo.
 */
export function forNetwork<T>(known: Readonly<Record<string, T>>, name: string | undefined): T {
  const wanted = name?.trim() || TESTNET.name;
  const found = Object.hasOwn(known, wanted) ? known[wanted] : undefined;
  if (found === undefined) {
    throw new Error(
      `unknown network "${wanted}", expected one of: ${Object.keys(known).join(', ')}`,
    );
  }
  return found;
}
