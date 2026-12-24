import {
  rpc,
  SorobanDataBuilder,
  type Transaction,
  TransactionBuilder,
  type xdr,
} from '@stellar/stellar-sdk';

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
