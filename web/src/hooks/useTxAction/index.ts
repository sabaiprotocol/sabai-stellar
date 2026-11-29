'use client';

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

/**
 * Sign and submit one contract call from the connected wallet, tracking the
 * state a form renders from. Every write in the app goes through this hook, so
 * the phases, the error wording and the double-submit guard exist once.
 */
export function useTxAction<T = void>() {
  const { address } = useWallet();
  const [state, setState] = useState<TxState<T>>({ step: 'idle' });
  // State updates land a render later than a second click can: the ref is
  // what actually keeps one button press from becoming two transactions.
  const inFlight = useRef(false);

  const run = useCallback(
    async (call: ContractCall, meta: T): Promise<string | null> => {
      if (inFlight.current) return null;
      if (!address) {
        setState({ step: 'error', message: 'Connect a wallet first.', meta });
        return null;
      }
      inFlight.current = true;
      setState({ step: 'signing', phase: 'preparing', meta });
      try {
        const hash = await invokeContract(call, {
          publicKey: address,
          onPhase: (phase) => setState({ step: 'signing', phase, meta }),
        });
        setState({ step: 'done', hash, meta });
        return hash;
      } catch (e) {
        setState({ step: 'error', message: txErrorMessage(e), meta });
        return null;
      } finally {
        inFlight.current = false;
      }
    },
    [address],
  );

  const reset = useCallback(() => setState({ step: 'idle' }), []);

  return {
    state,
    busy: state.step === 'signing',
    /** What the button says while it works, or null when it is not working. */
    label: state.step === 'signing' ? TX_PHASE_LABEL[state.phase] : null,
    run,
    reset,
  };
}
