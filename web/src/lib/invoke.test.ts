import {
  Account,
  Address,
  Contract,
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
import {
  type ContractCall,
  exchangeCall,
  registryCall,
  rewardsCall,
  rpcServer,
  saleCall,
} from './chain';
import { txErrorMessage } from './format';
import { invokeContract, type TxPhase } from './tx';
import { kitWallet } from './wallet/adapters/kit';
import { SigningError, type WalletAdapter } from './wallet/port';

const signer = Keypair.random();
const ADDRESS = signer.publicKey();
const RESOURCE_FEE = 100_000n;

/** The RPC server of this build with every call answered here. Nothing leaves the process. */
function fakeRpc(auth: xdr.SorobanAuthorizationEntry[] = []) {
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
    result: { auth, retval: xdr.ScVal.scvVoid() },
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
    [
      'another time window',
      (envelope) =>
        altered(envelope, (tx) =>
          TransactionBuilder.cloneFrom(tx, { timebounds: { minTime: 0, maxTime: 0 } }).build(),
        ),
      /different transaction/,
    ],
    [
      'another amount in the same call',
      (envelope) =>
        altered(envelope, (tx) => {
          const { contractId, method, args } = saleCall('buy', {
            buyer: ADDRESS,
            amount: 3n,
            max_cost: 2_000_000_000n,
          });
          return TransactionBuilder.cloneFrom(tx)
            .clearOperations()
            .addOperation(new Contract(contractId).call(method, ...args))
            .build();
        }),
      /different transaction/,
    ],
    [
      'the same call from another account',
      (envelope) => {
        const other = Keypair.random();
        const tx = TransactionBuilder.fromXDR(envelope, Networks.TESTNET) as Transaction;
        const { contractId, method, args } = buy();
        const swapped = new TransactionBuilder(new Account(other.publicKey(), '41'), {
          fee: tx.fee,
          networkPassphrase: Networks.TESTNET,
          timebounds: tx.timeBounds,
        })
          .addOperation(new Contract(contractId).call(method, ...args))
          .build();
        swapped.sign(other);
        return swapped.toXDR();
      },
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

  /** What a contract call authorizes from the account that is the source of the transaction. */
  const authFor = ({ contractId, method, args }: ContractCall) =>
    new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
      rootInvocation: new xdr.SorobanAuthorizedInvocation({
        function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
          new xdr.InvokeContractArgs({
            contractAddress: new Address(contractId).toScAddress(),
            functionName: method,
            args,
          }),
        ),
        subInvocations: [],
      }),
    });

  const amount = 10_000_000n;
  it.each<[string, ContractCall]>([
    ['the demo KYC', registryCall('register', { user: ADDRESS })],
    ['a purchase', buy()],
    ['a sale back', saleCall('sell', { seller: ADDRESS, amount: 1n, min_payout: amount })],
    ['a new order', exchangeCall('add_order', { seller: ADDRESS, amount: 1n, rate: amount })],
    ['a filled order', exchangeCall('swap_order', { buyer: ADDRESS, order_id: 7n, amount: 1n })],
    ['a closed order', exchangeCall('close_order', { seller: ADDRESS, order_id: 7n })],
    ['held shares', exchangeCall('withdraw_held', { seller: ADDRESS })],
    ['a claim', rewardsCall('claim', { user: ADDRESS })],
    ['a settlement', rewardsCall('settle', { user: ADDRESS })],
    ['a rent round', rewardsCall('deposit', { from: ADDRESS, amount })],
    ['the buyback pool', saleCall('fund_buyback', { from: ADDRESS, amount })],
    ['a halt', registryCall('pause', { caller: ADDRESS })],
    ['a closed sale', saleCall('set_available', { caller: ADDRESS, available: false })],
    ['a closed market', exchangeCall('set_available', { caller: ADDRESS, available: false })],
    [
      'an order the operator closes',
      exchangeCall('close_order_by', { caller: ADDRESS, order_id: 7n }),
    ],
  ])('sends %s when the wallet signed exactly that', async (_, call) => {
    const { sent } = fakeRpc([authFor(call)]);
    let given = '';
    const wallet = kitWallet(
      {
        productName: 'Kit name',
        isAvailable: async () => true,
        getAddress: async () => ({ address: ADDRESS }),
        getNetwork: async () => ({ network: 'TESTNET', networkPassphrase: Networks.TESTNET }),
        signTransaction: async (envelope) => {
          given = envelope;
          return { signedTxXdr: altered(envelope, (tx) => tx) };
        },
      },
      {
        id: 'fake',
        name: 'Fake',
        url: 'https://wallet.example',
        accountKind: 'classic',
        networks: 'any',
      },
    );
    const hash = await invokeContract(call, { publicKey: ADDRESS, wallet });
    const prepared = TransactionBuilder.fromXDR(given, Networks.TESTNET) as Transaction;
    expect(hash).toBe(xdr.encodeBytes(prepared.hash(), 'hex'));
    expect(sent).toHaveLength(1);
    const [operation] = (sent[0] as Transaction).operations;
    expect(operation).toMatchObject({ type: 'invokeHostFunction', auth: [expect.anything()] });
    expect(sent[0]?.signatures).toHaveLength(1);
  });

  it('tells the user that a changed transaction was not sent', async () => {
    fakeRpc();
    const error = await invokeContract(buy(), {
      publicKey: ADDRESS,
      wallet: walletThat(async (envelope) =>
        altered(envelope, (tx) => TransactionBuilder.cloneFrom(tx, { fee: '999999' }).build()),
      ),
    }).catch((e: unknown) => e);
    expect(txErrorMessage(error)).toBe(
      'Fake did not sign this transaction: it returned a different transaction. This app sent nothing.',
    );
  });
});
