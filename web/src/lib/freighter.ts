import {
  getAddress,
  getNetwork,
  isAllowed,
  isConnected,
  requestAccess,
  signTransaction,
  WatchWalletChanges,
} from '@stellar/freighter-api';
import type { WalletNetwork, WalletSighting } from './session';

export type ConnectResult =
  | { ok: true; address: string; network: WalletNetwork }
  | { ok: false; message: string };

export function isFreighterInstalled(): Promise<boolean> {
  return isConnected()
    .then((r) => r.isConnected && !r.error)
    .catch(() => false);
}

/**
 * Turn a thrown error into a failed result. The extension is reached over
 * window messages and can reject outright (removed mid-session, an update in
 * progress); callers branch on `ok` and must never be left awaiting a state
 * they set before the call.
 */
async function settled(attempt: () => Promise<ConnectResult>): Promise<ConnectResult> {
  try {
    return await attempt();
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : 'Freighter did not respond' };
  }
}

/** Ask Freighter for access and report which network it is on. Never rejects. */
export function connectFreighter(): Promise<ConnectResult> {
  return settled(async () => {
    const access = await requestAccess();
    if (access.error || !access.address) {
      return { ok: false, message: access.error?.message ?? 'Access to Freighter was declined' };
    }
    const net = await getNetwork();
    if (net.error) {
      return { ok: false, message: net.error.message };
    }
    return {
      ok: true,
      address: access.address,
      network: { name: net.network, passphrase: net.networkPassphrase },
    };
  });
}

/** Silent session restore after a page refresh - no popup. Succeeds only when
 *  the site is already allowed in Freighter (isAllowed/getAddress don't prompt,
 *  unlike requestAccess). Never rejects. */
export function restoreFreighter(): Promise<ConnectResult> {
  return settled(async () => {
    const allowed = await isAllowed();
    if (allowed.error || !allowed.isAllowed) {
      return { ok: false, message: 'Site is no longer allowed in Freighter' };
    }
    const addr = await getAddress();
    if (addr.error || !addr.address) {
      return { ok: false, message: 'No address available' };
    }
    const net = await getNetwork();
    if (net.error) {
      return { ok: false, message: net.error.message };
    }
    return {
      ok: true,
      address: addr.address,
      network: { name: net.network, passphrase: net.networkPassphrase },
    };
  });
}

/** How often the extension is asked which account and network are active. */
const WATCH_INTERVAL_MS = 3000;

/**
 * Report Freighter's active account and network whenever they change.
 *
 * The extension has no event for this - its own watcher polls with calls that
 * never open a prompt. Returns the function that stops it.
 */
export function watchFreighter(onSighting: (seen: WalletSighting) => void): () => void {
  const watcher = new WatchWalletChanges(WATCH_INTERVAL_MS);
  // `stop()` only keeps the watcher from scheduling its next look; one that is
  // already in flight still reports, so that last answer is dropped here.
  let stopped = false;
  watcher.watch((seen) => {
    if (stopped) return;
    onSighting({
      address: seen.address,
      network: { name: seen.network, passphrase: seen.networkPassphrase },
      failed: Boolean(seen.error),
    });
  });
  return () => {
    stopped = true;
    watcher.stop();
  };
}

export { signTransaction };
