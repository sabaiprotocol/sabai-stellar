import { Address, Keypair, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import {
  type EventsPage,
  LedgerRangeError,
  type PageStart,
  type RpcEvent,
  type RpcHealth,
} from '../src/infra/stellar/stellar-rpc.ts';

export const ALICE = Keypair.random().publicKey();
export const BOB = Keypair.random().publicKey();

const END = 0xffff_ffffn;
const pagingId = (toid: bigint, index: bigint) =>
  `${toid.toString().padStart(19, '0')}-${index.toString().padStart(10, '0')}`;
export const endOf = (ledger: number) => pagingId((BigInt(ledger) << 32n) | END, END);

const symbol = (name: string) => xdr.ScVal.scvSymbol(name);
const address = (value: string) => Address.fromString(value).toScVal();
const i128 = (value: bigint) => nativeToScVal(value, { type: 'i128' });

export const xdrOf = {
  buy: (buyer: string, amount: bigint) => ({
    topics: [symbol('buy'), address(buyer)],
    value: xdr.ScVal.scvVec([i128(amount), i128(amount * 100n), i128(2n)]),
  }),
  fromTheFuture: (user: string) => ({
    topics: [symbol('not_known_yet'), address(user)],
    value: xdr.ScVal.scvVoid(),
  }),
};

/** An event as RPC gives it: the number `index` of the ledger. */
export function rpcEvent(
  contractId: string,
  ledger: number,
  index: number,
  { topics, value }: { topics: xdr.ScVal[]; value: xdr.ScVal },
): RpcEvent {
  return {
    id: pagingId((BigInt(ledger) << 32n) | (1n << 12n), BigInt(index)),
    ledger,
    ledgerClosedAt: '2026-12-26T13:19:15Z',
    contractId,
    txHash: ledger.toString(16).padStart(64, '0'),
    topic: topics.map((topic) => topic.toXDR('base64')),
    value: value.toXDR('base64'),
  };
}

/** RPC with a small chain. It pages, scans and refuses ranges as the real one does. */
export class FakeRpc {
  oldest = 1;
  latest = 1;
  /** The age of the newest ledger, in seconds. */
  age = 5;
  /** The ledgers that one request scans. */
  scan = 100;
  pageLimit = 1_000;
  chain: RpcEvent[] = [];
  starts: PageStart[] = [];
  /** Runs before each answer. It can throw, or change the chain. */
  before: () => void | Promise<void> = () => {};

  async events(contractIds: readonly string[], start: PageStart): Promise<EventsPage> {
    this.starts.push(start);
    await this.before();
    const isCursor = 'cursor' in start;
    const ledger = isCursor
      ? Number(BigInt(start.cursor.split('-')[0] ?? '') >> 32n)
      : start.startLedger;
    if (ledger < this.oldest || ledger > this.latest) {
      throw new LedgerRangeError(this.oldest, this.latest);
    }
    const last = Math.min(ledger + this.scan, this.latest);
    const found = this.chain.filter(
      (e) =>
        contractIds.includes(e.contractId) &&
        e.ledger <= last &&
        (isCursor ? e.id > start.cursor : e.ledger >= ledger),
    );
    const events = found.slice(0, this.pageLimit);
    const isFull = events.length === this.pageLimit;
    const cursor = isFull ? (events.at(-1)?.id ?? '') : endOf(last);
    return { events, cursor, latestLedger: this.latest };
  }

  async health(): Promise<RpcHealth> {
    return {
      oldestLedger: this.oldest,
      latestLedger: this.latest,
      latestLedgerCloseTime: Date.now() / 1_000 - this.age,
    };
  }
}
