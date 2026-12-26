import {
  Account,
  type FeeBumpTransaction,
  Keypair,
  Networks,
  Operation,
  type rpc,
  SorobanDataBuilder,
  type Transaction,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { rpcServer, saleCall } from './chain';
import { invokeContract, type TxPhase } from './tx';
import { SigningError, type WalletAdapter } from './wallet/port';

const signer = Keypair.random();
const ADDRESS = signer.publicKey();
const RESOURCE_FEE = 100_000n;

/** The RPC server of this build with every call answered here. Nothing leaves the process. */
function fakeRpc() {
  const server = rpcServer();
  const sent: Transaction[] = [];
  const looked: string[] = [];
  vi.spyOn(server, 'getAccount').mockImplementation(async (id) => new Account(id, '41'));
  vi.spyOn(server, 'simulateTransaction').mockResolvedValue({
    _parsed: true,
    id: '1',
    latestLedger: 1000,
    events: [],
    minResourceFee: RESOURCE_FEE.toString(),
    transactionData: new SorobanDataBuilder().setResourceFee(RESOURCE_FEE),
    result: { auth: [], retval: xdr.ScVal.scvVoid() },
  });
  vi.spyOn(server, 'sendTransaction').mockImplementation(async (tx) => {
    sent.push(tx as Transaction);
    return { status: 'PENDING' } as rpc.Api.SendTransactionResponse;
  });
  vi.spyOn(server, 'getTransaction').mockImplementation(async (hash) => {
    looked.push(hash);
    return { status: 'SUCCESS' } as rpc.Api.GetTransactionResponse;
  });
  return { sent, looked };
}

/** A wallet that does nothing but sign, as `signTransaction` says. */
const walletThat = (signTransaction: WalletAdapter['signTransaction']): WalletAdapter => ({
  id: 'fake',
  name: 'Fake',
  url: 'https://wallet.example',
  capabilities: { accountKind: 'classic', networks: 'any' },
  available: async () => true,
  connect: async () => ({ ok: false, message: 'not used' }),
  restore: async () => ({ ok: false, message: 'not used' }),
  watch: () => () => {},
  signTransaction,
});

const buy = () => saleCall('buy', { buyer: ADDRESS, amount: 2n, max_cost: 2_000_000_000n });

afterEach(() => {
  vi.restoreAllMocks();
});

describe('invokeContract', () => {
  it('has the wallet sign for the account and network, and sends what it signed', async () => {
    const { sent, looked } = fakeRpc();
    const phases: TxPhase[] = [];
    const sign = vi.fn<WalletAdapter['signTransaction']>(async (envelope, options) => {
      const tx = TransactionBuilder.fromXDR(envelope, options.networkPassphrase) as Transaction;
      tx.sign(signer);
      return tx.toXDR();
    });

    const hash = await invokeContract(buy(), {
      publicKey: ADDRESS,
      wallet: walletThat(sign),
      onPhase: (phase) => phases.push(phase),
    });

    expect(phases).toEqual(['preparing', 'signing', 'settling']);
    expect(sign).toHaveBeenCalledTimes(1);
    expect(sign.mock.calls[0]?.[1]).toEqual({
      networkPassphrase: Networks.TESTNET,
      address: ADDRESS,
    });
    expect(sent).toHaveLength(1);
    const [tx] = sent as [Transaction];
    expect(tx.source).toBe(ADDRESS);
    // 100 inclusion fee and the simulated resource fee with 30% on top, once.
    expect(tx.fee).toBe('130100');
    expect(tx.signatures).toHaveLength(1);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).toBe(xdr.encodeBytes(tx.hash(), 'hex'));
    expect(looked).toEqual([hash]);
    // The window is what makes "expired, nothing was charged" a safe thing to say.
    const left = Number(tx.timeBounds?.maxTime) - Date.now() / 1000;
    expect(left).toBeGreaterThan(110);
    expect(left).toBeLessThanOrEqual(121);
  });

  it('sends nothing when the wallet gives no signature', async () => {
    const { sent, looked } = fakeRpc();
    const phases: TxPhase[] = [];
    const declined = new SigningError('Fake', 'no', true);
    await expect(
      invokeContract(buy(), {
        publicKey: ADDRESS,
        wallet: walletThat(() => Promise.reject(declined)),
        onPhase: (phase) => phases.push(phase),
      }),
    ).rejects.toBe(declined);
    expect(phases).toEqual(['preparing', 'signing']);
    expect(sent).toEqual([]);
    expect(looked).toEqual([]);
  });

  /** The transaction the wallet was given, changed and signed again. */
  const altered = (
    envelope: string,
    change: (tx: Transaction) => Transaction | FeeBumpTransaction,
  ): string => {
    const tx = change(TransactionBuilder.fromXDR(envelope, Networks.TESTNET) as Transaction);
    tx.sign(signer);
    return tx.toXDR();
  };

  it.each<[string, (envelope: string) => string, RegExp]>([
    [
      'another fee',
      (envelope) =>
        altered(envelope, (tx) => TransactionBuilder.cloneFrom(tx, { fee: '999999' }).build()),
      /different transaction/,
    ],
    [
      'another call',
      (envelope) =>
        altered(envelope, (tx) =>
          TransactionBuilder.cloneFrom(tx)
            .clearOperations()
            .addOperation(Operation.bumpSequence({ bumpTo: '99' }))
            .build(),
        ),
      /different transaction/,
    ],
    [
      'a fee bump around it',
      (envelope) =>
        altered(envelope, (tx) => {
          tx.sign(signer);
          return TransactionBuilder.buildFeeBumpTransaction(signer, '200000', tx, Networks.TESTNET);
        }),
      /different transaction/,
    ],
    ['something unreadable', () => 'not xdr', /unreadable transaction/],
  ])('sends nothing when the wallet returns %s', async (_, answer, message) => {
    const { sent, looked } = fakeRpc();
    const phases: TxPhase[] = [];
    const attempt = invokeContract(buy(), {
      publicKey: ADDRESS,
      wallet: walletThat(async (envelope) => answer(envelope)),
      onPhase: (phase) => phases.push(phase),
    });
    await expect(attempt).rejects.toBeInstanceOf(SigningError);
    await expect(attempt).rejects.toMatchObject({
      declined: false,
      message: expect.stringMatching(message),
    });
    expect(phases).toEqual(['preparing', 'signing']);
    expect(sent).toEqual([]);
    expect(looked).toEqual([]);
  });
});
