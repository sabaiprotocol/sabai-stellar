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
import { assemblePadded, padResourceFee } from './tx';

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
