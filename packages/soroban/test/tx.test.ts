import {
  Account,
  BASE_FEE,
  Contract,
  Keypair,
  Networks,
  nativeToScVal,
  rpc,
  SorobanDataBuilder,
  type Transaction,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';
import {
  assemblePadded,
  awaitOutcome,
  type ContractCall,
  EXPIRED_MESSAGE,
  failureMessage,
  OutcomeUnknown,
  type PollPolicy,
  padResourceFee,
  pollPolicyFor,
  prepareCall,
  readStatus,
  refusalMessage,
  refusalOf,
  type Simulator,
  submit,
  type TxLookup,
  type TxNetwork,
  type TxSubmitter,
  validUntilOf,
} from '../src/index.ts';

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
  const envelope = tx.toEnvelope();
  if (envelope.type !== 'envelopeTypeTx' || envelope.v1.tx.ext.type !== 'sorobanData') {
    throw new Error('not a Soroban transaction');
  }
  return envelope.v1.tx.ext.sorobanData.resourceFee;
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
    const budget = xdr.ScVal.scvError(xdr.ScError.sceBudget(xdr.ScErrorCode.scecExceededLimit));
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

describe('refusalOf', () => {
  it('reads ERROR and TRY_AGAIN_LATER as not queued, and nothing else', () => {
    expect(
      refusalOf({ status: 'ERROR', errorResult: refused(xdr.TransactionResultResult.txBadSeq()) }),
    ).toMatch(/out of sequence/);
    expect(refusalOf({ status: 'TRY_AGAIN_LATER' })).toMatch(/did not queue/);
    expect(refusalOf({ status: 'PENDING' })).toBeNull();
    expect(refusalOf({ status: 'DUPLICATE' })).toBeNull();
  });
});

const HASH = 'ab'.repeat(32);
/** The last ledger close time the transaction in these tests can be included at. */
const DEADLINE = 1_800_000_000;

const succeeded: TxLookup = { status: rpc.Api.GetTransactionStatus.SUCCESS };
const notFound = (latestLedgerCloseTime: number): TxLookup => ({
  status: rpc.Api.GetTransactionStatus.NOT_FOUND,
  latestLedgerCloseTime,
});
const failedOnChain = (code: number): TxLookup => ({
  status: rpc.Api.GetTransactionStatus.FAILED,
  resultXdr: failedWith(xdr.InvokeHostFunctionResult.invokeHostFunctionTrapped()),
  diagnosticEventsXdr: [
    diagnostic([xdr.ScVal.scvSymbol('error'), contractError(code)], xdr.ScVal.scvVoid()),
  ],
});

describe('readStatus', () => {
  it('reads an included transaction as its outcome', () => {
    expect(readStatus(succeeded, DEADLINE)).toEqual({ kind: 'succeeded' });
    expect(readStatus(failedOnChain(306), DEADLINE)).toEqual({
      kind: 'failed',
      message: 'Transaction failed on-chain: Error(Contract, #306)',
    });
  });

  it('calls a missing transaction expired only once a ledger closed past its window', () => {
    expect(readStatus(notFound(DEADLINE - 10), DEADLINE)).toEqual({ kind: 'pending' });
    // A ledger closing at the deadline itself may still include it.
    expect(readStatus(notFound(DEADLINE), DEADLINE)).toEqual({ kind: 'pending' });
    expect(readStatus(notFound(DEADLINE + 1), DEADLINE)).toEqual({ kind: 'expired' });
  });
});

/** A getTransaction that plays `answers` back in order; an Error is a call that threw. */
function scripted(answers: (TxLookup | Error)[]) {
  const asked: string[] = [];
  const lookUp = async (hash: string): Promise<TxLookup> => {
    asked.push(hash);
    const next = answers.shift();
    if (next === undefined) throw new Error('asked more often than the test scripted');
    if (next instanceof Error) throw next;
    return next;
  };
  return { asked, lookUp };
}

const POLICY: PollPolicy = { attempts: 8, maxErrors: 3, intervalMs: 2000 };
const noWait = async () => {};
const dropped = () => new Error('502 Bad Gateway');

describe('awaitOutcome', () => {
  it('asks again after a request fails in transit', async () => {
    const rpcAnswers = scripted([dropped(), notFound(DEADLINE - 4), succeeded]);
    await expect(awaitOutcome(HASH, DEADLINE, rpcAnswers.lookUp, POLICY, noWait)).resolves.toBe(
      HASH,
    );
    expect(rpcAnswers.asked).toEqual([HASH, HASH, HASH]);
  });

  it('counts failures in a row, not in total', async () => {
    const answers = [dropped(), dropped(), notFound(DEADLINE - 4), dropped(), dropped(), succeeded];
    const { lookUp } = scripted(answers);
    await expect(awaitOutcome(HASH, DEADLINE, lookUp, POLICY, noWait)).resolves.toBe(HASH);
  });

  it('leaves the outcome unknown, with the hash, once RPC keeps failing', async () => {
    const { lookUp, asked } = scripted([dropped(), dropped(), dropped()]);
    const outcome = awaitOutcome(HASH, DEADLINE, lookUp, POLICY, noWait);
    await expect(outcome).rejects.toBeInstanceOf(OutcomeUnknown);
    await expect(outcome).rejects.toMatchObject({ hash: HASH, validUntil: DEADLINE });
    expect(asked).toHaveLength(POLICY.maxErrors);
  });

  it('leaves the outcome unknown when RPC never sees the window close', async () => {
    const { lookUp } = scripted(Array.from({ length: POLICY.attempts }, () => notFound(DEADLINE)));
    await expect(awaitOutcome(HASH, DEADLINE, lookUp, POLICY, noWait)).rejects.toBeInstanceOf(
      OutcomeUnknown,
    );
  });

  it('says nothing was charged only once the window has provably closed', async () => {
    const { lookUp } = scripted([notFound(DEADLINE - 2), notFound(DEADLINE + 3)]);
    await expect(awaitOutcome(HASH, DEADLINE, lookUp, POLICY, noWait)).rejects.toThrow(
      EXPIRED_MESSAGE,
    );
  });

  it('reports a failure on-chain in the contract’s words', async () => {
    const { lookUp } = scripted([failedOnChain(309)]);
    const outcome = awaitOutcome(HASH, DEADLINE, lookUp, POLICY, noWait);
    await expect(outcome).rejects.toThrow('Transaction failed on-chain: Error(Contract, #309)');
  });

  it('waits between calls, not before the first', async () => {
    const waits: number[] = [];
    const { lookUp } = scripted([succeeded]);
    await awaitOutcome(HASH, DEADLINE, lookUp, POLICY, async (ms) => {
      waits.push(ms);
    });
    expect(waits).toEqual([]);
    const again = scripted([notFound(DEADLINE - 1), succeeded]);
    await awaitOutcome(HASH, DEADLINE, again.lookUp, POLICY, async (ms) => {
      waits.push(ms);
    });
    expect(waits).toEqual([POLICY.intervalMs]);
  });
});

describe('submit', () => {
  const tx = buildCall();
  const hash = xdr.encodeBytes(tx.hash(), 'hex');

  function network(send: TxNetwork['sendTransaction'], answers: (TxLookup | Error)[]) {
    const script = scripted(answers);
    const server: TxNetwork = { sendTransaction: send, getTransaction: script.lookUp };
    return { server, asked: script.asked };
  }

  it('asks for the hash in the form the network knows it by', async () => {
    const { server, asked } = network(async () => ({ status: 'PENDING' }), [succeeded]);
    await submit(tx, server, POLICY, noWait);
    // A byte array printed with `toString('hex')` is "152,148,...", and RPC would
    // never find the transaction it was just sent.
    expect(asked[0]).toMatch(/^[0-9a-f]{64}$/);
  });

  it('follows the hash when the submission fails in transit', async () => {
    const { server, asked } = network(async () => {
      throw new Error('socket hang up');
    }, [succeeded]);
    await expect(submit(tx, server, POLICY, noWait)).resolves.toBe(hash);
    expect(asked).toEqual([hash]);
  });

  it('waits for a queued transaction', async () => {
    const { server } = network(async () => ({ status: 'PENDING' }), [notFound(0), succeeded]);
    await expect(submit(tx, server, POLICY, noWait)).resolves.toBe(hash);
  });

  it('does not wait for a transaction the node refused', async () => {
    const { server, asked } = network(
      async () => ({
        status: 'ERROR',
        errorResult: refused(xdr.TransactionResultResult.txBadSeq()),
      }),
      [],
    );
    await expect(submit(tx, server, POLICY, noWait)).rejects.toThrow(/out of sequence/);
    expect(asked).toEqual([]);
  });

  it('reads the deadline off the transaction itself', () => {
    expect(validUntilOf(tx)).toBe(Number(tx.timeBounds?.maxTime));
    expect(validUntilOf(tx)).toBeGreaterThan(Date.now() / 1000);
  });
});

describe('another way to send', () => {
  it('is followed by its hash on RPC, whatever it says about the outcome', async () => {
    const sent: string[] = [];
    const looked: string[] = [];
    const server: TxNetwork = {
      sendTransaction: async () => {
        throw new Error('must not be called');
      },
      getTransaction: async (hash) => {
        looked.push(hash);
        return failedOnChain(309);
      },
    };
    const relayer: TxSubmitter = {
      submit: async (tx) => {
        sent.push(tx.toXDR());
        return { hash: HASH, validUntil: DEADLINE };
      },
    };
    const tx = buildCall();
    await expect(submit(tx, server, POLICY, noWait, relayer)).rejects.toThrow(/#309/);
    expect(sent).toEqual([tx.toXDR()]);
    expect(looked).toEqual([HASH]);
  });
});

describe('pollPolicyFor', () => {
  it('looks past the validity window', () => {
    const policy = pollPolicyFor(120);
    expect(policy).toEqual({ attempts: 76, maxErrors: 5, intervalMs: 2000 });
    expect((policy.attempts - 1) * policy.intervalMs).toBeGreaterThan(120_000);
  });
});

describe('prepareCall', () => {
  const call: ContractCall = {
    contractId: CONTRACT,
    method: 'buy',
    args: [nativeToScVal(1n, { type: 'i128' })],
  };
  const options = {
    source: SOURCE,
    networkPassphrase: Networks.TESTNET,
    validForSeconds: 120,
  };
  const answering = (sim: rpc.Api.SimulateTransactionResponse): Simulator => ({
    getAccount: async () => new Account(SOURCE, '41'),
    simulateTransaction: async () => sim,
  });

  it('gives back the simulated call with a padded fee, ready to sign', async () => {
    const before = Math.floor(Date.now() / 1000);
    const tx = await prepareCall(answering(simulation(100_000n)), call, options);
    expect(tx.source).toBe(SOURCE);
    expect(tx.sequence).toBe('42');
    expect(tx.networkPassphrase).toBe(Networks.TESTNET);
    expect(tx.signatures).toHaveLength(0);
    expect(resourceFeeOf(tx)).toBe(130_000n);
    expect(validUntilOf(tx)).toBeGreaterThanOrEqual(before + 120);
    expect(validUntilOf(tx)).toBeLessThanOrEqual(before + 125);
  });

  it('stops at a call the contract refuses, and keeps its code', async () => {
    const refusal: rpc.Api.SimulateTransactionErrorResponse = {
      _parsed: true,
      id: '1',
      latestLedger: 1000,
      events: [],
      error: 'HostError: Error(Contract, #306)',
    };
    await expect(prepareCall(answering(refusal), call, options)).rejects.toThrow(
      'Simulation failed: HostError: Error(Contract, #306)',
    );
  });

  it('stops at contract data that needs restoring', async () => {
    const restore: rpc.Api.SimulateTransactionRestoreResponse = {
      ...simulation(100_000n),
      result: { auth: [], retval: xdr.ScVal.scvVoid() },
      restorePreamble: { minResourceFee: '1', transactionData: new SorobanDataBuilder() },
    };
    await expect(prepareCall(answering(restore), call, options)).rejects.toThrow(/needs restoring/);
  });
});
