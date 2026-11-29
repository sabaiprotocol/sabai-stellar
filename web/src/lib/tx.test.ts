import {
  Account,
  BASE_FEE,
  Contract,
  Keypair,
  Networks,
  nativeToScVal,
  type rpc,
  SorobanDataBuilder,
  type Transaction,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';
import { txErrorMessage } from './format';
import { assemblePadded, failureMessage, padResourceFee, refusalMessage } from './tx';

const SOURCE = Keypair.random().publicKey();
const CONTRACT = 'CCJXESXDL7EDQQJ53MVQDEBYIXNQLLD27RKWGNE5LPOQL45Q6CTGWD7J';

function buildCall(): Transaction {
  return new TransactionBuilder(new Account(SOURCE, '41'), {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(new Contract(CONTRACT).call('buy', nativeToScVal(1n, { type: 'i128' })))
    .setTimeout(120)
    .build();
}

function simulation(resourceFee: bigint): rpc.Api.SimulateTransactionSuccessResponse {
  return {
    _parsed: true,
    id: '1',
    latestLedger: 1000,
    events: [],
    minResourceFee: resourceFee.toString(),
    transactionData: new SorobanDataBuilder().setResourceFee(resourceFee),
    result: { auth: [], retval: xdr.ScVal.scvVoid() },
  };
}

function resourceFeeOf(tx: Transaction): bigint {
  return BigInt(tx.toEnvelope().v1().tx().ext().sorobanData().resourceFee().toString());
}

describe('padResourceFee', () => {
  it('adds 30%, rounding down', () => {
    expect(padResourceFee(100_000n)).toBe(130_000n);
    expect(padResourceFee(7n)).toBe(9n);
    expect(padResourceFee(0n)).toBe(0n);
  });
});

describe('assemblePadded', () => {
  it('charges the inclusion fee plus the padded resource fee, once', () => {
    const padded = assemblePadded(buildCall(), simulation(100_000n));
    expect(padded.fee).toBe('130100');
    expect(resourceFeeOf(padded)).toBe(130_000n);
  });

  it.each([1n, 58_181n, 100_000n, 4_812_345n])('holds for a resource fee of %d', (fee) => {
    const padded = assemblePadded(buildCall(), simulation(fee));
    expect(BigInt(padded.fee)).toBe(BigInt(BASE_FEE) + padResourceFee(fee));
    expect(resourceFeeOf(padded)).toBe(padResourceFee(fee));
  });

  it('keeps the operation, source and sequence of the simulated transaction', () => {
    const built = buildCall();
    const padded = assemblePadded(built, simulation(100_000n));
    expect(padded.source).toBe(built.source);
    expect(padded.sequence).toBe(built.sequence);
    expect(padded.operations).toHaveLength(1);
    expect(padded.operations[0]?.type).toBe('invokeHostFunction');
    expect(padded.timeBounds).toEqual(built.timeBounds);
  });
});

function refused(result: xdr.TransactionResultResult): xdr.TransactionResult {
  return new xdr.TransactionResult({
    feeCharged: xdr.Int64.fromString('100'),
    result,
    ext: new xdr.TransactionResultExt(0),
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
      ext: new xdr.ExtensionPoint(0),
      contractId: null,
      type: xdr.ContractEventType.diagnostic(),
      body: new xdr.ContractEventBody(0, new xdr.ContractEventV0({ topics, data })),
    }),
  });
}

const contractError = (code: number) => xdr.ScVal.scvError(xdr.ScError.sceContract(code));

describe('refusalMessage', () => {
  it('says why the node refused the submission', () => {
    expect(refusalMessage(refused(xdr.TransactionResultResult.txBadSeq()))).toMatch(
      /out of sequence/,
    );
    expect(refusalMessage(refused(xdr.TransactionResultResult.txInsufficientFee()))).toMatch(
      /fee offered was too low/,
    );
    expect(refusalMessage(refused(xdr.TransactionResultResult.txTooLate()))).toMatch(/expired/);
  });

  it('keeps the code of a refusal it has no sentence for', () => {
    expect(refusalMessage(refused(xdr.TransactionResultResult.txBadMinSeqAgeOrGap()))).toBe(
      'The network did not accept this transaction (txBadMinSeqAgeOrGap).',
    );
  });

  it('admits it when the node gave no result', () => {
    expect(refusalMessage(undefined)).toMatch(/gave no reason/);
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

describe('failureMessage', () => {
  const trapped = failedWith(xdr.InvokeHostFunctionResult.invokeHostFunctionTrapped());

  it('surfaces the contract error so it gets its own sentence', () => {
    const message = failureMessage({
      resultXdr: trapped,
      diagnosticEventsXdr: [
        diagnostic([xdr.ScVal.scvSymbol('error'), contractError(306)], xdr.ScVal.scvVoid()),
      ],
    });
    expect(message).toBe('Transaction failed on-chain: Error(Contract, #306)');
    expect(txErrorMessage(new Error(message))).toMatch(/cannot buy right now/);
  });

  it('finds the error inside the event data, and takes the last one logged', () => {
    const message = failureMessage({
      resultXdr: trapped,
      diagnosticEventsXdr: [
        diagnostic([xdr.ScVal.scvSymbol('error'), contractError(205)], xdr.ScVal.scvVoid()),
        diagnostic(
          [xdr.ScVal.scvSymbol('error')],
          xdr.ScVal.scvVec([xdr.ScVal.scvString('escalating'), contractError(411)]),
        ),
      ],
    });
    expect(message).toBe('Transaction failed on-chain: Error(Contract, #411)');
  });

  it('ignores host errors that are not contract codes', () => {
    const budget = xdr.ScVal.scvError(xdr.ScError.sceBudget(xdr.ScErrorCode.scecExceededLimit()));
    const message = failureMessage({
      resultXdr: failedWith(xdr.InvokeHostFunctionResult.invokeHostFunctionResourceLimitExceeded()),
      diagnosticEventsXdr: [
        diagnostic([xdr.ScVal.scvSymbol('error'), budget], xdr.ScVal.scvVoid()),
      ],
    });
    expect(message).toMatch(/more resources on-chain/);
  });

  it('explains a failure without diagnostic events from the result code', () => {
    expect(failureMessage({ resultXdr: trapped })).toMatch(/rejected the call/);
    expect(
      failureMessage({
        resultXdr: failedWith(
          xdr.InvokeHostFunctionResult.invokeHostFunctionInsufficientRefundableFee(),
        ),
      }),
    ).toMatch(/fee reserved for this call/);
  });

  it('keeps the code of a failure it has no sentence for', () => {
    expect(
      failureMessage({ resultXdr: refused(xdr.TransactionResultResult.txBadAuthExtra()) }),
    ).toBe('Transaction failed on-chain (txBadAuthExtra).');
  });
});
