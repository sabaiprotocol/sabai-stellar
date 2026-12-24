import type { rpc, xdr } from '@stellar/stellar-sdk';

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
    'The signature does not belong to this account. Check that your wallet is on the account shown here.',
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
