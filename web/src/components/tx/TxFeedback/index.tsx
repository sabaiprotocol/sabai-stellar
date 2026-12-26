import type { ReactNode } from 'react';
import { Notice, NoticeAction } from '@/components/UI/Notice';
import { EXPLORER } from '@/config/network';
import type { TxState } from '@/hooks/useTxAction';
import { useWallet } from '@/hooks/useWallet';
import type { TxPhase } from '@/lib/tx';

/** The phases as sentences, for a listener who cannot see the button change. */
const PHASE_ANNOUNCEMENT: Record<TxPhase, (wallet: string) => string> = {
  preparing: () => 'Preparing the transaction.',
  signing: (wallet) => `Waiting for your confirmation in ${wallet}.`,
  settling: () => 'Signed. Waiting for the network to settle it.',
};

interface Props<T> {
  state: TxState<T>;
  /** The sentence for a confirmed transaction, given what was signed for. */
  success: (meta: T) => ReactNode;
  /** Asks the network again about a transaction whose outcome is unknown. */
  onRecheck?: () => unknown;
}

/**
 * Everything a form shows about the transaction it started: the phase while
 * it is in flight (for assistive tech - sighted users read it off the button),
 * then the confirmation with its explorer link, the reason it failed, or - when
 * nobody could tell - the transaction to look up before trying again.
 */
export function TxFeedback<T>({ state, success, onRecheck }: Props<T>) {
  const { wallet } = useWallet();
  return (
    <>
      {/* Mounted from the start: a live region only announces changes made
          after it exists. */}
      <span className='visually-hidden' role='status'>
        {state.step === 'signing' && PHASE_ANNOUNCEMENT[state.phase](wallet.name)}
      </span>

      {state.step === 'done' && (
        <Notice tone='success'>
          <p>{success(state.meta)}</p>
          <TxLink hash={state.hash} />
        </Notice>
      )}

      {state.step === 'error' && <Notice tone='error'>{state.message}</Notice>}

      {state.step === 'unknown' && (
        <Notice tone='error'>
          <p>{state.message}</p>
          <TxLink hash={state.hash} />
          {onRecheck && (
            <p>
              <NoticeAction onClick={onRecheck}>Check again</NoticeAction>
            </p>
          )}
        </Notice>
      )}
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
