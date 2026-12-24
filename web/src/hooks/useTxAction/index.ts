'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useRef, useState } from 'react';
import { useWallet } from '@/hooks/useWallet';
import type { ContractCall } from '@/lib/chain';
import { txFailure } from '@/lib/format';
import { confirmTransaction, invokeContract, phaseLabel, type TxPhase } from '@/lib/tx';

/**
 * `meta` is whatever the caller wants to keep next to the call: the amount at
 * the moment of signing, which the form may have moved on from by the time the
 * transaction lands, or which of several buttons started it.
 */
export type TxState<T> =
  | { step: 'idle' }
  | { step: 'signing'; phase: TxPhase; meta: T }
  | { step: 'done'; hash: string; meta: T }
  | { step: 'error'; message: string; meta: T }
  /** Sent, and whether it was included could not be established. */
  | { step: 'unknown'; message: string; hash: string; validUntil: number; meta: T };

const IDLE = { step: 'idle' } as const;

/** The last call, and the wallet that made it. */
export interface LastTx<T> {
  by: string | null;
  tx: TxState<T>;
}

/**
 * Take one call from its first phase to its outcome, reporting each state
 * through `set`. Resolves with the hash once confirmed, or null.
 *
 * `refresh` runs once the call has ended if the transaction went out at all.
 * From then on every ending can have moved the chain: a failed call still paid
 * its fee, and one with no known outcome may have landed.
 */
export async function runTx<T>(
  meta: T,
  attempt: (onPhase: (phase: TxPhase) => void) => Promise<string>,
  set: (tx: TxState<T>) => void,
  refresh: () => void,
): Promise<string | null> {
  let sent = false;
  const onPhase = (phase: TxPhase) => {
    if (phase === 'settling') sent = true;
    set({ step: 'signing', phase, meta });
  };
  try {
    const hash = await attempt(onPhase);
    set({ step: 'done', hash, meta });
    return hash;
  } catch (e) {
    set({ ...txFailure(e), meta });
    return null;
  } finally {
    if (sent) refresh();
  }
}

/**
 * What a form shows of the last call, given who is connected now.
 *
 * An outcome belongs to the wallet that signed it: after a switch, "you bought
 * 3 shares" would be about somebody else. A call still in flight stays
 * visible - it has not had an outcome yet - and so does any outcome while no
 * wallet is connected, since there is nobody else it could be mistaken for.
 */
export function visibleTx<T>(last: LastTx<T>, address: string | null): TxState<T> {
  return last.tx.step === 'signing' || last.by === address || address === null ? last.tx : IDLE;
}

/**
 * Sign and submit one contract call from the connected wallet, tracking the
 * state a form renders from. Every write in the app goes through this hook, so
 * the phases, the error wording, the double-submit guard and the refresh that
 * follows a sent transaction exist once.
 */
export function useTxAction<T = void>() {
  const { address, wallet } = useWallet();
  const queryClient = useQueryClient();
  const [last, setLast] = useState<LastTx<T>>({ by: null, tx: IDLE });
  // State updates land a render later than a second click can: the ref is
  // what actually keeps one button press from becoming two transactions.
  const inFlight = useRef(false);

  const track = useCallback(
    async (
      by: string,
      meta: T,
      attempt: (onPhase: (phase: TxPhase) => void) => Promise<string>,
    ): Promise<string | null> => {
      if (inFlight.current) return null;
      inFlight.current = true;
      try {
        return await runTx(
          meta,
          attempt,
          (tx) => setLast({ by, tx }),
          // A purchase alone moves the inventory, two balances, the rewards
          // position and the fee account. Rather than each form guessing which
          // reads its call touched, everything is marked stale and whatever is
          // on screen re-reads itself.
          () => void queryClient.invalidateQueries(),
        );
      } finally {
        inFlight.current = false;
      }
    },
    [queryClient],
  );

  const run = useCallback(
    async (call: ContractCall, meta: T): Promise<string | null> => {
      if (inFlight.current) return null;
      if (!address) {
        setLast({ by: address, tx: { step: 'error', message: 'Connect a wallet first.', meta } });
        return null;
      }
      return track(address, meta, (onPhase) =>
        invokeContract(call, { publicKey: address, wallet, onPhase }),
      );
    },
    [address, wallet, track],
  );

  /** Ask again about a call whose outcome was left unknown. */
  const recheck = useCallback(async (): Promise<string | null> => {
    const { by, tx } = last;
    if (tx.step !== 'unknown' || !by) return null;
    return track(by, tx.meta, (onPhase) => {
      onPhase('settling');
      return confirmTransaction(tx.hash, tx.validUntil);
    });
  }, [last, track]);

  const state = visibleTx(last, address);

  return {
    state,
    busy: state.step === 'signing',
    /**
     * The last call went out and its outcome is not known. A form whose call
     * is not safe to repeat stays shut until `recheck` settles it.
     */
    unresolved: state.step === 'unknown',
    /** What the button says while it works, or null when it is not working. */
    label: state.step === 'signing' ? phaseLabel(state.phase, wallet.name) : null,
    run,
    recheck,
  };
}
