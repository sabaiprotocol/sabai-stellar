import { TESTNET } from '@sabai/chain';
import { Address, Keypair, nativeToScVal, type xdr } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';
import { type ContractCall, contractCalls, sorobanClients } from '../src/index.ts';
import { CONTRACTS } from './deployment.ts';

const { saleCall, exchangeCall, rewardsCall, registryCall } = contractCalls(
  sorobanClients(TESTNET, CONTRACTS),
);

const WHO = Keypair.random().publicKey();

const addr = (address: string) => Address.fromString(address).toScVal();
const i128 = (value: bigint) => nativeToScVal(value, { type: 'i128' });
const u64 = (value: bigint) => nativeToScVal(value, { type: 'u64' });
const bool = (value: boolean) => nativeToScVal(value);

const base64 = (values: xdr.ScVal[]) => values.map((v) => v.toXDR('base64'));

/** The call must carry exactly the ScVals the contract's signature declares. */
function expectCall(call: ContractCall, contractId: string, method: string, args: xdr.ScVal[]) {
  expect(call.contractId).toBe(contractId);
  expect(call.method).toBe(method);
  expect(base64(call.args)).toEqual(base64(args));
}

const { assetSale, exchange, rewards, registry } = CONTRACTS;

describe('typed contract calls', () => {
  it('asset-sale', () => {
    expectCall(
      saleCall('buy', { buyer: WHO, amount: 3n, max_cost: 3_000_000_000n }),
      assetSale,
      'buy',
      [addr(WHO), i128(3n), i128(3_000_000_000n)],
    );
    expectCall(
      saleCall('sell', { seller: WHO, amount: 2n, min_payout: 1_900_000_000n }),
      assetSale,
      'sell',
      [addr(WHO), i128(2n), i128(1_900_000_000n)],
    );
    expectCall(
      saleCall('set_available', { caller: WHO, available: false }),
      assetSale,
      'set_available',
      [addr(WHO), bool(false)],
    );
    expectCall(
      saleCall('fund_buyback', { from: WHO, amount: 5_000_000_000n }),
      assetSale,
      'fund_buyback',
      [addr(WHO), i128(5_000_000_000n)],
    );
  });

  it('asset-exchange', () => {
    expectCall(
      exchangeCall('add_order', { seller: WHO, amount: 5n, rate: 1_200_000_000n }),
      exchange,
      'add_order',
      [addr(WHO), i128(5n), i128(1_200_000_000n)],
    );
    expectCall(
      exchangeCall('swap_order', { buyer: WHO, order_id: 7n, amount: 2n }),
      exchange,
      'swap_order',
      [addr(WHO), u64(7n), i128(2n)],
    );
    expectCall(
      exchangeCall('close_order', { seller: WHO, order_id: 7n }),
      exchange,
      'close_order',
      [addr(WHO), u64(7n)],
    );
    expectCall(
      exchangeCall('close_order_by', { caller: WHO, order_id: 7n }),
      exchange,
      'close_order_by',
      [addr(WHO), u64(7n)],
    );
    expectCall(
      exchangeCall('set_available', { caller: WHO, available: true }),
      exchange,
      'set_available',
      [addr(WHO), bool(true)],
    );
  });

  it('rewards-distributor', () => {
    expectCall(rewardsCall('claim', { user: WHO }), rewards, 'claim', [addr(WHO)]);
    expectCall(rewardsCall('settle', { user: WHO }), rewards, 'settle', [addr(WHO)]);
    expectCall(rewardsCall('deposit', { from: WHO, amount: 500_000_000n }), rewards, 'deposit', [
      addr(WHO),
      i128(500_000_000n),
    ]);
  });

  it('compliance-registry', () => {
    expectCall(registryCall('register', { user: WHO }), registry, 'register', [addr(WHO)]);
    expectCall(registryCall('pause', { caller: WHO }), registry, 'pause', [addr(WHO)]);
  });

  it('refuses an argument the contract would not accept', () => {
    expect(() => saleCall('buy', { buyer: 'not-an-address', amount: 1n, max_cost: 1n })).toThrow();
  });

  it('is checked against the bindings at compile time', () => {
    // @ts-expect-error - no such method on the sale contract
    expect(() => saleCall('refund', { buyer: WHO })).toThrow();
    // @ts-expect-error - `max_cost` is required
    expect(() => saleCall('buy', { buyer: WHO, amount: 1n })).toThrow();
    // @ts-expect-error - a view takes no arguments and is not a call to submit
    saleCall('price', {});
    // @ts-expect-error - the order id is a bigint, not a string
    expect(() => exchangeCall('close_order', { seller: WHO, order_id: '7' })).not.toThrow();
  });
});
