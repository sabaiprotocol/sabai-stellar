import type { ModuleInterface } from '@creit.tech/stellar-wallets-kit/types';
import {
  type ConnectResult,
  SigningError,
  type WalletAdapter,
  type WalletCapabilities,
} from '../port';
import type { WalletSighting } from '../session';

/** The part of a Stellar Wallets Kit module that this adapter calls. */
export type KitModule = Pick<
  ModuleInterface,
  'productName' | 'isAvailable' | 'getAddress' | 'getNetwork' | 'signTransaction'
>;

/** The code a wallet gives a request the user turned down (SEP-43). */
const DECLINED = -4;

/** How often the wallet is asked which account and network are active. */
const WATCH_INTERVAL_MS = 3000;

/**
 * A wallet of Stellar Wallets Kit, behind the app's own interface.
 *
 * Takes the kit's wallet module and not its `StellarWalletsKit` class. That
 * class keeps the address in a second place, writes it to localStorage and sets
 * styles on the page; the session here is `WalletProvider`'s alone.
 */
export function kitWallet(
  module: KitModule,
  {
    id,
    name,
    url,
    ...capabilities
  }: { id: string; name: string; url: string } & WalletCapabilities,
): WalletAdapter {
  /**
   * A module rejects with `{ code, message }`, which is not an `Error`. Its
   * texts use the kit's name for the wallet, and the app shows its own.
   */
  function problemOf(e: unknown): { code: number | null; message: string } {
    const { code, message } = (typeof e === 'object' && e !== null ? e : {}) as {
      code?: unknown;
      message?: unknown;
    };
    return {
      code: typeof code === 'number' ? code : null,
      message:
        typeof message === 'string' && message
          ? message.replaceAll(module.productName, name)
          : `${name} did not respond`,
    };
  }

  async function read(skipRequestAccess: boolean): Promise<ConnectResult> {
    try {
      const { address } = await module.getAddress({ skipRequestAccess });
      if (!address) return { ok: false, message: `${name} gave no address` };
      const { network, networkPassphrase } = await module.getNetwork();
      return { ok: true, address, network: { name: network, passphrase: networkPassphrase } };
    } catch (e) {
      return { ok: false, message: problemOf(e).message };
    }
  }

  return {
    id,
    name,
    url,
    capabilities,
    available: () => module.isAvailable().catch(() => false),
    connect: () => read(false),
    restore: () => read(true),

    // Wallets have no event for a change of account or network, so they are
    // asked again and again, with calls that never open a prompt.
    watch(onSighting) {
      let stopped = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const look = async () => {
        const seen = await read(true);
        // An answer that was on its way when the watch ended is dropped.
        if (stopped) return;
        onSighting(sightingOf(seen));
        timer = setTimeout(look, WATCH_INTERVAL_MS);
      };
      void look();
      return () => {
        stopped = true;
        clearTimeout(timer);
      };
    },

    async signTransaction(xdr, options) {
      let signed: string | undefined;
      try {
        ({ signedTxXdr: signed } = await module.signTransaction(xdr, options));
      } catch (e) {
        const { code, message } = problemOf(e);
        throw new SigningError(name, message, code === DECLINED);
      }
      if (!signed) throw new SigningError(name, `${name} returned no signed transaction.`, false);
      return signed;
    },
  };
}

function sightingOf(seen: ConnectResult): WalletSighting {
  return seen.ok
    ? { address: seen.address, network: seen.network, failed: false }
    : { address: '', network: { name: '', passphrase: '' }, failed: true };
}
