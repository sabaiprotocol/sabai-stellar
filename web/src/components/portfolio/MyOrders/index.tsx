'use client';

import { ImageGallery } from '@/components/asset/ImageGallery';
import { InfoGrid, type InfoGridItem } from '@/components/asset/InfoGrid';
import { TxLink } from '@/components/tx/TxFeedback';
import { Button } from '@/components/UI/Button';
import { Notice } from '@/components/UI/Notice';
import { PAYMENT_ASSET } from '@/config/deployment';
import { DEMO_ASSET } from '@/constants/asset';
import { useCloseOrder } from '@/hooks/useCloseOrder';
import { formatDate, formatPayment, ledgerTime, stroopsToAmount } from '@/lib/format';
import type { Order } from '@/lib/stellar';
import styles from './MyOrders.module.scss';

interface Props {
  /** The connected wallet's open orders (already filtered by the parent). */
  orders: Order[];
  /** Open the listing modal - the card's "Sell more" action. */
  onSellMore: () => void;
  /** Open the asset overview - the whole card body is clickable. */
  onOpenDetails: () => void;
  /** False when every share is already escrowed - nothing left to list. */
  canSellMore: boolean;
}

/** Open secondary-market orders as property cards, one per order. */
export function MyOrders({ orders, onSellMore, onOpenDetails, canSellMore }: Props) {
  const closing = useCloseOrder();

  return (
    <>
      {orders.map((order) => {
        const items: InfoGridItem[] = [
          {
            icon: 'calendar',
            title: 'Order placed',
            value: formatDate(ledgerTime(order.created_at)),
          },
          {
            icon: 'coins',
            title: 'Order shares',
            value: (
              <>
                <span>{order.amount.toString()}</span> {DEMO_ASSET.symbol}
              </>
            ),
          },
          {
            icon: 'cash',
            title: 'Price for 1 share',
            value: (
              <>
                <span>{stroopsToAmount(order.rate)}</span> {PAYMENT_ASSET.code}
              </>
            ),
          },
          {
            icon: 'coins-swap',
            title: 'Available for purchase',
            value: (
              <>
                <span>{order.remaining.toString()}</span> {DEMO_ASSET.symbol}
              </>
            ),
          },
        ];

        return (
          <article key={order.id.toString()} className={styles.item}>
            {/* biome-ignore lint/a11y/useSemanticElements: a <button> wrapper would nest the gallery's arrow/dot buttons — invalid HTML that breaks hydration */}
            <div
              role='button'
              tabIndex={0}
              className={styles.link}
              onClick={onOpenDetails}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onOpenDetails();
                }
              }}
              aria-label={`Detailed information about ${DEMO_ASSET.name}`}
            >
              <div className={styles.imageWrap}>
                <ImageGallery
                  images={DEMO_ASSET.images}
                  alt={`${DEMO_ASSET.name} — illustrative photo`}
                />
                <span className={styles.orderBadge}>Order #{order.id.toString()}</span>
                <span className={styles.photoNote}>Illustrative photo</span>
              </div>

              <div className={styles.body}>
                <div className={styles.cost}>
                  <h2 className={styles.costTitle}>{DEMO_ASSET.name}</h2>
                  <div className={styles.costAmount}>
                    {formatPayment(order.rate * order.remaining)}
                  </div>
                </div>
                <p className={styles.location}>
                  {DEMO_ASSET.location} ·{' '}
                  {order.remaining === order.amount
                    ? 'awaiting a buyer'
                    : `${(order.amount - order.remaining).toString()} of ${order.amount.toString()} sold`}
                </p>

                <InfoGrid items={items} />
              </div>
            </div>

            <div className={styles.actions}>
              <Button variant='secondary' onClick={onSellMore} disabled={!canSellMore}>
                Sell more
              </Button>
              <Button
                variant='red'
                onClick={() => closing.close(order)}
                loading={closing.closingId === order.id}
                disabled={closing.busy}
              >
                {closing.closingId === order.id ? closing.label : 'Close order'}
              </Button>
              {closing.failed?.orderId === order.id && (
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
            </div>
          </article>
        );
      })}
    </>
  );
}
