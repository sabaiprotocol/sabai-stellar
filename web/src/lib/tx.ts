import {
  awaitOutcome,
  type ContractCall,
  pollPolicyFor,
  prepareCall,
  submit,
} from '@sabai/soroban';
import { type Transaction, TransactionBuilder, xdr } from '@stellar/stellar-sdk';
import { NETWORK_PASSPHRASE } from '@/config/network';
import { rpcServer } from './chain';
import { SigningError, type WalletAdapter } from './wallet/port';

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
export function phaseLabel(phase: TxPhase, wallet: string): string {
  switch (phase) {
    case 'preparing':
      return 'Preparing…';
    case 'signing':
      return `Confirm in ${wallet}…`;
    case 'settling':
      return 'Settling on-chain…';
  }
}

export interface InvokeOptions {
  /** The account that pays for and authorizes the call. */
  publicKey: string;
  /** The wallet that signs for it. */
  wallet: WalletAdapter;
  /** Called as the call moves between waits, for the button that started it. */
  onPhase?: (phase: TxPhase) => void;
}

/** How long the built transaction stays valid, in seconds. */
const VALID_FOR_SECONDS = 120;

const POLL_POLICY = pollPolicyFor(VALID_FOR_SECONDS);

/** Wait again for a transaction whose outcome was left unknown. */
export function confirmTransaction(hash: string, validUntil: number): Promise<string> {
  const server = rpcServer();
  return awaitOutcome(hash, validUntil, (h) => server.getTransaction(h), POLL_POLICY);
}

const hashOf = (tx: { hash(): Uint8Array }) => xdr.encodeBytes(tx.hash(), 'hex');

/**
 * What the wallet gave back, if it is the transaction it was asked to sign.
 *
 * The hash covers everything but the signatures: the account, the call and its
 * arguments, the fee and the time window. A wallet that returns anything else
 * has its answer dropped here, before it is sent.
 */
function signedCopyOf(prepared: Transaction, signed: string, wallet: string): Transaction {
  let returned: ReturnType<typeof TransactionBuilder.fromXDR>;
  try {
    returned = TransactionBuilder.fromXDR(signed, NETWORK_PASSPHRASE);
  } catch {
    throw new SigningError(
      wallet,
      'it returned an unreadable transaction. This app sent nothing.',
      false,
    );
  }
  if ('innerTransaction' in returned || hashOf(returned) !== hashOf(prepared)) {
    throw new SigningError(
      wallet,
      'it returned a different transaction. This app sent nothing.',
      false,
    );
  }
  return returned;
}

/**
 * Single write path for every contract call the dApp signs:
 * prepare (build, simulate, pad the fee) -> sign -> compare -> send -> poll.
 * Everything but the signature and its check is `@sabai/soroban`.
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
  const signed = await opts.wallet.signTransaction(prepared.toXDR(), {
    networkPassphrase: NETWORK_PASSPHRASE,
    address: opts.publicKey,
  });
  const tx = signedCopyOf(prepared, signed, opts.wallet.name);

  opts.onPhase?.('settling');
  return submit(tx, server, POLL_POLICY);
}
