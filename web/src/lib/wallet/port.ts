import type { WalletNetwork, WalletSighting } from './session';

/**
 * What the app needs from a wallet, whichever wallet it is.
 *
 * The rest of the app knows this interface and no wallet by name. A new wallet
 * is a new adapter and a line in the registry.
 */
export interface WalletAdapter {
  /** Stored in the browser to restore the session. Never change it. */
  readonly id: string;
  /** What the user knows the wallet as. Every text takes the name from here. */
  readonly name: string;
  /** Where to get it. */
  readonly url: string;
  readonly capabilities: WalletCapabilities;
  /** Is it installed? Never rejects. */
  available(): Promise<boolean>;
  /** Ask the user for access. Can open the wallet. Never rejects. */
  connect(): Promise<ConnectResult>;
  /** Reconnect without a prompt, after a page reload. Never rejects. */
  restore(): Promise<ConnectResult>;
  /** Report the active account and network until the returned function runs. */
  watch(onSighting: (seen: WalletSighting) => void): () => void;
  /** Sign a transaction envelope. Rejects with a `SigningError` only. */
  signTransaction(xdr: string, options: SignOptions): Promise<string>;
}

export interface WalletCapabilities {
  /** `classic` is a G... account, `contract` a smart account at a C... address. */
  accountKind: 'classic' | 'contract';
  /** The passphrases of the networks it can sign for, or `any`. */
  networks: readonly string[] | 'any';
}

export type ConnectResult =
  | { ok: true; address: string; network: WalletNetwork }
  | { ok: false; message: string };

export interface SignOptions {
  networkPassphrase: string;
  /** The account that has to sign. */
  address: string;
}

/**
 * The wallet gave no signature back. Raised by the signing step and nowhere
 * else, which makes it the only error that can mean the user said no.
 *
 * Told apart by type rather than by its text: what a message says is up to the
 * wallet, the node or the host, and an on-chain failure whose sentence contains
 * "rejected" is not a declined signature.
 */
export class SigningError extends Error {
  /** The name of the wallet that was asked. */
  readonly wallet: string;
  /** The user turned the request down, as opposed to the wallet failing. */
  readonly declined: boolean;

  constructor(wallet: string, message: string, declined: boolean) {
    super(message);
    this.name = 'SigningError';
    this.wallet = wallet;
    this.declined = declined;
  }
}
