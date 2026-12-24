import {
  awaitOutcome,
  type ContractCall,
  pollPolicyFor,
  prepareCall,
  submit,
} from '@sabai/soroban';
import { TransactionBuilder } from '@stellar/stellar-sdk';
import { NETWORK_PASSPHRASE } from '@/config/network';
import { rpcServer } from './chain';
import { signTransaction } from './freighter';
import { SigningError } from './txErrors';

/**
 * A contract call has three waits, and they are not the same wait.
 *
 * Simulation is a round-trip to RPC before the wallet ever opens; the signature
 * is the only part the user does anything about; and settling is up to four
 * ledgers with the wallet already closed. Reporting all three as "signing"
 * leaves the app asking for a signature that was given several seconds ago.
 */
export type TxPhase = 'preparing' | 'signing' | 'settling';

/** One wording per phase, so no screen composes its own. */
export const TX_PHASE_LABEL: Record<TxPhase, string> = {
  preparing: 'Preparing…',
  signing: 'Confirm in Freighter…',
  settling: 'Settling on-chain…',
};

export interface InvokeOptions {
  /** The account that pays for and authorizes the call. */
  publicKey: string;
  /** Called as the call moves between waits, for the button that started it. */
  onPhase?: (phase: TxPhase) => void;
}

/** How long the built transaction stays valid, in seconds. */
const VALID_FOR_SECONDS = 120;

const POLL_POLICY = pollPolicyFor(VALID_FOR_SECONDS);

/** Freighter's code for a request the user turned down (its `FreighterApiDeclinedError`). */
const FREIGHTER_DECLINED = -4;

/** The error for a signing step that returned no signed transaction. */
export function signingError(error: { code: number; message: string } | undefined): SigningError {
  if (!error) return new SigningError('Freighter returned no signed transaction.', false);
  return new SigningError(error.message, error.code === FREIGHTER_DECLINED);
}

/** Wait again for a transaction whose outcome was left unknown. */
export function confirmTransaction(hash: string, validUntil: number): Promise<string> {
  const server = rpcServer();
  return awaitOutcome(hash, validUntil, (h) => server.getTransaction(h), POLL_POLICY);
}

/**
 * Single write path for every contract call the dApp signs with Freighter:
 * prepare (build, simulate, pad the fee) -> sign -> send -> poll. Everything but
 * the signature is `@sabai/soroban`.
 */
export async function invokeContract(call: ContractCall, opts: InvokeOptions): Promise<string> {
  opts.onPhase?.('preparing');
  const server = rpcServer();
  const prepared = await prepareCall(server, call, {
    source: opts.publicKey,
    networkPassphrase: NETWORK_PASSPHRASE,
    validForSeconds: VALID_FOR_SECONDS,
  });

  opts.onPhase?.('signing');
  let signed: Awaited<ReturnType<typeof signTransaction>>;
  try {
    signed = await signTransaction(prepared.toXDR(), {
      networkPassphrase: NETWORK_PASSPHRASE,
      address: opts.publicKey,
    });
  } catch (e) {
    throw new SigningError(e instanceof Error ? e.message : 'Freighter did not respond', false);
  }
  if (signed.error || !signed.signedTxXdr) throw signingError(signed.error);

  opts.onPhase?.('settling');
  return submit(
    TransactionBuilder.fromXDR(signed.signedTxXdr, NETWORK_PASSPHRASE),
    server,
    POLL_POLICY,
  );
}
