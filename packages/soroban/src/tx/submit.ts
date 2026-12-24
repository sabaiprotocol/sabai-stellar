import { type FeeBumpTransaction, type rpc, type Transaction, xdr } from '@stellar/stellar-sdk';
import { awaitOutcome, type PollPolicy, pause, type TxLookup, validUntilOf } from './outcome.ts';
import { refusalOf } from './result.ts';

/** The two RPC calls a submission makes, as far as it reads their answers. */
export interface TxNetwork {
  sendTransaction(
    tx: Transaction | FeeBumpTransaction,
  ): Promise<Pick<rpc.Api.SendTransactionResponse, 'status' | 'errorResult'>>;
  getTransaction(hash: string): Promise<TxLookup>;
}

/** A transaction that went out, and what is needed to follow it. */
export interface Submitted {
  hash: string;
  /** Latest ledger close time, in seconds, it can still be included at. */
  validUntil: number;
}

/**
 * The way a signed transaction gets to the network. The app sends it to RPC
 * itself; a relayer that pays the fee is another implementation.
 *
 * It only sends. The outcome is always read from RPC, not taken from whoever
 * sent the transaction.
 */
export interface TxSubmitter {
  /** Rejects only when it is certain that the transaction cannot land. */
  submit(tx: Transaction | FeeBumpTransaction): Promise<Submitted>;
}

/**
 * Sends the transaction to RPC directly.
 *
 * A refusal at submission is final: the node did not take the transaction, so
 * it cannot land. A request that fails in transit is not - it may have reached
 * the node first - so the hash, known before sending, is given back either way.
 */
export function directSubmitter(server: Pick<TxNetwork, 'sendTransaction'>): TxSubmitter {
  return {
    async submit(tx) {
      let refused: string | null = null;
      try {
        refused = refusalOf(await server.sendTransaction(tx));
      } catch {
        // Unknown whether the node has it: the wait for the outcome finds out.
      }
      if (refused) throw new Error(refused);
      return { hash: xdr.encodeBytes(tx.hash(), 'hex'), validUntil: validUntilOf(tx) };
    },
  };
}

/** Send a signed transaction and wait for its outcome. */
export async function submit(
  tx: Transaction | FeeBumpTransaction,
  server: TxNetwork,
  policy: PollPolicy,
  sleep: (ms: number) => Promise<void> = pause,
  submitter: TxSubmitter = directSubmitter(server),
): Promise<string> {
  const { hash, validUntil } = await submitter.submit(tx);
  return awaitOutcome(hash, validUntil, (h) => server.getTransaction(h), policy, sleep);
}
