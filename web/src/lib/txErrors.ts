/**
 * The failures on the write path that are told apart by type rather than by
 * their text. What a message says is up to the wallet, the node or the host,
 * and an on-chain failure whose sentence contains "rejected" is not a declined
 * signature. Imports nothing, so `format` can tell them apart without pulling
 * in the wallet or the SDK.
 */

/**
 * The wallet gave no signature back. Raised by the signing step and nowhere
 * else, which makes it the only error that can mean the user said no.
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

/**
 * A signed transaction went out and whether it was included could not be
 * established. It may land yet, or may have landed already, so the hash is
 * what the user acts on: trying again before looking it up can run the same
 * call twice.
 */
export class OutcomeUnknown extends Error {
  readonly hash: string;
  /** Latest ledger close time, in seconds, the transaction can still be included at. */
  readonly validUntil: number;

  constructor(hash: string, validUntil: number) {
    super(
      'The transaction was sent, but whether it went through could not be confirmed - it may still be included. Look it up before trying again: another attempt now could repeat it.',
    );
    this.name = 'OutcomeUnknown';
    this.hash = hash;
    this.validUntil = validUntil;
  }
}
