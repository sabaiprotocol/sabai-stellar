import {
  BASE_FEE,
  Contract,
  rpc,
  type Transaction,
  TransactionBuilder,
} from '@stellar/stellar-sdk';
import type { ContractCall } from '../calls.ts';
import { assemblePadded } from './fee.ts';

export interface PrepareOptions {
  /** The account that is the source of the transaction. */
  source: string;
  networkPassphrase: string;
  /** How long the built transaction stays valid, in seconds. */
  validForSeconds: number;
}

/** The RPC calls that building a transaction makes. */
export type Simulator = Pick<rpc.Server, 'getAccount' | 'simulateTransaction'>;

/**
 * build -> simulate -> assemble -> PAD THE RESOURCE FEE: everything before the
 * signature.
 *
 * The padding matters: the simulated refundable fee can come in slightly
 * under what execution actually needs (state moves between simulate and
 * apply), and the transaction then fails on-chain with
 * INSUFFICIENT_REFUNDABLE_FEE. The unused part of the refundable fee is
 * returned, so +30% costs little in practice. The generated bindings do not
 * pad - which is why writes go through here and the bindings serve typed
 * views and the argument encoding (calls.ts).
 */
export async function prepareCall(
  server: Simulator,
  call: ContractCall,
  { source, networkPassphrase, validForSeconds }: PrepareOptions,
): Promise<Transaction> {
  const account = await server.getAccount(source);

  const built = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase })
    .addOperation(new Contract(call.contractId).call(call.method, ...call.args))
    .setTimeout(validForSeconds)
    .build();

  const sim = await server.simulateTransaction(built);
  if (!rpc.Api.isSimulationSuccess(sim)) {
    // Carries the contract error code, as `Error(Contract, #N)`.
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
  return assemblePadded(built, sim);
}
