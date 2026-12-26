'use client';

import { createContext, useContext } from 'react';
import type { WalletAdapter } from '@/lib/wallet/port';
import type { WalletStatus } from '@/lib/wallet/session';

/** The wallet session, as `WalletProvider` publishes it. */
export interface WalletContextValue {
  /** The wallet that connects and signs. Its name is in every text about it. */
  wallet: WalletAdapter;
  status: WalletStatus;
  /** Set only while connected on the right network. */
  address: string | null;
  network: string | null;
  /** null = not checked yet, false = extension missing */
  installed: boolean | null;
  error: string | null;
  /** True while a previous session is being restored after a refresh -
   *  the UI keeps the "connected" geometry with skeletons to avoid jumps. */
  restoring: boolean;
  /** XLM via Horizon. undefined = not known (still loading, or the read
   *  failed); null = Horizon says the account is not funded. */
  xlmBalance: string | null | undefined;
  /** null = not known yet. */
  shareBalance: bigint | null;
  /** Set when a balance could not be read, so "unknown" is not shown as zero. */
  balanceError: string | null;
  /** Resolves with the XLM balance it just read, so a caller that has only
   *  submitted a funding transaction can poll for the account appearing. */
  refreshBalances: () => Promise<string | null>;
  openConnectModal: () => void;
  /** Account sheet of the connected wallet (copy / explorer / switch / disconnect). */
  openAccountModal: () => void;
  /** Forget the session locally; the wallet keeps the site allowed. */
  disconnect: () => void;
  /** Re-run the wallet's access prompt to pick another account. */
  switchWallet: () => Promise<void>;
}

export const WalletContext = createContext<WalletContextValue | null>(null);

export function useWallet(): WalletContextValue {
  const ctx = useContext(WalletContext);
  if (!ctx) throw new Error('useWallet must be used inside <WalletProvider>');
  return ctx;
}
