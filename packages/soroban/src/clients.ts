import { Client as AssetSaleClient } from '@sabai/bindings-asset-sale';
import { Client as ExchangeClient } from '@sabai/bindings-exchange';
import { Client as RegistryClient } from '@sabai/bindings-registry';
import { Client as RewardsClient } from '@sabai/bindings-rewards';
import { Client as ShareTokenClient } from '@sabai/bindings-share-token';
import type { ContractKey, Network } from '@sabai/chain';
import { rpc } from '@stellar/stellar-sdk';

/** Build on first use, then hand back the same instance. */
function once<T>(make: () => T): () => T {
  let made: { value: T } | undefined;
  return () => {
    made ??= { value: make() };
    return made.value;
  };
}

/** RPC and the five contracts of one deployment. Each is built on first use. */
export interface SorobanClients {
  rpc(): rpc.Server;
  sale(): AssetSaleClient;
  shares(): ShareTokenClient;
  rewards(): RewardsClient;
  exchange(): ExchangeClient;
  registry(): RegistryClient;
}

/**
 * One client per contract, shared by every caller.
 *
 * No `publicKey`, on purpose. Given one, the bindings fetch that account
 * before every simulation to learn its sequence number - a round trip a view
 * has no use for. Without it they simulate from the all-zero account, which
 * is all a read needs. Writes do not go through these methods at all:
 * tx/build builds and pads them, and takes only the argument encoding from the
 * client's contract spec (calls.ts).
 */
export function sorobanClients(
  { passphrase, rpcUrl }: Pick<Network, 'passphrase' | 'rpcUrl'>,
  contracts: Readonly<Record<ContractKey, string>>,
): SorobanClients {
  const on = (contractId: string) => ({ networkPassphrase: passphrase, rpcUrl, contractId });
  return {
    rpc: once(() => new rpc.Server(rpcUrl)),
    sale: once(() => new AssetSaleClient(on(contracts.assetSale))),
    shares: once(() => new ShareTokenClient(on(contracts.shareToken))),
    rewards: once(() => new RewardsClient(on(contracts.rewards))),
    exchange: once(() => new ExchangeClient(on(contracts.exchange))),
    registry: once(() => new RegistryClient(on(contracts.registry))),
  };
}
