import type { ReactNode } from 'react';
import { Notice } from '@/components/UI/Notice';
import type { TxState } from '@/hooks/useTxAction';
import { EXPLORER } from '@/lib/stellar';
import type { TxPhase } from '@/lib/tx';

/** The phases as sentences, for a listener who cannot see the button change. */
const PHASE_ANNOUNCEMENT: Record<TxPhase, string> = {
  preparing: 'Preparing the transaction.',
  signing: 'Waiting for your confirmation in Freighter.',
  settling: 'Signed. Waiting for the network to settle it.',
};

interface Props<T> {
  state: TxState<T>;
  /** The sentence for a confirmed transaction, given what was signed for. */
  success: (meta: T) => ReactNode;
}

/**
 * Everything a form shows about the transaction it started: the phase while
 * it is in flight (for assistive tech - sighted users read it off the button),
 * then the confirmation with its explorer link, or the reason it failed.
 */
export function TxFeedback<T>({ state, success }: Props<T>) {
  return (
    <>
      {/* Mounted from the start: a live region only announces changes made
          after it exists. */}
      <span className='visually-hidden' role='status'>
        {state.step === 'signing' && PHASE_ANNOUNCEMENT[state.phase]}
      </span>

      {state.step === 'done' && (
        <Notice tone='success'>
          <p>{success(state.meta)}</p>
          <TxLink hash={state.hash} />
        </Notice>
      )}

      {state.step === 'error' && <Notice tone='error'>{state.message}</Notice>}
    </>
  );
}

export function TxLink({ hash }: { hash: string }) {
  return (
    <a href={`${EXPLORER}/tx/${hash}`} target='_blank' rel='noreferrer'>
      View the transaction on stellar.expert ↗
    </a>
  );
}
