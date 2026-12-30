import { type ContractKey, TESTNET } from '@sabai/chain';
import { Address, xdr } from '@stellar/stellar-sdk';
import { bytesToHex } from '../bytes.ts';
import { sorobanClients } from '../clients.ts';

/**
 * Every event of the five contracts, described by the contracts.
 *
 * The generated bindings hold the spec of each contract, and the spec holds a
 * description of each event: its name on the ledger, its fields, their types
 * and their location. Thus this file has no table of events to keep in step
 * with `src/events.rs`. A regenerated binding is enough.
 *
 * `decode.ts` is for the app. It gives a meaning to six events and works on
 * events that the SDK parsed. This file is for a process that stores events. It
 * takes the XDR as RPC sends it, and one bad event cannot stop the others.
 */

/** A field of an event. A 64-bit or 128-bit number is a bigint, bytes are hex. */
export type EventFieldValue = string | number | bigint | boolean;

/** An event as `getEvents` sends it: XDR in base64. */
export interface RawContractEvent {
  contractId: string;
  topics: readonly string[];
  value: string;
}

interface EventBase {
  /** The first topic, or null if it is not a readable symbol. */
  name: string | null;
  /** Every `G...` and `C...` address in the topics and the data, each one time. */
  accounts: string[];
}

export type DescribedEvent =
  | (EventBase & { status: 'decoded'; name: string; fields: Record<string, EventFieldValue> })
  /** The contract, or the name, is not in the specs that this build has. */
  | (EventBase & { status: 'unknown'; name: string })
  /** The XDR does not parse, or a field is missing or has a different type. */
  | (EventBase & { status: 'failed'; reason: string });

type ReadValue = (value: xdr.ScVal) => EventFieldValue | undefined;

/** One reader for each field type that the contracts use. Undefined is "another type". */
const READERS: Partial<Record<xdr.ScSpecTypeDef['type'], ReadValue>> = {
  scSpecTypeAddress: (v) => (v.type === 'scvAddress' ? addressText(v.address) : undefined),
  scSpecTypeBool: (v) => (v.type === 'scvBool' ? v.b : undefined),
  scSpecTypeU32: (v) => (v.type === 'scvU32' ? v.u32 : undefined),
  scSpecTypeU64: (v) => (v.type === 'scvU64' ? v.u64 : undefined),
  scSpecTypeI128: (v) =>
    v.type === 'scvI128' ? (BigInt(v.i128.hi) << 64n) + BigInt(v.i128.lo) : undefined,
  scSpecTypeString: (v) => (v.type === 'scvString' ? String(v.str) : undefined),
  scSpecTypeBytesN: (v) => (v.type === 'scvBytes' ? bytesToHex(v.bytes.toBytes()) : undefined),
};

interface Field {
  name: string;
  read: ReadValue;
}

export interface EventDescription {
  name: string;
  topics: Field[];
  data: Field[];
  /** The data is a vector of fields. If false, it is the one field, or nothing. */
  isVec: boolean;
}

function fieldOf(event: string, param: xdr.ScSpecEventParamV0): Field {
  const read = READERS[param.type.type];
  // A new type in a contract needs a reader here. The tests build every
  // description, so this error cannot reach a running process.
  if (!read) throw new Error(`event ${event}: no reader for ${param.type.type}`);
  return { name: String(param.name), read };
}

function describe(event: xdr.ScSpecEventV0): EventDescription {
  const [name, ...morePrefixes] = event.prefixTopics.map(String);
  const format = event.dataFormat.name;
  if (name === undefined || morePrefixes.length > 0 || format === 'scSpecEventDataFormatMap') {
    throw new Error(`event ${String(event.name)}: a layout that this reader does not know`);
  }
  const at = (location: xdr.ScSpecEventParamLocationV0['name']) =>
    event.params.filter((p) => p.location.name === location).map((p) => fieldOf(name, p));
  return {
    name,
    topics: at('scSpecEventParamLocationTopicList'),
    data: at('scSpecEventParamLocationData'),
    isVec: format === 'scSpecEventDataFormatVec',
  };
}

let descriptions: Record<ContractKey, ReadonlyMap<string, EventDescription>> | undefined;

