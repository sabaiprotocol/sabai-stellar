import {
  BASE_FEE,
  Contract,
  rpc,
  SorobanDataBuilder,
  type Transaction,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk';
import type { ContractCall } from './calls';
import { signTransaction } from './freighter';
import { NETWORK_PASSPHRASE, rpcServer } from './stellar';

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
const POLL_INTERVAL_MS = 2000;
/**
 * Poll past the validity window rather than up to it. Giving up first would
 * report a transaction as failed while the network could still include it, and
 * the user would be told their purchase did not happen when it might.
 */
const POLL_ATTEMPTS = Math.ceil(((VALID_FOR_SECONDS + 30) * 1000) / POLL_INTERVAL_MS);

/** The simulated resource fee is multiplied by 13/10 before signing. */
const RESOURCE_FEE_PAD = { numerator: 13n, denominator: 10n };

export function padResourceFee(resourceFee: bigint): bigint {
  return (resourceFee * RESOURCE_FEE_PAD.numerator) / RESOURCE_FEE_PAD.denominator;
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
  const sorobanData = assembled.toEnvelope().v1().tx().ext().sorobanData();
  const resourceFee = BigInt(sorobanData.resourceFee().toString());
  const inclusionFee = BigInt(assembled.fee) - resourceFee;
  return TransactionBuilder.cloneFrom(assembled, {
    fee: inclusionFee.toString(),
    sorobanData: new SorobanDataBuilder(sorobanData)
      .setResourceFee(padResourceFee(resourceFee))
      .build(),
  }).build();
}

/** Result codes a node can refuse a submission with, in words. */
const REFUSED: Record<string, string> = {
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
  const code = errorResult?.result().switch().name;
  if (!code) return 'The network did not accept this transaction and gave no reason.';
  return REFUSED[code] ?? `The network did not accept this transaction (${code}).`;
}

/** How an invocation can fail once included, in words. */
const HOST_FAILURE: Record<string, string> = {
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
  switch (value.switch()) {
    case xdr.ScValType.scvError(): {
      const error = value.error();
      return error.switch() === xdr.ScErrorType.sceContract() ? error.contractCode() : null;
    }
    case xdr.ScValType.scvVec(): {
      let found: number | null = null;
      for (const item of value.vec() ?? []) found = contractCodeIn(item) ?? found;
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
    const body = event.event().body().v0();
    for (const value of [...body.topics(), body.data()]) found = contractCodeIn(value) ?? found;
  }
  return found;
}

function hostFailureOf(result: xdr.TransactionResult): string | null {
  const outcome = result.result();
  if (outcome.switch() !== xdr.TransactionResultCode.txFailed()) return outcome.switch().name;
  const operation = outcome.results()[0];
  if (!operation || operation.switch() !== xdr.OperationResultCode.opInner()) {
    return operation?.switch().name ?? null;
  }
  const tr = operation.tr();
  return tr.switch() === xdr.OperationType.invokeHostFunction()
    ? tr.invokeHostFunctionResult().switch().name
    : null;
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
  const signed = await signTransaction(padded.toXDR(), {
    networkPassphrase: NETWORK_PASSPHRASE,
    address: opts.publicKey,
  });
  if (signed.error || !signed.signedTxXdr) {
    throw new Error(signed.error?.message ?? 'Signature request was declined');
  }

  opts.onPhase?.('settling');
  const envelope = TransactionBuilder.fromXDR(signed.signedTxXdr, NETWORK_PASSPHRASE);
  const sent = await server.sendTransaction(envelope);
  // Four possible statuses, and only PENDING and DUPLICATE mean the node took
  // it. TRY_AGAIN_LATER in particular is not a queued transaction: polling for
  // its hash would spin for two minutes and then report a failure that never
  // happened.
  if (sent.status === 'ERROR') {
    throw new Error(refusalMessage(sent.errorResult));
  }
  if (sent.status === 'TRY_AGAIN_LATER') {
    throw new Error('The network is busy and did not queue this transaction. Try again.');
  }

  let confirmed = await server.getTransaction(sent.hash);
  for (
    let i = 0;
    i < POLL_ATTEMPTS && confirmed.status === rpc.Api.GetTransactionStatus.NOT_FOUND;
    i++
  ) {
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
    confirmed = await server.getTransaction(sent.hash);
  }
  // NOT_FOUND here means the validity window closed without inclusion, which
  // is a different thing from the contract rejecting the call, and the user
  // deserves to be told which one happened.
  if (confirmed.status === rpc.Api.GetTransactionStatus.NOT_FOUND) {
    throw new Error(
      `The network did not include this transaction in time. Nothing was charged; check ${sent.hash} before retrying.`,
    );
  }
  if (confirmed.status === rpc.Api.GetTransactionStatus.FAILED) {
    throw new Error(failureMessage(confirmed));
  }
  return sent.hash;
}
