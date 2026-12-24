'use client';

import { LoadError } from '@/components/UI/Notice';
import { EXPLORER } from '@/config/network';
import { DEMO_ASSET } from '@/constants/asset';
import { batchNotice } from '@/lib/events';
import { formatPayment, formatTime, shortAddress } from '@/lib/format';
import { readFailure, useRecentBuys } from '@/queries/chain';
import styles from './RecentPurchases.module.scss';

/** Live Buy events read straight from Soroban RPC - proof that every number
 *  on this page is on-chain, not a backend mock. */
export function RecentPurchases() {
  const query = useRecentBuys();
  const batch = query.data ?? null;
  const buys = batch?.items ?? null;
  const notice = batch && batchNotice(batch);
  const loadError = buys === null ? readFailure(query, 'recent purchases') : null;

  // A feed with nothing in it is left out; one that could not be read says so,
  // and so does one whose purchases could not all be read.
  if (loadError) {
    return (
      <section className={styles.feed} aria-label='Recent on-chain purchases'>
        <LoadError message={loadError} onRetry={query.refetch} />
      </section>
    );
  }
  if (buys === null || (buys.length === 0 && !notice)) return null;

  return (
    <section className={styles.feed} aria-label='Recent on-chain purchases'>
      <h3 className={styles.title}>
        Recent purchases <span className={styles.live}>● live from Soroban RPC</span>
      </h3>
      {notice && <p className={styles.notice}>{notice}</p>}
      <ul className={styles.list}>
        {buys.map((b) => (
          <li key={b.id} className={styles.row}>
            <span className={styles.buyer} title={b.buyer}>
              {shortAddress(b.buyer)}
            </span>
            <span className={styles.amount}>
              +{b.amount.toString()} {DEMO_ASSET.symbol}
            </span>
            <span className={styles.cost}>{formatPayment(b.cost)}</span>
            <time className={styles.time} dateTime={b.closedAt}>
              {formatTime(b.closedAt)}
            </time>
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