/** The events of each contract, by their name on the ledger. Read on first use. */
export function eventDescriptions(): Record<ContractKey, ReadonlyMap<string, EventDescription>> {
  if (descriptions) return descriptions;
  // The spec is in the client class, and it is the same for each address. A
  // client needs some address, and nothing here sends a request.
  const any = 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM';
  const clients = sorobanClients(TESTNET, {
    registry: any,
    shareToken: any,
    assetSale: any,
    exchange: any,
    rewards: any,
  });
  const read = (client: { spec: { events(): xdr.ScSpecEventV0[] } }) =>
    new Map(
      client.spec
        .events()
        .map((event) => describe(event))
        .map((d) => [d.name, d]),
    );
  descriptions = {
    registry: read(clients.registry()),
    shareToken: read(clients.shares()),
    assetSale: read(clients.sale()),
    exchange: read(clients.exchange()),
    rewards: read(clients.rewards()),
  };
  return descriptions;
}

function addressText(address: xdr.ScAddress): string {
  return Address.fromScAddress(address).toString();
}

/** Adds each account and contract address inside a value. */
function collectAccounts(value: xdr.ScVal, into: Set<string>): void {
  if (value.type === 'scvAddress') {
    const kind = value.address.type;
    if (kind === 'scAddressTypeAccount' || kind === 'scAddressTypeContract') {
      into.add(addressText(value.address));
    }
  } else if (value.type === 'scvVec') {
    for (const item of value.vec ?? []) collectAccounts(item, into);
  } else if (value.type === 'scvMap') {
    for (const { key, val } of value.map ?? []) {
      collectAccounts(key, into);
      collectAccounts(val, into);
    }
  }
}

/** Null if the text is not one complete XDR value. */
function parse(base64: string): xdr.ScVal | null {
  try {
    return xdr.ScVal.fromXDR(base64, 'base64');
  } catch {
    return null;
  }
}

/** A symbol on the ledger has at most 32 of these characters. */
const SYMBOL = /^\w{1,32}$/;

function readFields(
  description: EventDescription,
  topics: readonly xdr.ScVal[],
  value: xdr.ScVal,
): Record<string, EventFieldValue> | string {
  let data: readonly xdr.ScVal[];
  if (!description.isVec) data = [value];
  else if (value.type === 'scvVec') data = value.vec ?? [];
  else return 'the data is not a vector';

  const fields: Record<string, EventFieldValue> = {};
  // More values than fields is not an error. A field that a later contract
  // version adds does not change the ones before it.
  for (const [params, values] of [
    [description.topics, topics],
    [description.data, data],
  ] as const) {
    for (const [i, { name, read }] of params.entries()) {
      const at = values[i];
      if (at === undefined) return `the field ${name} is missing`;
      const field = read(at);
      if (field === undefined) return `the field ${name} has the type ${at.type}`;
      fields[name] = field;
    }
  }
  return fields;
}

/**
 * Gives a name and fields to an event of `contracts`. It never throws: an event
 * that it cannot read is `unknown` or `failed`, and keeps the addresses that it
 * could find.
 */
export function describeEvent(
  contracts: Readonly<Record<ContractKey, string>>,
  event: RawContractEvent,
): DescribedEvent {
  const topics = event.topics.map(parse);
  const value = parse(event.value);

  const found = new Set<string>();
  for (const item of [...topics, value]) if (item) collectAccounts(item, found);
  const accounts = [...found];

  const [first, ...rest] = topics;
  const symbol = first?.type === 'scvSymbol' ? String(first.sym) : '';
  const name = SYMBOL.test(symbol) ? symbol : null;

  if (name === null) return { status: 'failed', name, accounts, reason: 'there is no event name' };
  const readable = rest.filter((topic) => topic !== null);
  if (value === null || readable.length < rest.length) {
    return { status: 'failed', name, accounts, reason: 'the XDR does not parse' };
  }

  const descriptions = eventDescriptions();
  const key = (Object.keys(descriptions) as ContractKey[]).find(
    (k) => contracts[k] === event.contractId,
  );
  const description = key && descriptions[key].get(name);
  if (!description) return { status: 'unknown', name, accounts };

  const fields = readFields(description, readable, value);
  return typeof fields === 'string'
    ? { status: 'failed', name, accounts, reason: fields }
    : { status: 'decoded', name, accounts, fields };
}
