/** The network name Freighter reports for the one this deployment lives on. */
export const TESTNET = 'TESTNET';

export type WalletStatus = 'disconnected' | 'connecting' | 'wrong-network' | 'connected';

/**
 * Who is connected, as one value.
 *
 * `address` is set only while `status` is 'connected'. Keeping the three
 * together is what stops the app showing one wallet's address beside another
 * network's warning: there is no way to update one of them and forget the rest.
 */
export interface Session {
  status: WalletStatus;
  address: string | null;
  /** What Freighter said it is on, kept so the wrong-network notice can name it. */
  network: string | null;
}

export const NO_SESSION: Session = { status: 'disconnected', address: null, network: null };
export const CONNECTING: Session = { status: 'connecting', address: null, network: null };

/** The session an account on a given network amounts to. */
export function sessionFor(address: string, network: string): Session {
  return network === TESTNET
    ? { status: 'connected', address, network }
    : { status: 'wrong-network', address: null, network };
}

/** What Freighter's watcher reports each time it looks. */
export interface WalletSighting {
  address: string;
  network: string;
  /** The extension could not be read this time. */
  failed: boolean;
}

/**
 * The session after Freighter reports its active account and network.
 *
 * Only a live session follows the wallet: a user who disconnected here stays
 * disconnected whatever the extension does. And only a definite answer moves
 * it - a locked or unreachable extension reports an empty address, which says
 * nothing about who is connected, so the session is left as it was rather
 * than dropped every time Freighter auto-locks.
 */
export function sessionAfter(current: Session, seen: WalletSighting): Session {
  if (current.status !== 'connected' && current.status !== 'wrong-network') return current;
  if (seen.failed || !seen.address || !seen.network) return current;
  const next = sessionFor(seen.address, seen.network);
  return next.status === current.status &&
    next.address === current.address &&
    next.network === current.network
    ? current
    : next;
}
