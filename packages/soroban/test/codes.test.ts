import assert from 'node:assert/strict';
import {
  Account,
  BASE_FEE,
  Contract,
  Keypair,
  Networks,
  rpc,
  SorobanDataBuilder,
  type Transaction,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk';
import { describe, it } from 'vitest';
import { hostErrors, operationCode, padAssembled, resultCode } from '../src/index.ts';

const CONTRACT = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
/** A transaction as `invoke` has it right after simulation: assembled, unpadded. */
function assembled(resourceFee: bigint, inclusionFee = BASE_FEE): Transaction {
  const built = new TransactionBuilder(new Account(Keypair.random().publicKey(), '41'), {
    fee: inclusionFee,
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(new Contract(CONTRACT).call('price'))
    .setTimeout(60)
    .build();
  // The SDK's own assembly step, fed a simulation result built by hand, so the
  // input to the padding is exactly what the SDK produces and not a guess.
  const simulation: rpc.Api.SimulateTransactionSuccessResponse = {
    _parsed: true,
    id: '1',
    latestLedger: 1,
    events: [],
    minResourceFee: resourceFee.toString(),
    transactionData: new SorobanDataBuilder().setResourceFee(resourceFee),
    result: { auth: [], retval: xdr.ScVal.scvVoid() },
  };
  return rpc.assembleTransaction(built, simulation).build();
}

/** The first (and only) version-1 envelope body of a transaction built here. */
function bodyOf(tx: Transaction): xdr.Transaction {
  const envelope = tx.toEnvelope();
  assert.ok(envelope.type === 'envelopeTypeTx');
  return envelope.v1.tx;
}

function resourceFeeOf(tx: Transaction): bigint {
  const { ext } = bodyOf(tx);
  assert.ok(ext.type === 'sorobanData');
  return ext.sorobanData.resourceFee;
}

function transactionResult(result: xdr.TransactionResultResult): xdr.TransactionResult {
  const built = new xdr.TransactionResult({
    feeCharged: xdr.Int64(100),
    result,
    ext: xdr.TransactionResultExt.v0(),
  });
  return xdr.TransactionResult.fromXDR(built.toXDR('base64'), 'base64');
}

function failedWith(code: xdr.InvokeHostFunctionResult): xdr.TransactionResult {
  return transactionResult(
    xdr.TransactionResultResult.txFailed([
      xdr.OperationResult.opInner(xdr.OperationResultTr.invokeHostFunction(code)),
    ]),
  );
}

function diagnostic(topics: xdr.ScVal[], data: xdr.ScVal): xdr.DiagnosticEvent {
  const event = new xdr.DiagnosticEvent({
    inSuccessfulContractCall: false,
    event: new xdr.ContractEvent({
      ext: xdr.ExtensionPoint.v0(),
      contractId: null,
      type: xdr.ContractEventType.diagnostic,
      body: xdr.ContractEventBody.v0(new xdr.ContractEventV0({ topics, data })),
    }),
  });
  return xdr.DiagnosticEvent.fromXDR(event.toXDR('base64'), 'base64');
}

const authError = xdr.ScVal.scvError(xdr.ScError.sceAuth(xdr.ScErrorCode.scecInvalidAction));
const contractError = (code: number) => xdr.ScVal.scvError(xdr.ScError.sceContract(code));

describe('padAssembled', () => {
  it('starts from what the SDK assembles: inclusion fee plus resource fee', () => {
    const tx = assembled(1000n);
    assert.equal(tx.fee, '1100');
    assert.equal(resourceFeeOf(tx), 1000n);
  });

  it('raises the resource fee by 30% and the total by exactly that much', () => {
    const padded = padAssembled(assembled(1000n));
    assert.equal(resourceFeeOf(padded), 1300n);
    // 100 inclusion + 1300 resource. Passing the assembled total to
    // `cloneFrom` as the base fee - the bug this replaces - gives 2700 here.
    assert.equal(padded.fee, '1400');
  });

  it('keeps the inclusion fee the transaction was built with', () => {
    const padded = padAssembled(assembled(250_000n, '5000'));
    assert.equal(resourceFeeOf(padded), 325_000n);
    assert.equal(padded.fee, (5000n + 325_000n).toString());
  });

  it('rounds the padding down, in stroops', () => {
    const padded = padAssembled(assembled(1_234_567n));
    assert.equal(resourceFeeOf(padded), 1_604_937n);
    assert.equal(padded.fee, (100n + 1_604_937n).toString());
  });

  it('changes nothing else about the transaction', () => {
    const before = assembled(1000n);
    const after = padAssembled(before);
    assert.equal(after.source, before.source);
    assert.equal(after.sequence, before.sequence);
    assert.deepEqual(after.timeBounds, before.timeBounds);
    assert.equal(after.operations.length, 1);
    assert.equal(
      bodyOf(after).operations[0]?.toXDR('base64'),
      bodyOf(before).operations[0]?.toXDR('base64'),
    );
  });
});

describe('decoding a result', () => {
  it('names the transaction result code', () => {
    assert.equal(
      resultCode(transactionResult(xdr.TransactionResultResult.txBadAuth())),
      'txBadAuth',
    );
    assert.equal(resultCode(transactionResult(xdr.TransactionResultResult.txBadSeq())), 'txBadSeq');
    assert.equal(resultCode(undefined), 'unknown');
  });

  it('names why the operation failed, one level below txFailed', () => {
    const trapped = failedWith(xdr.InvokeHostFunctionResult.invokeHostFunctionTrapped());
    assert.equal(resultCode(trapped), 'txFailed');
    assert.equal(operationCode(trapped), 'invokeHostFunctionTrapped');
    assert.equal(
      operationCode(
        failedWith(xdr.InvokeHostFunctionResult.invokeHostFunctionResourceLimitExceeded()),
      ),
      'invokeHostFunctionResourceLimitExceeded',
    );
  });

  it('has no operation code for a transaction that never ran', () => {
    assert.equal(
      operationCode(transactionResult(xdr.TransactionResultResult.txBadAuth())),
      undefined,
    );
    assert.equal(operationCode(undefined), undefined);
  });

  it('reads host errors out of the diagnostic events, in the host notation', () => {
    const events = [
      diagnostic([xdr.ScVal.scvSymbol('error'), authError], xdr.ScVal.scvVoid()),
      diagnostic([xdr.ScVal.scvSymbol('error'), contractError(306)], contractError(306)),
      diagnostic([xdr.ScVal.scvSymbol('fn_call')], xdr.ScVal.scvVoid()),
    ];
    assert.deepEqual(hostErrors(events), ['Error(Auth, InvalidAction)', 'Error(Contract, #306)']);
    assert.deepEqual(hostErrors(undefined), []);
  });
});
