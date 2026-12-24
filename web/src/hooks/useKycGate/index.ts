'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { useTxAction } from '@/hooks/useTxAction';
import { registryCall } from '@/lib/calls';
import type { GateStatus } from '@/lib/stellar';
import { readFailure, useGateStatus } from '@/queries/chain';
import { chainKeys } from '@/queries/keys';

/** Why the registry is refusing this address, when it is. */
export type BlockedReason = 'kyc' | 'frozen' | 'paused';

/** One sentence per reason, so no screen has to compose its own. */
export const BLOCKED_MESSAGE: Record<BlockedReason, string> = {
  kyc: 'This wallet has not passed the demo KYC yet.',
  frozen:
    'This wallet is suspended by the compliance provider. Its shares are frozen in place and its rent keeps accruing; a suspension is lifted by the provider, not by registering again.',
  paused:
    'The issuer has halted this asset: no purchase, sale, listing, cancellation or transfer of shares goes through until the halt is lifted. Rent already earned can still be claimed.',
};

export function reasonFor(status: GateStatus): BlockedReason | null {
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
 *
 * A read that fails is none of the three. It is reported as `loadError` and
 * the status stays unknown: answering "not allowed" would show a verified
 * investor the "Pass demo KYC" button every time RPC hiccups.
 */
export function useKycGate(address: string | null) {
  const queryClient = useQueryClient();
  const gate = useGateStatus(address);
  const tx = useTxAction();
  /** null while the answer is still coming back from the chain, or was not given. */
  const status = gate.data ?? null;

  const runTx = tx.run;
  const register = useCallback(async () => {
    if (!address) return;
    if (await runTx(registryCall('register', { user: address }))) {
      // The confirmed registration is the answer; the re-read that follows
      // only replaces it with the same thing. Without this the button would
      // sit there, enabled, until that read comes back.
      queryClient.setQueryData<GateStatus>(chainKeys.gate(address), (previous) => ({
        allowed: !(previous?.frozen ?? false) && !(previous?.paused ?? false),
        whitelisted: true,
        frozen: previous?.frozen ?? false,
        paused: previous?.paused ?? false,
      }));
    }
  }, [address, runTx, queryClient]);

  return {
    /** null while unknown; otherwise whether the contracts will let this through. */
    whitelisted: status === null ? null : status.allowed,
    /** Which of the three reasons applies, when it is blocked. */
    reason: status === null ? null : reasonFor(status),
    status,
    /** Set when the registry could not be asked; `retry` asks again. */
    loadError: status === null ? readFailure(gate, 'your KYC status') : null,
    retry: gate.refetch,
    registering: tx.busy,
    /** What the register button says while it works, or null when idle. */
    registerLabel: tx.label,
    /**
     * null when the last attempt did not fail. Also set when it went out and
     * its outcome is unknown; registering twice is harmless, so the button
     * stays available.
     */
    error: tx.state.step === 'error' || tx.state.step === 'unknown' ? tx.state.message : null,
    /** The transaction to look up when the outcome is unknown. */
    errorHash: tx.state.step === 'unknown' ? tx.state.hash : null,
    register,
  };
}
