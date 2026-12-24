/**
 * The transaction layer, offline.
 *
 * Nothing here opens a socket. Transactions are built and inspected locally,
 * results are XDR objects constructed by hand and round-tripped through base64
 * the way RPC delivers them, and the RPC server is a scripted fake.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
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
import {
  CallFailed,
  confirm,
  hostErrors,
  mustFailAtSignatureCheck,
  onChainWasmHash,
  operationCode,
  padResourceFee,
  resultCode,
  type Submitter,
  submit,
} from '../tx.ts';

const CONTRACT = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
const noWait = { sleep: async () => {} };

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

describe('padResourceFee', () => {
  it('starts from what the SDK assembles: inclusion fee plus resource fee', () => {
    const tx = assembled(1000n);
    assert.equal(tx.fee, '1100');
    assert.equal(resourceFeeOf(tx), 1000n);
  });

  it('raises the resource fee by 30% and the total by exactly that much', () => {
    const padded = padResourceFee(assembled(1000n));
    assert.equal(resourceFeeOf(padded), 1300n);
    // 100 inclusion + 1300 resource. Passing the assembled total to
    // `cloneFrom` as the base fee - the bug this replaces - gives 2700 here.
    assert.equal(padded.fee, '1400');
  });

  it('keeps the inclusion fee the transaction was built with', () => {
    const padded = padResourceFee(assembled(250_000n, '5000'));
    assert.equal(resourceFeeOf(padded), 325_000n);
    assert.equal(padded.fee, (5000n + 325_000n).toString());
  });

  it('rounds the padding down, in stroops', () => {
    const padded = padResourceFee(assembled(1_234_567n));
    assert.equal(resourceFeeOf(padded), 1_604_937n);
    assert.equal(padded.fee, (100n + 1_604_937n).toString());
  });

  it('changes nothing else about the transaction', () => {
    const before = assembled(1000n);
    const after = padResourceFee(before);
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

/** An RPC server that answers `sendTransaction` from a script, one entry per call. */
function scripted(
  answers: (rpc.Api.SendTransactionResponse | Error)[],
  found: rpc.Api.GetTransactionResponse[] = [],
): Submitter & { sends: number; reads: number } {
  const fake = {
    sends: 0,
    reads: 0,
    async sendTransaction(): Promise<rpc.Api.SendTransactionResponse> {
      const answer = answers[fake.sends++];
      if (!answer) throw new Error('the script ran out of answers');
      if (answer instanceof Error) throw answer;
      return answer;
    },
    async getTransaction(): Promise<rpc.Api.GetTransactionResponse> {
      const answer = found[Math.min(fake.reads++, found.length - 1)];
      if (!answer) throw new Error('nothing scripted for getTransaction');
      return answer;
    },
  };
  return fake;
}

const sendAnswer = (
  status: rpc.Api.SendTransactionStatus,
  errorResult?: xdr.TransactionResult,
): rpc.Api.SendTransactionResponse => ({
  status,
  hash: 'ab'.repeat(32),
  latestLedger: 1,
  latestLedgerCloseTime: 1,
  errorResult,
});

const ledgerInfo = {
  txHash: 'ab'.repeat(32),
  latestLedger: 2,
  latestLedgerCloseTime: 2,
  oldestLedger: 1,
  oldestLedgerCloseTime: 1,
};
const notFound: rpc.Api.GetMissingTransactionResponse = {
  ...ledgerInfo,
  status: rpc.Api.GetTransactionStatus.NOT_FOUND,
};

describe('submit', () => {
  const tx = assembled(1000n);

  it('returns once the transaction is queued', async () => {
    const server = scripted([sendAnswer('PENDING')]);
    await submit(server, tx, 'buy', noWait);
    assert.equal(server.sends, 1);
  });

  it('sends again on TRY_AGAIN_LATER instead of polling for a transaction nobody accepted', async () => {
    const server = scripted([
      sendAnswer('TRY_AGAIN_LATER'),
      sendAnswer('TRY_AGAIN_LATER'),
      sendAnswer('PENDING'),
    ]);
    await submit(server, tx, 'buy', noWait);
    assert.equal(server.sends, 3);
  });

  it('gives up on TRY_AGAIN_LATER after a bounded number of tries, and says it is safe to rerun', async () => {
    const server = scripted(Array.from({ length: 10 }, () => sendAnswer('TRY_AGAIN_LATER')));
    await assert.rejects(
      submit(server, tx, 'buy', noWait),
      /buy could not be submitted in 5 attempts: the network answered TRY_AGAIN_LATER.*safe to run again/s,
    );
    assert.equal(server.sends, 5);
  });

  it('treats DUPLICATE as queued', async () => {
    const server = scripted([new Error('socket hang up'), sendAnswer('DUPLICATE')]);
    await submit(server, tx, 'buy', noWait);
    assert.equal(server.sends, 2);
  });

  it('reports a refusal with its decoded result code', async () => {
    const server = scripted([
      sendAnswer('ERROR', transactionResult(xdr.TransactionResultResult.txBadAuth())),
    ]);
    await assert.rejects(submit(server, tx, 'transfer_admin', noWait), (e: unknown) => {
      assert.ok(e instanceof CallFailed);
      assert.equal(e.stage, 'submission');
      assert.equal(e.detail.resultCode, 'txBadAuth');
      assert.match(e.message, /transfer_admin was refused by the network: txBadAuth/);
      return true;
    });
    assert.equal(server.sends, 1);
  });

  it('does not call txBadSeq an error when an earlier copy may have landed', async () => {
    const server = scripted([
      new Error('timeout of 30000ms exceeded'),
      sendAnswer('ERROR', transactionResult(xdr.TransactionResultResult.txBadSeq())),
    ]);
    await submit(server, tx, 'buy', noWait);
  });

  it('does call txBadSeq an error when every request was answered', async () => {
    const server = scripted([
      sendAnswer('ERROR', transactionResult(xdr.TransactionResultResult.txBadSeq())),
    ]);
    await assert.rejects(submit(server, tx, 'buy', noWait), /refused by the network: txBadSeq/);
  });

  it('leaves the verdict to confirm when no request was ever answered', async () => {
    const server = scripted(Array.from({ length: 5 }, () => new Error('ECONNRESET')));
    await submit(server, tx, 'buy', noWait);
    assert.equal(server.sends, 5);
  });
});

