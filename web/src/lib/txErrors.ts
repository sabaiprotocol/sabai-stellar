/**
 * The wallet gave no signature back. Raised by the signing step and nowhere
 * else, which makes it the only error that can mean the user said no.
 *
 * Told apart by type rather than by its text: what a message says is up to the
 * wallet, the node or the host, and an on-chain failure whose sentence contains
 * "rejected" is not a declined signature.
 */
export class SigningError extends Error {
  /** The user turned the request down, as opposed to the wallet failing. */
  readonly declined: boolean;

  constructor(message: string, declined: boolean) {
    super(message);
    this.name = 'SigningError';
    this.declined = declined;
  }
}
