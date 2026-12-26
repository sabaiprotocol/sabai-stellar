import { VarialModule } from '@creit.tech/stellar-wallets-kit/modules/varial';
import { Networks } from '@stellar/stellar-sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type KitModule, kitWallet } from './adapters/kit';
import { SigningError, type WalletAdapter } from './port';
import { WALLET, walletsFor } from './registry';
import type { WalletSighting } from './session';

const ADDRESS = 'GALICE';
const TESTNET = { name: 'TESTNET', passphrase: Networks.TESTNET };

function fakeModule(over: Partial<KitModule> = {}): KitModule {
  return {
    productName: 'Kit name',
    isAvailable: async () => true,
    getAddress: async () => ({ address: ADDRESS }),
    getNetwork: async () => ({ network: TESTNET.name, networkPassphrase: TESTNET.passphrase }),
    signTransaction: async (xdr) => ({ signedTxXdr: `signed:${xdr}` }),
    ...over,
  };
}

const adapt = (over?: Partial<KitModule>) =>
  kitWallet(fakeModule(over), {
    id: 'fake',
    name: 'Fake',
    url: 'https://wallet.example',
    accountKind: 'classic',
    networks: 'any',
  });

const rejects = (code: number, message: string) => () => Promise.reject({ code, message });
const options = { networkPassphrase: Networks.TESTNET, address: ADDRESS };

afterEach(() => {
  vi.useRealTimers();
});

describe('connecting through a kit module', () => {
  it('asks for access to connect, and never to restore', async () => {
    const getAddress = vi.fn(async (_params?: { skipRequestAccess?: boolean }) => ({
      address: ADDRESS,
    }));
    const wallet = adapt({ getAddress });
    await expect(wallet.connect()).resolves.toEqual({
      ok: true,
      address: ADDRESS,
      network: TESTNET,
    });
    await wallet.restore();
    expect(getAddress.mock.calls.map(([params]) => params?.skipRequestAccess)).toEqual([
      false,
      true,
    ]);
  });

  it.each([
    [
      'a refusal',
      rejects(-4, 'The user rejected this request.'),
      'The user rejected this request.',
    ],
    ['a wallet without a reason', () => Promise.reject(undefined), 'Fake did not respond'],
    ['an empty address', async () => ({ address: '' }), 'Fake gave no address'],
  ])('turns %s into a result and does not reject', async (_what, getAddress, message) => {
    const wallet = adapt({ getAddress });
    await expect(wallet.connect()).resolves.toEqual({ ok: false, message });
    await expect(wallet.restore()).resolves.toEqual({ ok: false, message });
  });

  it('does not connect when the network is not known', async () => {
    const wallet = adapt({ getNetwork: rejects(-1, 'locked') });
    await expect(wallet.connect()).resolves.toEqual({ ok: false, message: 'locked' });
  });

  it('names the wallet as the app does, whatever the kit calls it', async () => {
    const wallet = adapt({ getAddress: rejects(-3, 'Kit name is not connected') });
    await expect(wallet.connect()).resolves.toEqual({
      ok: false,
      message: `${wallet.name} is not connected`,
    });
  });

  it('reads a wallet that fails the check as not installed', async () => {
    const isAvailable = () => Promise.reject(new Error('gone'));
    await expect(adapt({ isAvailable }).available()).resolves.toBe(false);
  });
});

describe('watching', () => {
  it('reports at once and then every three seconds, without a prompt', async () => {
    vi.useFakeTimers();
    let address = ADDRESS;
    const getAddress = vi.fn(async (_params?: { skipRequestAccess?: boolean }) => ({ address }));
    const seen: WalletSighting[] = [];
    const stop = adapt({ getAddress }).watch((s) => seen.push(s));
    await vi.advanceTimersByTimeAsync(0);
    address = 'GBOB';
    await vi.advanceTimersByTimeAsync(3000);
    stop();
    await vi.advanceTimersByTimeAsync(9000);
    expect(seen.map((s) => s.address)).toEqual([ADDRESS, 'GBOB']);
    expect(getAddress.mock.calls.every(([params]) => params?.skipRequestAccess)).toBe(true);
  });

  it('reports a wallet it cannot read as failed, and goes on', async () => {
    vi.useFakeTimers();
    const seen: WalletSighting[] = [];
    const stop = adapt({ getAddress: rejects(-3, 'locked') }).watch((s) => seen.push(s));
    await vi.advanceTimersByTimeAsync(3000);
    stop();
    expect(seen.map((s) => s.failed)).toEqual([true, true]);
  });

  it('drops an answer that comes after the watch ended', async () => {
    let answer: (value: { address: string }) => void = () => {};
    const seen: WalletSighting[] = [];
    const stop = adapt({
      getAddress: () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    }).watch((s) => seen.push(s));
    stop();
    answer({ address: ADDRESS });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(seen).toEqual([]);
  });
});

describe('signing', () => {
  const failure = async (wallet: WalletAdapter): Promise<SigningError> => {
    const error = await wallet.signTransaction('AAAA', options).catch((e: unknown) => e);
    if (!(error instanceof SigningError)) throw new Error('expected a SigningError');
    return error;
  };

  it('asks for the account and the network it was given', async () => {
    const signTransaction = vi.fn(async () => ({ signedTxXdr: 'BBBB' }));
    await expect(adapt({ signTransaction }).signTransaction('AAAA', options)).resolves.toBe('BBBB');
    expect(signTransaction).toHaveBeenCalledWith('AAAA', options);
  });

  it('tells a refusal by the user from a wallet that failed', async () => {
    const declined = await failure(adapt({ signTransaction: rejects(-4, 'no') }));
    expect(declined).toMatchObject({ wallet: 'Fake', declined: true, message: 'no' });
    const broken = await failure(adapt({ signTransaction: rejects(-1, 'internal') }));
    expect(broken).toMatchObject({ declined: false, message: 'internal' });
  });

  it('refuses an answer without a signed transaction', async () => {
    const empty = await failure(adapt({ signTransaction: async () => ({ signedTxXdr: '' }) }));
    expect(empty).toMatchObject({
      declined: false,
      message: 'Fake returned no signed transaction.',
    });
  });
});

describe('which wallets are offered', () => {
  const on = (networks: readonly string[] | 'any') =>
    kitWallet(fakeModule(), {
      id: 'x',
      name: 'X',
      url: 'https://x.example',
      accountKind: 'classic',
      networks,
    });

  it('leaves out a wallet that cannot sign for the network', () => {
    const everywhere = on('any');
    const mainnetOnly = on([Networks.PUBLIC]);
    expect(walletsFor(Networks.TESTNET, [mainnetOnly, everywhere])).toEqual([everywhere]);
    expect(walletsFor(Networks.PUBLIC, [mainnetOnly, everywhere])).toHaveLength(2);
  });

  it('keeps the id that saved sessions were stored under', () => {
    // The id restores saved sessions, so it keeps the old name of the wallet.
    expect(WALLET.id).toBe('freighter');
    expect(WALLET.name).toBe('Varial (Freighter)');
    expect(WALLET.url).toBe('https://varialwallet.com/');
  });

  it('gives both names of the wallet once in a text of the kit', async () => {
    const module = new VarialModule();
    vi.spyOn(module, 'isAvailable').mockResolvedValue(false);
    const { id, name, url, capabilities } = WALLET;
    const wallet = kitWallet(module, { id, name, url, ...capabilities });
    await expect(wallet.restore()).resolves.toEqual({
      ok: false,
      message: 'Varial (Freighter) is not connected',
    });
  });
});
