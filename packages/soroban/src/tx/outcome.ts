import { FeeBumpTransaction, rpc, type Transaction } from '@stellar/stellar-sdk';
import { failureMessage } from './result.ts';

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

/** How the outcome of a sent transaction is waited for. */
export interface PollPolicy {
  /** getTransaction calls before the outcome counts as unknown. */
  attempts: number;
  /** Calls in a row that may fail in transit before the outcome counts as unknown. */
  maxErrors: number;
  intervalMs: number;
}

const POLL_INTERVAL_MS = 2000;
/** How long past its validity window a transaction is still looked for. */
const GRACE_SECONDS = 30;

/** How to wait for a transaction that stays valid for `seconds`. */
export function pollPolicyFor(seconds: number): PollPolicy {
  return {
    // Past the validity window rather than up to it, so a transaction still
    // able to land is not given up on. The window normally ends the wait sooner:
    // see `readStatus`.
    attempts: Math.ceil(((seconds + GRACE_SECONDS) * 1000) / POLL_INTERVAL_MS) + 1,
    maxErrors: 5,
    intervalMs: POLL_INTERVAL_MS,
  };
}

/** Latest ledger close time, in seconds, at which `tx` can still be included. */
export function validUntilOf(tx: Transaction | FeeBumpTransaction): number {
  const inner = tx instanceof FeeBumpTransaction ? tx.innerTransaction : tx;
  const max = Number(inner.timeBounds?.maxTime ?? 0);
  // 0 is "no upper bound".
  return max > 0 ? max : Number.POSITIVE_INFINITY;
}

/** The parts of a getTransaction answer the wait reads. */
export type TxLookup =
  | Pick<rpc.Api.GetSuccessfulTransactionResponse, 'status'>
  | Pick<rpc.Api.GetFailedTransactionResponse, 'status' | 'resultXdr' | 'diagnosticEventsXdr'>
  | Pick<rpc.Api.GetMissingTransactionResponse, 'status' | 'latestLedgerCloseTime'>;

/** What one getTransaction answer settles. */
export type TxStatus =
  | { kind: 'succeeded' }
  | { kind: 'failed'; message: string }
  /** It cannot be included any more, and was not. */
  | { kind: 'expired' }
  | { kind: 'pending' };

export const EXPIRED_MESSAGE =
  'The transaction expired before the network included it, so nothing was charged. Try again.';

/**
 * One getTransaction answer, read against the transaction's validity window.
 *
 * NOT_FOUND alone proves nothing. It becomes final once RPC has seen a ledger
 * close after the window: no later ledger can include the transaction, and
 * none up to that one did.
 */
export function readStatus(lookup: TxLookup, validUntil: number): TxStatus {
  switch (lookup.status) {
    case rpc.Api.GetTransactionStatus.SUCCESS:
      return { kind: 'succeeded' };
    case rpc.Api.GetTransactionStatus.FAILED:
      return { kind: 'failed', message: failureMessage(lookup) };
    default:
      return lookup.latestLedgerCloseTime > validUntil ? { kind: 'expired' } : { kind: 'pending' };
  }
}

export const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Follow a sent transaction until its outcome is established. Resolves with
 * the hash once it is included and succeeded; throws the reason when it
 * failed on-chain or expired unincluded, and `OutcomeUnknown` when neither
 * could be established - RPC kept failing, or never saw the window close.
 */
export async function awaitOutcome(
  hash: string,
  validUntil: number,
  lookUp: (hash: string) => Promise<TxLookup>,
  policy: PollPolicy,
  sleep: (ms: number) => Promise<void> = pause,
): Promise<string> {
  let errorsInARow = 0;
  for (let attempt = 0; attempt < policy.attempts; attempt++) {
    if (attempt > 0) await sleep(policy.intervalMs);
    let lookup: TxLookup;
    try {
      lookup = await lookUp(hash);
    } catch {
      // A dropped request or a 502 says nothing about the transaction.
      errorsInARow++;
      if (errorsInARow >= policy.maxErrors) break;
      continue;
    }
    errorsInARow = 0;
    const status = readStatus(lookup, validUntil);
    if (status.kind === 'succeeded') return hash;
    if (status.kind === 'failed') throw new Error(status.message);
    if (status.kind === 'expired') throw new Error(EXPIRED_MESSAGE);
  }
  throw new OutcomeUnknown(hash, validUntil);
}
