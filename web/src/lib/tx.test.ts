import {
  EXPIRED_MESSAGE,
  failureMessage,
  HOST_FAILURE,
  OutcomeUnknown,
  REFUSED,
  refusalMessage,
  refusalOf,
} from '@sabai/soroban';
import { xdr } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';
import { declinedMessage, txErrorMessage, txFailure } from './format';
import { SigningError } from './wallet/port';

function refused(result: xdr.TransactionResultResult): xdr.TransactionResult {
  return new xdr.TransactionResult({
    feeCharged: xdr.Int64('100'),
    result,
    ext: xdr.TransactionResultExt.v0(),
  });
}

function failedWith(result: xdr.InvokeHostFunctionResult): xdr.TransactionResult {
  return refused(
    xdr.TransactionResultResult.txFailed([
      xdr.OperationResult.opInner(xdr.OperationResultTr.invokeHostFunction(result)),
    ]),
  );
}

function diagnostic(topics: xdr.ScVal[], data: xdr.ScVal): xdr.DiagnosticEvent {
  return new xdr.DiagnosticEvent({
    inSuccessfulContractCall: false,
    event: new xdr.ContractEvent({
      ext: xdr.ExtensionPoint.v0(),
      contractId: null,
      type: xdr.ContractEventType.diagnostic,
      body: xdr.ContractEventBody.v0(new xdr.ContractEventV0({ topics, data })),
    }),
  });
}

const contractError = (code: number) => xdr.ScVal.scvError(xdr.ScError.sceContract(code));

describe('what the network answers, as the user reads it', () => {
  it('gives a contract error its own sentence, before signing and after', () => {
    const failed = failureMessage({
      resultXdr: failedWith(xdr.InvokeHostFunctionResult.invokeHostFunctionTrapped()),
      diagnosticEventsXdr: [
        diagnostic([xdr.ScVal.scvSymbol('error'), contractError(306)], xdr.ScVal.scvVoid()),
      ],
    });
    expect(txErrorMessage(new Error(failed))).toMatch(/cannot buy right now/);
    expect(
      txErrorMessage(new Error('Simulation failed: HostError: Error(Contract, #309)')),
    ).toMatch(/price moved/);
  });

  it('is not mistaken for an empty wallet unless that is the reason', () => {
    const fee = refusalMessage(refused(xdr.TransactionResultResult.txInsufficientFee()));
    expect(txErrorMessage(new Error(fee))).toBe(fee);
    const broke = refusalMessage(refused(xdr.TransactionResultResult.txInsufficientBalance()));
    expect(txErrorMessage(new Error(broke))).toBe(
      'Not enough testnet XLM to complete this transaction.',
    );
  });
});

describe('a declined signature', () => {
  const trapped = failedWith(xdr.InvokeHostFunctionResult.invokeHostFunctionTrapped());

  /** Every sentence this module produces for a refusal or an on-chain failure. */
  const notSigningFailures = [
    ...new Set([
      ...Object.values(REFUSED),
      ...Object.values(HOST_FAILURE),
      refusalMessage(undefined),
      refusalMessage(refused(xdr.TransactionResultResult.txBadMinSeqAgeOrGap())),
      refusalOf({ status: 'TRY_AGAIN_LATER' }) ?? '',
      failureMessage({ resultXdr: trapped }),
      failureMessage({ resultXdr: refused(xdr.TransactionResultResult.txBadAuthExtra()) }),
      failureMessage({ resultXdr: refused(xdr.TransactionResultResult.txFailed([])) }),
      EXPIRED_MESSAGE,
      new OutcomeUnknown('ab'.repeat(32), 1).message,
    ]),
  ];

  it('is a possibility the list above has to rule out', () => {
    // Two of them say "rejected", which a pattern over the text read as a
    // signature the user turned down.
    expect(notSigningFailures.filter((m) => /rejected/i.test(m))).toHaveLength(2);
  });

  it.each(notSigningFailures)('is never what %j becomes', (message) => {
    expect(txErrorMessage(new Error(message))).not.toMatch(/signature request was declined/i);
  });

  it('is what a wallet refusing the request becomes', () => {
    const declined = new SigningError('Freighter', 'The user rejected this request.', true);
    expect(txErrorMessage(declined)).toBe(declinedMessage('Freighter'));
    expect(declinedMessage('Freighter')).toBe('Signature request was declined in Freighter.');
  });

  it('is not what a failing wallet becomes', () => {
    const message = 'The wallet encountered an internal error.';
    expect(txErrorMessage(new SigningError('Freighter', message, false))).toBe(
      `Freighter did not sign this transaction: ${message}`,
    );
  });
});

describe('an unknown outcome, as the user reads it', () => {
  it('carries the hash and does not claim nothing was charged', () => {
    const failure = txFailure(new OutcomeUnknown('ab'.repeat(32), 1_800_000_000));
    expect(failure).toMatchObject({
      step: 'unknown',
      hash: 'ab'.repeat(32),
      validUntil: 1_800_000_000,
    });
    expect(failure.message).toMatch(/Look it up before trying again/);
    expect(failure.message).not.toMatch(/nothing was charged/i);
  });

  it('is distinct from a clean failure, which can be retried', () => {
    expect(txFailure(new Error(EXPIRED_MESSAGE))).toEqual({
      step: 'error',
      message: EXPIRED_MESSAGE,
    });
  });
});
