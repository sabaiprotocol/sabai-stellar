'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useRef, useState } from 'react';
import { useWallet } from '@/components/WalletProvider';
import type { ContractCall } from '@/lib/calls';
import { txErrorMessage } from '@/lib/format';
import { invokeContract, TX_PHASE_LABEL, type TxPhase } from '@/lib/tx';

/**
 * `meta` is whatever the caller wants to keep next to the call: the amount at
 * the moment of signing, which the form may have moved on from by the time the
 * transaction lands, or which of several buttons started it.
 */
export type TxState<T> =
  | { step: 'idle' }
  | { step: 'signing'; phase: TxPhase; meta: T }
  | { step: 'done'; hash: string; meta: T }
  | { step: 'error'; message: string; meta: T };

const IDLE = { step: 'idle' } as const;

/**
 * Sign and submit one contract call from the connected wallet, tracking the
 * state a form renders from. Every write in the app goes through this hook, so
 * the phases, the error wording, the double-submit guard and the refresh that
 * follows a confirmed transaction exist once.
 */
export function useTxAction<T = void>() {
  const { address } = useWallet();
  const queryClient = useQueryClient();
  /** The last call, and the wallet that made it. */
  const [last, setLast] = useState<{ by: string | null; tx: TxState<T> }>({
    by: null,
    tx: IDLE,
  });
  // State updates land a render later than a second click can: the ref is
  // what actually keeps one button press from becoming two transactions.
  const inFlight = useRef(false);

  const run = useCallback(
    async (call: ContractCall, meta: T): Promise<string | null> => {
      if (inFlight.current) return null;
      const by = address;
      const set = (tx: TxState<T>) => setLast({ by, tx });
      if (!by) {
        set({ step: 'error', message: 'Connect a wallet first.', meta });
        return null;
      }
      inFlight.current = true;
      set({ step: 'signing', phase: 'preparing', meta });
      try {
        const hash = await invokeContract(call, {
          publicKey: by,
          onPhase: (phase) => set({ step: 'signing', phase, meta }),
        });
        set({ step: 'done', hash, meta });
        // A purchase moves the inventory, two balances, the rewards position
        // and the fee account at once. Rather than each form guessing which
        // reads its call touched, everything is marked stale and whatever is
        // on screen re-reads itself.
        void queryClient.invalidateQueries();
        return hash;
      } catch (e) {
        set({ step: 'error', message: txErrorMessage(e), meta });
        return null;
      } finally {
        inFlight.current = false;
      }
    },
    [address, queryClient],
  );

  // An outcome belongs to the wallet that signed it: after a switch, "you
  // bought 3 shares" would be about somebody else. A call still waiting on
  // its signature stays visible - it has not had an outcome yet.
  const state: TxState<T> = last.tx.step === 'signing' || last.by === address ? last.tx : IDLE;

  return {
    state,
    busy: state.step === 'signing',
    /** What the button says while it works, or null when it is not working. */
    label: state.step === 'signing' ? TX_PHASE_LABEL[state.phase] : null,
    run,
  };
}
