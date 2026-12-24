'use client';

import type { ReactNode } from 'react';
import { TxLink } from '@/components/tx/TxFeedback';
import { Button } from '@/components/UI/Button';
import { LoadError, Notice } from '@/components/UI/Notice';
import { BLOCKED_MESSAGE, type useKycGate } from '@/hooks/useKycGate';
import styles from './KycGate.module.scss';

interface Props {
  kyc: ReturnType<typeof useKycGate>;
  /** Another call on the same form is in flight. */
  busy: boolean;
  /** Why the gate exists, in the words of the form it guards. */
  note: string;
  /** The form's own action, rendered once the registry has cleared the wallet. */
  children: ReactNode;
}

/**
 * What stands between a wallet and a trade: the registry's answer.
 *
 * Five outcomes, each with its own face. The answer could not be read (say
 * so, offer a retry); it has not arrived yet; the wallet is simply not
 * registered (one button fixes it); it is suspended or the asset is halted
 * (nothing here fixes that, so there is no button to send the investor round
 * a loop); or it is cleared, and the form's own action is shown.
 */
export function KycGate({ kyc, busy, note, children }: Props) {
  if (kyc.loadError) return <LoadError message={kyc.loadError} onRetry={kyc.retry} />;

  if (kyc.whitelisted === null) {
    return (
      <Button variant='gradient' disabled>
        Checking KYC status…
      </Button>
    );
  }

  if (kyc.reason === 'kyc') {
    return (
      <>
        <Button variant='gradient' onClick={kyc.register} disabled={busy} loading={kyc.registering}>
          {kyc.registerLabel ?? 'Pass demo KYC (free)'}
        </Button>
        <p className={styles.note}>{note}</p>
        {kyc.error && (
          <Notice tone='error'>
            {kyc.error}
            {kyc.errorHash && (
              <>
                {' '}
                <TxLink hash={kyc.errorHash} />
              </>
            )}
          </Notice>
        )}
      </>
    );
  }

  if (kyc.reason) return <p className={styles.note}>{BLOCKED_MESSAGE[kyc.reason]}</p>;

  return <>{children}</>;
}
