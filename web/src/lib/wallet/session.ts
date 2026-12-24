import { NETWORK_PASSPHRASE } from '@/config/network';

export type WalletStatus = 'disconnected' | 'connecting' | 'wrong-network' | 'connected';

/**
 * A network as the wallet reports it. The passphrase is what a signature
 * commits to, so it alone decides whether the wallet is on this deployment's
 * network; the name is a label the user can give any custom network, and is
 * kept only to say where the wallet is.
 */
export interface WalletNetwork {
  name: string;
  passphrase: string;
}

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
  /** The name of the network the wallet is on, so the wrong-network notice can say it. */
  network: string | null;
}

export const NO_SESSION: Session = { status: 'disconnected', address: null, network: null };
export const CONNECTING: Session = { status: 'connecting', address: null, network: null };

/** The session an account on a given network amounts to. */
export function sessionFor(address: string, network: WalletNetwork): Session {
  return network.passphrase === NETWORK_PASSPHRASE
    ? { status: 'connected', address, network: network.name }
    : { status: 'wrong-network', address: null, network: network.name };
}

/** What the wallet's watcher reports each time it looks. */
export interface WalletSighting {
  address: string;
  network: WalletNetwork;
  /** The extension could not be read this time. */
  failed: boolean;
}

/**
 * The session after the wallet reports its active account and network.
 *
 * Only a live session follows the wallet: a user who disconnected here stays
 * disconnected whatever the extension does. And only a definite answer moves
 * it - a locked or unreachable extension reports an empty address, which says
 * nothing about who is connected, so the session is left as it was rather
 * than dropped every time the wallet locks itself.
 */
export function sessionAfter(current: Session, seen: WalletSighting): Session {
  if (current.status !== 'connected' && current.status !== 'wrong-network') return current;
  if (seen.failed || !seen.address || !seen.network.passphrase) return current;
  const next = sessionFor(seen.address, seen.network);
  return next.status === current.status &&
    next.address === current.address &&
    next.network === current.network
    ? current
    : next;
}
