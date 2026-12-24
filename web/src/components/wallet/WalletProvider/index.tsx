'use client';

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AccountModal } from '@/components/wallet/AccountModal';
import { ConnectModal } from '@/components/wallet/ConnectModal';
import { STORAGE_KEYS } from '@/config/storage';
import { readFailure, useShareBalance, useXlmBalance } from '@/hooks/useChainData';
import {
  connectFreighter,
  isFreighterInstalled,
  restoreFreighter,
  watchFreighter,
} from '@/lib/freighter';
import {
  CONNECTING,
  NO_SESSION,
  type Session,
  sessionAfter,
  sessionFor,
  type WalletStatus,
} from '@/lib/session';

export type { WalletStatus };

/** useLayoutEffect on the client (flips UI into the "restoring" state before
 *  the first paint, so nothing flashes), plain useEffect during prerender. */
const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

interface WalletContextValue {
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
  /** Forget the session locally; Freighter keeps the site allowed. */
  disconnect: () => void;
  /** Re-run the Freighter access prompt to pick another account. */
  switchWallet: () => Promise<void>;
}

const WalletContext = createContext<WalletContextValue | null>(null);

export function useWallet(): WalletContextValue {
  const ctx = useContext(WalletContext);
  if (!ctx) throw new Error('useWallet must be used inside <WalletProvider>');
  return ctx;
}

/** The flag that makes the next page load restore the session silently. */
const remembered = {
  get(): boolean {
    try {
      return localStorage.getItem(STORAGE_KEYS.wallet) === 'freighter';
    } catch {
      return false;
    }
  },
  set(on: boolean): void {
    try {
      if (on) localStorage.setItem(STORAGE_KEYS.wallet, 'freighter');
      else localStorage.removeItem(STORAGE_KEYS.wallet);
    } catch {
      /* private mode - the session just won't survive a refresh */
    }
  },
};

export function WalletProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session>(NO_SESSION);
  const [installed, setInstalled] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const { status, address, network } = session;

  /**
   * Counts every attempt to change the session. Connecting, restoring and
   * switching each wait on the extension, and the user can start another - or
   * disconnect - before the first answers. An answer is applied only if no
   * later attempt has begun, so a slow restore can never overwrite the account
   * the user picked in the meantime.
   */
  const attempt = useRef(0);

  // Both balances are cached under the address they belong to: switching
  // account starts from "unknown", never from the previous wallet's numbers.
  const xlm = useXlmBalance(address);
  const shares = useShareBalance(address);

  // Detect the extension right after page load, so by the time the user
  // opens the modal the answer is usually already known (no button pop-in).
  useEffect(() => {
    isFreighterInstalled().then(setInstalled);
  }, []);

  // Reconnect silently after a refresh: only when the user connected before
  // and the site is still allowed in Freighter (never pops a dialog).
  // Layout effect: the restoring state is set before the first paint, so the
  // header chip and the two-column layout render as skeletons instead of
  // flashing the disconnected UI and jumping a moment later.
  useIsoLayoutEffect(() => {
    if (!remembered.get()) return;
    const id = ++attempt.current;
    setRestoring(true);
    setSession(CONNECTING);
    restoreFreighter().then((result) => {
      // Whatever superseded this attempt has taken the flag down itself.
      if (attempt.current !== id) return;
      setRestoring(false);
      if (!result.ok) {
        remembered.set(false);
        setSession(NO_SESSION);
        return;
      }
      setSession(sessionFor(result.address, result.network));
    });
  }, []);

  // Follow the extension while a session is live: the account or network can
  // change there without this page being told, and a transaction built for
  // the old account would be offered to the new one to sign.
  const live = status === 'connected' || status === 'wrong-network';
  useEffect(() => {
    if (!live) return;
    return watchFreighter((seen) => setSession((current) => sessionAfter(current, seen)));
  }, [live]);

  const refetchXlm = xlm.refetch;
  const refetchShares = shares.refetch;
  const refreshBalances = useCallback(async (): Promise<string | null> => {
    if (!address) return null;
    const [balance] = await Promise.all([refetchXlm(), refetchShares()]);
    return balance.data ?? null;
  }, [address, refetchXlm, refetchShares]);

  const openConnectModal = useCallback(() => {
    setError(null);
    setModalOpen(true);
    // Re-check on every open - the user may have just installed the
    // extension without reloading the page.
    isFreighterInstalled().then(setInstalled);
  }, []);

  const closeConnectModal = useCallback(() => setModalOpen(false), []);

  const openAccountModal = useCallback(() => setAccountOpen(true), []);

  /** Local sign-out. Freighter has no "revoke" API - the site stays allowed
   *  there, so reconnecting is one click and needs no popup. */
  const disconnect = useCallback(() => {
    attempt.current++;
    setRestoring(false);
    remembered.set(false);
    setAccountOpen(false);
    setError(null);
    setSession(NO_SESSION);
  }, []);

  const connect = useCallback(async () => {
    const id = ++attempt.current;
    setRestoring(false);
    setSession(CONNECTING);
    setError(null);
    const result = await connectFreighter();
    if (attempt.current !== id) return;
    if (!result.ok) {
      setSession(NO_SESSION);
      setError(result.message);
      return;
    }
    remembered.set(true);
    // The modal notices 'connected' and closes itself through its exit
    // animation - do not unmount it abruptly here.
    setSession(sessionFor(result.address, result.network));
  }, []);

  /** Freighter's access prompt lets the user pick a different account -
   *  that is the whole "switch wallet" flow (there is no account API). */
  const switchWallet = useCallback(async () => {
    const id = ++attempt.current;
    setError(null);
    const result = await connectFreighter();
    if (attempt.current !== id) return;
    if (!result.ok) {
      // Declined: the session the user already had is still the right one.
      setError(result.message);
      return;
    }
    const next = sessionFor(result.address, result.network);
    setAccountOpen(false);
    setSession(next);
    // On the wrong network there is no address any more, and so no account
    // sheet to say why. The connect modal is where that notice lives.
    if (next.status === 'wrong-network') setModalOpen(true);
  }, []);

  const xlmBalance = xlm.data;
  const shareBalance = shares.data ?? null;
  const balanceError =
    readFailure(xlm, 'your XLM balance') ?? readFailure(shares, 'your share balance');

  const value = useMemo(
    () => ({
      status,
      address,
      network,
      installed,
      error,
      restoring,
      xlmBalance,
      shareBalance,
      balanceError,
      refreshBalances,
      openConnectModal,
      openAccountModal,
      disconnect,
      switchWallet,
    }),
    [
      status,
      address,
      network,
      installed,
      error,
      restoring,
      xlmBalance,
      shareBalance,
      balanceError,
      refreshBalances,
      openConnectModal,
      openAccountModal,
      disconnect,
      switchWallet,
    ],
  );

  return (
    <WalletContext.Provider value={value}>
      {children}
      {modalOpen && (
        <ConnectModal
          installed={installed}
          status={status}
          network={network}
          error={error}
          onConnect={connect}
          onClose={closeConnectModal}
        />
      )}
      {accountOpen && address && (
        <AccountModal
          address={address}
          xlmBalance={xlmBalance}
          shareBalance={shareBalance}
          balanceError={balanceError}
          onRetryBalances={refreshBalances}
          error={error}
          onSwitch={switchWallet}
          onDisconnect={disconnect}
          onClose={() => setAccountOpen(false)}
        />
      )}
    </WalletContext.Provider>
  );
}