describe('confirm', () => {
  it('returns the result once the transaction is applied', async () => {
    const success = {
      ...ledgerInfo,
      status: rpc.Api.GetTransactionStatus.SUCCESS,
    } as rpc.Api.GetSuccessfulTransactionResponse;
    const server = scripted([], [notFound, notFound, success]);
    assert.equal(await confirm(server, ledgerInfo.txHash, 'buy', noWait), success);
    assert.equal(server.reads, 3);
  });

  it('reports an on-chain failure with the operation code and the host error', async () => {
    const failed = {
      ...ledgerInfo,
      status: rpc.Api.GetTransactionStatus.FAILED,
      resultXdr: failedWith(xdr.InvokeHostFunctionResult.invokeHostFunctionTrapped()),
      diagnosticEventsXdr: [diagnostic([xdr.ScVal.scvSymbol('error'), authError], authError)],
    } as rpc.Api.GetFailedTransactionResponse;
    const server = scripted([], [failed]);
    await assert.rejects(confirm(server, ledgerInfo.txHash, 'set_price', noWait), (e: unknown) => {
      assert.ok(e instanceof CallFailed);
      assert.equal(e.stage, 'ledger');
      assert.equal(e.detail.resultCode, 'txFailed');
      assert.equal(e.detail.operationCode, 'invokeHostFunctionTrapped');
      assert.deepEqual(e.detail.hostErrors, ['Error(Auth, InvalidAction)']);
      assert.match(
        e.message,
        /set_price failed on-chain: txFailed \/ invokeHostFunctionTrapped \[Error\(Auth, InvalidAction\)\]/,
      );
      return true;
    });
  });

  it('says "never" rather than "not found" once the validity window has passed', async () => {
    const server = scripted([], [notFound]);
    let clock = 0;
    const pacing = {
      sleep: async (ms: number) => {
        clock += ms;
      },
      now: () => clock,
    };
    await assert.rejects(
      confirm(server, ledgerInfo.txHash, 'buy', pacing),
      /buy was submitted but is in no ledger.*never will be.*safe to run again/s,
    );
    // 60 s of validity plus 30 s of grace, polled every 2 s.
    assert.equal(clock, 90_000);
  });
});

describe('mustFailAtSignatureCheck', () => {
  it('accepts a submission refused with txBadAuth', async (t) => {
    t.mock.method(console, 'log', () => {});
    await mustFailAtSignatureCheck('one signature of three', async () => {
      throw new CallFailed('refused', 'submission', { resultCode: 'txBadAuth' });
    });
  });

  it('refuses a failure that merely mentions txBadAuth', async () => {
    await assert.rejects(
      mustFailAtSignatureCheck('one signature of three', async () => {
        throw new Error('RPC is down, and by the way: txBadAuth');
      }),
      /failed, but not on the signature check/,
    );
  });

  it('refuses any other result code', async () => {
    await assert.rejects(
      mustFailAtSignatureCheck('one signature of three', async () => {
        throw new CallFailed('refused', 'submission', { resultCode: 'txInsufficientFee' });
      }),
      /failed, but not on the signature check/,
    );
  });

  it('refuses a call that went through', async () => {
    await assert.rejects(
      mustFailAtSignatureCheck('one signature of three', async () => {}),
      /went through, and it must not have/,
    );
  });
});

describe('onChainWasmHash', () => {
  const holding = (executable: xdr.ContractExecutable | null): rpc.Server => {
    const entries = executable
      ? [
          {
            val: xdr.LedgerEntryData.contractData(
              new xdr.ContractDataEntry({
                ext: xdr.ExtensionPoint.v0(),
                contract: new Contract(CONTRACT).address().toScAddress(),
                key: xdr.ScVal.scvLedgerKeyContractInstance(),
                durability: xdr.ContractDataDurability.persistent,
                val: xdr.ScVal.scvContractInstance(
                  new xdr.ScContractInstance({ executable, storage: null }),
                ),
              }),
            ),
          },
        ]
      : [];
    return { getLedgerEntries: async () => ({ entries }) } as unknown as rpc.Server;
  };

  it('answers in hex, the form the deployment record holds', async () => {
    const hash = new Uint8Array(32).fill(0x0a);
    const server = holding(xdr.ContractExecutable.contractExecutableWasm(hash));
    assert.equal(await onChainWasmHash(server, CONTRACT), '0a'.repeat(32));
  });

  it('is null for a contract that is not there, and refuses one without wasm', async () => {
    assert.equal(await onChainWasmHash(holding(null), CONTRACT), null);
    await assert.rejects(
      onChainWasmHash(holding(xdr.ContractExecutable.contractExecutableStellarAsset()), CONTRACT),
      /not a wasm contract/,
    );
  });
});
