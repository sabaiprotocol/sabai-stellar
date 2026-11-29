'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTxAction } from '@/hooks/useTxAction';
import { registryCall } from '@/lib/calls';
import { fetchGateStatus, type GateStatus } from '@/lib/stellar';

/** Why the registry is refusing this address, when it is. */
export type BlockedReason = 'kyc' | 'frozen' | 'paused';

/** One sentence per reason, so no screen has to compose its own. */
export const BLOCKED_MESSAGE: Record<BlockedReason, string> = {
  kyc: 'This wallet has not passed the demo KYC yet.',
  frozen:
    'This wallet is suspended by the compliance provider. Its shares are frozen in place and its rent keeps accruing; a suspension is lifted by the provider, not by registering again.',
  paused:
    'The issuer has halted this asset. No shares can move until the halt is lifted. Rent already earned can still be claimed.',
};

function reasonFor(status: GateStatus): BlockedReason | null {
  if (status.allowed) return null;
  if (status.paused) return 'paused';
  if (status.frozen) return 'frozen';
  return 'kyc';
}

/**
 * The shared compliance registry every contract checks before it lets an
 * address hold or move shares - the token included, so there is no
 * wallet-to-wallet way around it. One entry covers every asset the platform
 * issues; in production it is written by a KYC provider rather than the user.
 *
 * `allowed` being false has three different causes and only one of them is the
 * user's to fix, so the hook reports which, rather than sending a suspended
 * investor round the registration loop again.
 */
export function useKycGate(address: string | null) {
  /** null while the answer is still coming back from the chain. */
  const [status, setStatus] = useState<GateStatus | null>(null);
  const tx = useTxAction();

  useEffect(() => {
    if (!address) return;
    let cancelled = false;
    fetchGateStatus(address)
      .then((s) => !cancelled && setStatus(s))
      .catch(
        () =>
          !cancelled &&
          setStatus({ allowed: false, whitelisted: false, frozen: false, paused: false }),
      );
    return () => {
      cancelled = true;
    };
  }, [address]);

  const runTx = tx.run;
  const register = useCallback(async () => {
    if (!address) return;
    if (await runTx(registryCall('register', { user: address }))) {
      setStatus((s) => ({
        allowed: true,
        whitelisted: true,
        frozen: s?.frozen ?? false,
        paused: s?.paused ?? false,
      }));
    }
  }, [address, runTx]);

  return {
    /** null while unknown; otherwise whether the contracts will let this through. */
    whitelisted: status === null ? null : status.allowed,
    /** Which of the three reasons applies, when it is blocked. */
    reason: status === null ? null : reasonFor(status),
    status,
    registering: tx.busy,
    /** What the register button says while it works, or null when idle. */
    registerLabel: tx.label,
    /** null when the last attempt did not fail. */
    error: tx.state.step === 'error' ? tx.state.message : null,
    register,
  };
}
