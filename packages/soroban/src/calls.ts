import type { xdr } from '@stellar/stellar-sdk';
import type { AssembledTransaction, MethodOptions } from '@stellar/stellar-sdk/contract';
import type { SorobanClients } from './clients.ts';

/** One contract invocation, encoded and ready for the write path in tx/build. */
export interface ContractCall {
  contractId: string;
  method: string;
  args: xdr.ScVal[];
}

/**
 * The argument object a generated binding method takes, or `never` for a
 * method that takes none (those are views, and views are not submitted).
 */
type ArgsOf<Client, Method extends keyof Client> = Client[Method] extends (
  args: infer Args,
  options?: MethodOptions,
) => Promise<AssembledTransaction<infer _Result>>
  ? undefined extends Args
    ? never
    : Args
  : never;

/** The methods of a generated client that take an argument object. */
type MethodOf<Client> = {
  [Method in keyof Client & string]: [ArgsOf<Client, Method>] extends [never] ? never : Method;
}[keyof Client & string];

/** What every generated client carries: its contract spec and its address. */
interface GeneratedClient {
  readonly spec: { funcArgsToScVals(name: string, args: object): xdr.ScVal[] };
  readonly options: { contractId: string };
}

/**
 * Typed call builder for one contract.
 *
 * Writes cannot use the generated methods themselves - those simulate and
 * submit without padding the resource fee (see tx/build). What they can use is
 * everything the bindings know about the interface: the method name is checked
 * against the client's own methods, the argument object against that method's
 * parameter type, and the encoding is done by the client's contract spec. A
 * method renamed or removed in the contract stops compiling here once the
 * bindings are regenerated, instead of failing in a user's wallet.
 */
function callsTo<Client extends GeneratedClient>(client: () => Client) {
  return <Method extends MethodOf<Client>>(
    method: Method,
    args: ArgsOf<Client, Method> & object,
  ): ContractCall => {
    const { spec, options } = client();
    return {
      contractId: options.contractId,
      method,
      args: spec.funcArgsToScVals(method, args),
    };
  };
}

/** The typed call builders of one deployment, a contract each. */
export function contractCalls(clients: SorobanClients) {
  return {
    saleCall: callsTo(clients.sale),
    exchangeCall: callsTo(clients.exchange),
    rewardsCall: callsTo(clients.rewards),
    registryCall: callsTo(clients.registry),
  };
}
