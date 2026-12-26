import { VarialModule } from '@creit.tech/stellar-wallets-kit/modules/varial';
import { NETWORK_PASSPHRASE } from '@/config/network';
import { kitWallet } from './adapters/kit';
import type { WalletAdapter } from './port';

/** Every wallet the app can work with, on any network. */
const KNOWN: readonly [WalletAdapter, ...WalletAdapter[]] = [
  // Freighter got the name Varial in October 2026. The extension is the same, so
  // the app shows both names. The id stays: it restores saved sessions.
  kitWallet(new VarialModule(), {
    id: 'freighter',
    name: 'Varial (Freighter)',
    url: 'https://varialwallet.com/',
    accountKind: 'classic',
    networks: 'any',
  }),
];

/** The wallets that can sign for a network. */
export function walletsFor(
  passphrase: string,
  known: readonly WalletAdapter[] = KNOWN,
): WalletAdapter[] {
  return known.filter(
    ({ capabilities: { networks } }) => networks === 'any' || networks.includes(passphrase),
  );
}

/** The wallet the app offers. The connect window shows one until there are more. */
export const WALLET: WalletAdapter = walletsFor(NETWORK_PASSPHRASE)[0] ?? KNOWN[0];
