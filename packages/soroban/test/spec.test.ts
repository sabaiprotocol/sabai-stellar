import type { ContractKey } from '@sabai/chain';
import { Address, Keypair, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';
import { describeEvent, type EventDescription, eventDescriptions } from '../src/index.ts';
import { CONTRACTS } from './deployment.ts';

const ALICE = Keypair.random().publicKey();
const BOB = Keypair.random().publicKey();
const HASH = 'ab'.repeat(32);

const sym = (name: string) => xdr.ScVal.scvSymbol(name);
const addr = (address: string) => Address.fromString(address).toScVal();
const i128 = (value: bigint) => nativeToScVal(value, { type: 'i128' });
const u64 = (value: bigint) => nativeToScVal(value, { type: 'u64' });
const vec = (...values: xdr.ScVal[]) => xdr.ScVal.scvVec(values);
const VOID = xdr.ScVal.scvVoid();

const raw = (contractId: string, topics: xdr.ScVal[], value: xdr.ScVal) => ({
  contractId,
  topics: topics.map((topic) => topic.toXDR('base64')),
  value: value.toXDR('base64'),
});
const describeOf = (key: ContractKey, topics: xdr.ScVal[], value: xdr.ScVal) =>
  describeEvent(CONTRACTS, raw(CONTRACTS[key], topics, value));

/**
 * What each contract's `src/events.rs` declares, written by hand from the Rust
 * source. Topic fields are before the bar, data fields are after it.
 */
const ACCESS = {
  upgraded: 'wasm_hash |',
  operator_changed: 'from | to',
  admin_transferred: 'from | to',
  admin_transfer_started: 'from | to',
  admin_transfer_cancelled: 'admin | cancelled',
};

const layout = ({ topics, data }: EventDescription) =>
  `${topics.map((f) => f.name).join(' ')} | ${data.map((f) => f.name).join(' ')}`.trim();

describe('eventDescriptions', () => {
  const all = eventDescriptions();

  it('has the 56 events of the five contracts, 35 different names', () => {
    const names = Object.values(all).flatMap((events) => [...events.keys()]);
    expect(names).toHaveLength(56);
    expect(new Set(names).size).toBe(35);
  });

  it('has the five access events in each contract', () => {
    for (const events of Object.values(all)) {
      for (const [name, fields] of Object.entries(ACCESS)) {
        const found = events.get(name);
        expect(found && layout(found), name).toBe(fields);
      }
    }
  });

  it('has the money events as the contracts declare them', () => {
    const of = (key: ContractKey, name: string) => {
      const found = all[key].get(name);
      return found && layout(found);
    };
    expect(of('assetSale', 'buy')).toBe('buyer | amount cost commission');
    expect(of('assetSale', 'sell')).toBe('seller | amount payout');
    expect(of('exchange', 'order_added')).toBe('seller | order_id amount rate');
    expect(of('exchange', 'order_swap')).toBe('buyer seller | order_id amount cost payout');
    expect(of('exchange', 'order_closed')).toBe('seller | order_id by_admin');
    expect(of('rewards', 'claim')).toBe('user | amount');
  });
});

describe('describeEvent', () => {
  it('reads every event of every contract from values of the declared types', () => {
    const sample: Record<string, xdr.ScVal> = {
      scSpecTypeAddress: addr(ALICE),
      scSpecTypeBool: xdr.ScVal.scvBool(true),
      scSpecTypeU32: xdr.ScVal.scvU32(7),
      scSpecTypeU64: u64(7n),
      scSpecTypeI128: i128(7n),
      scSpecTypeString: xdr.ScVal.scvString('text'),
      scSpecTypeBytesN: xdr.ScVal.scvBytes(Buffer.from(HASH, 'hex')),
    };
    const candidates = Object.values(sample);
    for (const [key, events] of Object.entries(eventDescriptions()) as [
      ContractKey,
      ReadonlyMap<string, EventDescription>,
    ][]) {
      for (const { name, topics, data, isVec } of events.values()) {
        // The one sample that the reader of the field accepts.
        const samplesOf = (fields: EventDescription['data']) =>
          fields.map((field) => {
            const fits = candidates.filter((value) => field.read(value) !== undefined);
            expect(fits, `${key}.${name}.${field.name}`).toHaveLength(1);
            return fits[0] as xdr.ScVal;
          });
        const values = samplesOf(data);
        const event = describeOf(
          key,
          [sym(name), ...samplesOf(topics)],
          isVec ? vec(...values) : (values[0] ?? VOID),
        );
        expect(event, `${key}.${name}`).toMatchObject({ status: 'decoded', name });
        if (event.status !== 'decoded') continue;
        expect(Object.keys(event.fields)).toEqual([...topics, ...data].map((f) => f.name));
      }
    }
  });

  it('gives the fields and the addresses of a purchase', () => {
    expect(
      describeOf('assetSale', [sym('buy'), addr(ALICE)], vec(i128(2n), i128(2_000n), i128(40n))),
    ).toEqual({
      status: 'decoded',
      name: 'buy',
      accounts: [ALICE],
      fields: { buyer: ALICE, amount: 2n, cost: 2_000n, commission: 40n },
    });
  });

  it('reads the full range of an i128', () => {
    for (const value of [2n ** 127n - 1n, -(2n ** 127n), -1n, 2n ** 64n]) {
      expect(describeOf('rewards', [sym('claim'), addr(ALICE)], vec(i128(value)))).toMatchObject({
        fields: { amount: value },
      });
    }
  });

  it('gives bytes as hex, and an event without data only its topics', () => {
    expect(
      describeOf('registry', [sym('upgraded'), xdr.ScVal.scvBytes(Buffer.from(HASH, 'hex'))], VOID),
    ).toMatchObject({ status: 'decoded', fields: { wasm_hash: HASH } });
  });

  it('finds an address that is only in the data', () => {
    expect(
      describeOf('assetSale', [sym('buyback_funded')], vec(addr(BOB), i128(5n))),
    ).toMatchObject({ accounts: [BOB], fields: { from: BOB, amount: 5n } });
  });

  it('names each address one time, also a contract address', () => {
    const { accounts } = describeOf(
      'exchange',
      [sym('order_swap'), addr(ALICE), addr(CONTRACTS.assetSale)],
      vec(addr(ALICE), xdr.ScVal.scvMap([new xdr.ScMapEntry({ key: addr(BOB), val: VOID })])),
    );
    expect(accounts).toEqual([ALICE, CONTRACTS.assetSale, BOB]);
  });

  it('keeps the same name of two contracts apart', () => {
    const flag = xdr.ScVal.scvBool(true);
    for (const key of ['assetSale', 'exchange'] as const) {
      expect(describeOf(key, [sym('availability_changed')], flag)).toMatchObject({
        status: 'decoded',
        fields: { available: true },
      });
    }
    expect(describeOf('rewards', [sym('availability_changed')], flag).status).toBe('unknown');
  });

  it('accepts a value that a later contract version adds at the end', () => {
    expect(
      describeOf('assetSale', [sym('sell'), addr(ALICE)], vec(i128(2n), i128(190n), i128(1n))),
    ).toMatchObject({ status: 'decoded', fields: { amount: 2n, payout: 190n } });
  });

  it('calls a name that the contract does not declare unknown', () => {
    expect(describeOf('assetSale', [sym('constructor'), addr(ALICE)], VOID)).toEqual({
      status: 'unknown',
      name: 'constructor',
      accounts: [ALICE],
    });
  });

  it('calls an event of another contract unknown', () => {
    const other = raw(ALICE, [sym('buy'), addr(ALICE)], vec(i128(1n), i128(1n), i128(1n)));
    expect(describeEvent(CONTRACTS, other).status).toBe('unknown');
  });

  it.each([
    ['too few data fields', [sym('buy'), addr(ALICE)], vec(i128(1n), i128(100n))],
    ['data that is not a vector', [sym('buy'), addr(ALICE)], i128(1n)],
    ['a missing topic', [sym('buy')], vec(i128(1n), i128(100n), i128(2n))],
    ['another type', [sym('buy'), addr(ALICE)], vec(u64(1n), i128(100n), i128(2n))],
    ['a name that is not a symbol', [i128(1n), addr(ALICE)], vec()],
    ['no topics', [], VOID],
  ])('calls %s failed', (_, topics, value) => {
    expect(describeOf('assetSale', topics, value).status).toBe('failed');
  });

  it('calls XDR that does not parse failed, and keeps what it can read', () => {
    const good = raw(CONTRACTS.assetSale, [sym('buy'), addr(ALICE)], vec());
    expect(describeEvent(CONTRACTS, { ...good, value: 'AAAAzz' })).toMatchObject({
      status: 'failed',
      name: 'buy',
      accounts: [ALICE],
    });
    expect(
      describeEvent(CONTRACTS, { ...good, topics: [good.topics[0] ?? '', '%%'] }),
    ).toMatchObject({ status: 'failed', name: 'buy', accounts: [] });
  });
});
