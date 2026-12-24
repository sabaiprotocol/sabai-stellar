import {
  BASE_FEE,
  Contract,
  FeeBumpTransaction,
  rpc,
  SorobanDataBuilder,
  type Transaction,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk';
import { NETWORK_PASSPHRASE } from '@/config/network';
import type { ContractCall } from './calls';
import { signTransaction } from './freighter';
import { rpcServer } from './stellar';
import { OutcomeUnknown, SigningError } from './txErrors';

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

/** How the outcome of a sent transaction is waited for. */
export interface PollPolicy {
  /** getTransaction calls before the outcome counts as unknown. */
  attempts: number;
  /** Calls in a row that may fail in transit before the outcome counts as unknown. */
  maxErrors: number;
  intervalMs: number;
}

export const POLL_POLICY: PollPolicy = {
  // Past the validity window rather than up to it, so a transaction still
  // able to land is not given up on. The window normally ends the wait sooner:
  // see `readStatus`.
  attempts: Math.ceil(((VALID_FOR_SECONDS + 30) * 1000) / 2000) + 1,
  maxErrors: 5,
  intervalMs: 2000,
};

/** The simulated resource fee is multiplied by 13/10 before signing. */
const RESOURCE_FEE_PAD = { numerator: 13n, denominator: 10n };

export function padResourceFee(resourceFee: bigint): bigint {
  return (resourceFee * RESOURCE_FEE_PAD.numerator) / RESOURCE_FEE_PAD.denominator;
}

/** The Soroban half of an assembled contract call: its footprint and resource fee. */
function sorobanDataOf(tx: Transaction): xdr.SorobanTransactionData {
  const envelope = tx.toEnvelope();
  if (envelope.type !== 'envelopeTypeTx' || envelope.v1.tx.ext.type !== 'sorobanData') {
    throw new Error('The transaction carries no Soroban data');
  }
  return envelope.v1.tx.ext.sorobanData;
}

/**
 * Apply a successful simulation to `built` and pad its resource fee.
 *
 * The transaction that comes back costs exactly the inclusion fee `built` was
 * given plus the padded resource fee. `TransactionBuilder` adds the resource
 * fee from the Soroban data on its own when it builds, and reads the `fee`
 * option of `cloneFrom` as the per-operation inclusion fee - so the resource
 * fee is taken back out of the assembled total here, or it is charged twice.
 */
export function assemblePadded(
  built: Transaction,
  sim: rpc.Api.SimulateTransactionSuccessResponse,
): Transaction {
  const assembled = rpc.assembleTransaction(built, sim).build();
  const sorobanData = sorobanDataOf(assembled);
  const { resourceFee } = sorobanData;
  const inclusionFee = BigInt(assembled.fee) - resourceFee;
  return TransactionBuilder.cloneFrom(assembled, {
    fee: inclusionFee.toString(),
    sorobanData: new SorobanDataBuilder(sorobanData)
      .setResourceFee(padResourceFee(resourceFee))
      .build(),
  }).build();
}

/** Result codes a node can refuse a submission with, in words. */
export const REFUSED: Readonly<Record<string, string>> = {
  txBadSeq:
    'Another transaction from this wallet landed first, so this one was out of sequence. Try again.',
  txInsufficientFee:
    'The network is busy and the fee offered was too low to get in. Try again in a moment.',
  txInsufficientBalance: 'This wallet does not hold enough XLM to cover the network fee.',
  txNoAccount: 'This account does not exist on the network yet. Fund it first.',
  txTooLate: 'The transaction expired before it reached the network. Try again.',
  txBadAuth:
    'The signature does not belong to this account. Check that Freighter is on the account shown here.',
  txSorobanInvalid: 'The network rejected the resources this transaction declared. Try again.',
};

/**
 * Why a node refused a transaction at submission.
 *
 * `sendTransaction` answers ERROR with the result the transaction would have
 * had, and its code is the whole explanation: a stale sequence number and an
 * underpriced fee call for different things from the user.
 */
export function refusalMessage(errorResult: xdr.TransactionResult | undefined): string {
  const code = errorResult?.result.type;
  if (!code) return 'The network did not accept this transaction and gave no reason.';
  return REFUSED[code] ?? `The network did not accept this transaction (${code}).`;
}

/** How an invocation can fail once included, in words. */
export const HOST_FAILURE: Readonly<Record<string, string>> = {
  invokeHostFunctionTrapped:
    'The contract rejected the call when it ran on-chain. Its state probably changed after the preview - reopen the form and try again.',
  invokeHostFunctionResourceLimitExceeded:
    'The call needed more resources on-chain than the preview reserved. Try again.',
  invokeHostFunctionInsufficientRefundableFee:
    'The fee reserved for this call turned out too small on-chain. Try again.',
  invokeHostFunctionEntryArchived:
    'Some contract data has expired and needs restoring before this call can go through.',
};

function contractCodeIn(value: xdr.ScVal): number | null {
  switch (value.type) {
    case 'scvError':
      return value.error.type === 'sceContract' ? value.error.contractCode : null;
    case 'scvVec': {
      let found: number | null = null;
      for (const item of value.vec ?? []) found = contractCodeIn(item) ?? found;
      return found;
    }
    default:
      return null;
  }
}

/** The contract error a failed transaction ended on, per its diagnostic events. */
function contractCodeOf(events: xdr.DiagnosticEvent[]): number | null {
  // The last one wins: an inner contract's error is logged before the caller
  // that gives up because of it - or that catches it and fails differently.
  let found: number | null = null;
  for (const event of events) {
    const body = event.event.body.v0;
    for (const value of [...body.topics, body.data]) found = contractCodeIn(value) ?? found;
  }
  return found;
}

function hostFailureOf(result: xdr.TransactionResult): string | null {
  const outcome = result.result;
  if (outcome.type !== 'txFailed') return outcome.type;
  const operation = outcome.results[0];
  if (operation?.type !== 'opInner') return operation?.type ?? null;
  const { tr } = operation;
  return tr.type === 'invokeHostFunction' ? tr.invokeHostFunctionResult.type : null;
}

/**
 * Why a transaction that was included still failed.
 *
 * A contract error is reported in the form the rest of the app already reads
 * (`Error(Contract, #306)`), so `txErrorMessage` gives it the same sentence a
 * failed simulation would have had.
 */
export function failureMessage(
  failed: Pick<rpc.Api.GetFailedTransactionResponse, 'resultXdr' | 'diagnosticEventsXdr'>,
): string {
  const code = contractCodeOf(failed.diagnosticEventsXdr ?? []);
  if (code !== null) return `Transaction failed on-chain: Error(Contract, #${code})`;
  const reason = hostFailureOf(failed.resultXdr);
  if (!reason) return 'Transaction failed on-chain.';
  return HOST_FAILURE[reason] ?? `Transaction failed on-chain (${reason}).`;
}

/** Freighter's code for a request the user turned down (its `FreighterApiDeclinedError`). */
const FREIGHTER_DECLINED = -4;

/** The error for a signing step that returned no signed transaction. */
export function signingError(error: { code: number; message: string } | undefined): SigningError {
  if (!error) return new SigningError('Freighter returned no signed transaction.', false);
  return new SigningError(error.message, error.code === FREIGHTER_DECLINED);
}

/** Why a node did not queue a submission, or null when it did. */
export function refusalOf(
  sent: Pick<rpc.Api.SendTransactionResponse, 'status' | 'errorResult'>,
): string | null {
  // Four possible statuses, and only PENDING and DUPLICATE mean the node took
  // it. TRY_AGAIN_LATER in particular is not a queued transaction: polling for
  // its hash would spin for two minutes and then report a failure that never
  // happened.
  switch (sent.status) {
    case 'ERROR':
      return refusalMessage(sent.errorResult);
    case 'TRY_AGAIN_LATER':
      return 'The network is busy and did not queue this transaction. Try again.';
    default:
      return null;
  }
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

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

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
  policy: PollPolicy = POLL_POLICY,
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
  policy: PollPolicy = POLL_POLICY,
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

/** Wait again for a transaction whose outcome was left unknown. */
export function confirmTransaction(hash: string, validUntil: number): Promise<string> {
  const server = rpcServer();
  return awaitOutcome(hash, validUntil, (h) => server.getTransaction(h));
}

/**
 * Single write path for every contract call the dApp signs with Freighter:
 * build -> simulate -> assemble -> PAD THE RESOURCE FEE -> sign -> send -> poll.
 *
 * The padding matters: the simulated refundable fee can come in slightly
 * under what execution actually needs (state moves between simulate and
 * apply), and the transaction then fails on-chain with
 * INSUFFICIENT_REFUNDABLE_FEE. The unused part of the refundable fee is
 * returned, so +30% costs little in practice. The generated bindings do not
 * pad - which is why writes go through here and the bindings serve typed
 * views and the argument encoding (lib/calls).
 */
export async function invokeContract(call: ContractCall, opts: InvokeOptions): Promise<string> {
  opts.onPhase?.('preparing');
  const server = rpcServer();
  const account = await server.getAccount(opts.publicKey);

  const built = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(new Contract(call.contractId).call(call.method, ...call.args))
    .setTimeout(VALID_FOR_SECONDS)
    .build();

  const sim = await server.simulateTransaction(built);
  if (!rpc.Api.isSimulationSuccess(sim)) {
    // Carries the contract error code - txErrorMessage turns it into a sentence.
    throw new Error(`Simulation failed: ${sim.error}`);
  }
  // A restore response also satisfies isSimulationSuccess, because it extends
  // it. Submitting one anyway would fail on-chain: the entries it touched are
  // archived and the host only pretended otherwise for the simulation.
  if (rpc.Api.isSimulationRestore(sim)) {
    throw new Error(
      'Some contract data has expired and needs restoring before this call can go through.',
    );
  }
  const padded = assemblePadded(built, sim);

  opts.onPhase?.('signing');
  let signed: Awaited<ReturnType<typeof signTransaction>>;
  try {
    signed = await signTransaction(padded.toXDR(), {
      networkPassphrase: NETWORK_PASSPHRASE,
      address: opts.publicKey,
    });
  } catch (e) {
    throw new SigningError(e instanceof Error ? e.message : 'Freighter did not respond', false);
  }
  if (signed.error || !signed.signedTxXdr) throw signingError(signed.error);

  opts.onPhase?.('settling');
  return submit(TransactionBuilder.fromXDR(signed.signedTxXdr, NETWORK_PASSPHRASE), server);
}
