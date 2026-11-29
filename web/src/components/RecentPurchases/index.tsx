'use client';

import { LoadError } from '@/components/UI/Notice';
import { readFailure, useRecentBuys } from '@/hooks/useChainData';
import { formatXlm, shortAddress } from '@/lib/format';
import { EXPLORER } from '@/lib/stellar';
import styles from './RecentPurchases.module.scss';

/** Live Buy events read straight from Soroban RPC - proof that every number
 *  on this page is on-chain, not a backend mock. */
export function RecentPurchases() {
  const query = useRecentBuys();
  const buys = query.data?.items ?? null;
  const loadError = buys === null ? readFailure(query, 'recent purchases') : null;

  // A feed with nothing in it is left out; one that could not be read says so.
  if (loadError) {
    return (
      <section className={styles.feed} aria-label='Recent on-chain purchases'>
        <LoadError message={loadError} onRetry={query.refetch} />
      </section>
    );
  }
  if (buys === null || buys.length === 0) return null;

  return (
    <section className={styles.feed} aria-label='Recent on-chain purchases'>
      <h3 className={styles.title}>
        Recent purchases <span className={styles.live}>● live from Soroban RPC</span>
      </h3>
      <ul className={styles.list}>
        {buys.map((b) => (
          <li key={b.id} className={styles.row}>
            <span className={styles.buyer} title={b.buyer}>
              {shortAddress(b.buyer)}
            </span>
            <span className={styles.amount}>+{b.amount.toString()} SLR1</span>
            <span className={styles.cost}>{formatXlm(b.cost)} XLM</span>
            <span className={styles.time}>
              {new Date(b.closedAt).toLocaleTimeString('en-GB', {
                hour: '2-digit',
                minute: '2-digit',
              })}
            </span>
            <a
              className={styles.link}
              href={`${EXPLORER}/tx/${b.txHash}`}
              target='_blank'
              rel='noreferrer'
            >
              tx ↗
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
