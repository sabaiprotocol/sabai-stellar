'use client';

import { useState } from 'react';
import { DataTable, type TableRow } from '@/components/DataTable';
import { Badge } from '@/components/DataTable/cells/Badge';
import { BuyOrderModal } from '@/components/trade/BuyOrderModal';
import { TxLink } from '@/components/tx/TxFeedback';
import { LoadError, Notice } from '@/components/UI/Notice';
import { Spinner } from '@/components/UI/Spinner';
import { DEMO_ASSET } from '@/constants/asset';
import { useCloseOrder } from '@/hooks/useCloseOrder';
import { useWallet } from '@/hooks/useWallet';
import { formatDate, formatPayment, ledgerTime, shortAddress } from '@/lib/format';
import type { Order } from '@/lib/stellar';
import { readFailure, useOrders } from '@/queries/chain';
import styles from './OrderBook.module.scss';

const HEADERS = ['Seller', 'Shares', 'Price per share', 'Order total', 'Status', 'Placed', ''];
const TEMPLATE =
  'minmax(120px, 1fr) minmax(110px, 1fr) minmax(120px, 1fr) minmax(120px, 1fr) minmax(110px, 0.8fr) minmax(120px, 1fr) minmax(110px, 0.8fr)';

/** The full on-chain order book as a table: other holders' orders get Buy,
 *  your own get Cancel. */
export function OrderBook() {
  const { status, address, openConnectModal } = useWallet();
  const ordersQuery = useOrders();
  const orders = ordersQuery.data ?? null;
  const [buying, setBuying] = useState<Order | null>(null);

  const closing = useCloseOrder();

  // A book that never arrived is reported by the page above it; only a
  // failed refresh, with an older book still on screen, is said here.
  if (orders === null) return null;
  const refreshError = readFailure(ordersQuery, 'the order book');

  const rows: TableRow[] = orders.map((o) => {
    const own = address !== null && o.seller === address;
    const partial = o.remaining !== o.amount;
    return {
      key: o.id.toString(),
      cells: [
        own ? (
          <Badge key='seller' tone='blue'>
            Your order
          </Badge>
        ) : (
          <span key='seller' title={o.seller}>
            {shortAddress(o.seller)}
          </span>
        ),
        `${o.remaining} of ${o.amount} ${DEMO_ASSET.symbol}`,
        `${formatPayment(o.rate)}`,
        `${formatPayment(o.rate * o.remaining)}`,
        <Badge key='status' tone={partial ? 'orange' : 'green'}>
          {partial ? 'Partially filled' : 'Open'}
        </Badge>,
        <time key='placed' dateTime={ledgerTime(o.created_at).toISOString()}>
          {formatDate(ledgerTime(o.created_at))}
        </time>,
        own ? (
          <button
            key='action'
            type='button'
            className={`${styles.action} ${styles.actionSecondary}`}
            onClick={() => closing.close(o)}
            disabled={closing.busy}
            aria-busy={closing.closingId === o.id || undefined}
          >
            {closing.closingId === o.id && <Spinner />}
            {closing.closingId === o.id ? closing.label : 'Cancel'}
          </button>
        ) : (
          <button
            key='action'
            type='button'
            className={styles.action}
            onClick={() => (status === 'connected' ? setBuying(o) : openConnectModal())}
          >
            Buy
          </button>
        ),
      ],
    };
  });

  return (
    <section className={styles.book} aria-label='Secondary market order book'>
      <h3 className={styles.title}>
        Open orders <span className={styles.live}>● live from the exchange contract</span>
      </h3>

      {refreshError && <LoadError message={refreshError} onRetry={ordersQuery.refetch} />}

      {orders.length === 0 ? (
        <p className={styles.empty}>
          No open orders right now. Any holder can list shares at their own price — the order shows
          up here for anyone to buy, fully or partially.
        </p>
      ) : (
        <DataTable headers={HEADERS} template={TEMPLATE} rows={rows} />
      )}

      {closing.failed && (
        <Notice tone='error'>
          {closing.failed.message}
          {closing.failed.hash && (
            <>
              {' '}
              <TxLink hash={closing.failed.hash} />
            </>
          )}
        </Notice>
      )}

      {buying && <BuyOrderModal order={buying} onClose={() => setBuying(null)} />}
    </section>
  );
}
