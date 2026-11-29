'use client';

import { Button } from '@/components/UI/Button';
import { EmptyCard, EmptyText } from '@/components/UI/EmptyCard';
import styles from './error.module.scss';

interface Props {
  error: Error & { digest?: string };
  reset: () => void;
}

/**
 * What a page shows when it throws while rendering, instead of a blank screen.
 *
 * Reads that fail are not handled here - each one is reported where its data
 * would have been, with its own retry. This catches what nothing else does,
 * and keeps the header, the sidebar and the wallet session around it.
 */
export default function PageError({ error, reset }: Props) {
  return (
    <main className={styles.layout}>
      <EmptyCard title='This page ran into a problem'>
        <EmptyText>
          Something on this page failed to render. If you had just confirmed a transaction it may
          still have gone through - check the wallet&rsquo;s history on stellar.expert before
          sending it again.
        </EmptyText>
        {error.digest && (
          <EmptyText>
            Reference: <code>{error.digest}</code>
          </EmptyText>
        )}
        <Button variant='gradient' onClick={reset}>
          Try again
        </Button>
      </EmptyCard>
    </main>
  );
}
