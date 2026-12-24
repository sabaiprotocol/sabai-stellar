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

/**
 * Send a signed transaction and wait for its outcome.
 *
 * A refusal at submission is final: the node did not take the transaction, so
 * it cannot land. A request that fails in transit is not - it may have reached
 * the node first - so the hash, known before sending, is followed either way.
 */
export async function submit(
  tx: Transaction | FeeBumpTransaction,
  server: TxNetwork,
  policy: PollPolicy,
  sleep: (ms: number) => Promise<void> = pause,
): Promise<string> {
  const hash = xdr.encodeBytes(tx.hash(), 'hex');
  let refused: string | null = null;
  try {
    refused = refusalOf(await server.sendTransaction(tx));
  } catch {
    // Unknown whether the node has it: the wait below finds out.
  }
  if (refused) throw new Error(refused);
  return awaitOutcome(hash, validUntilOf(tx), (h) => server.getTransaction(h), policy, sleep);
}
