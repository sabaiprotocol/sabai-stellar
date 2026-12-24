'use client';

import { useState } from 'react';
import { AssetDetailsModal } from '@/components/asset/AssetDetailsModal';
import { ImageGallery } from '@/components/asset/ImageGallery';
import { PropertySpecs } from '@/components/asset/PropertySpecs';
import { PurchaseModal } from '@/components/trade/PurchaseModal';
import { Button } from '@/components/UI/Button';
import { LoadError } from '@/components/UI/Notice';
import { useWallet } from '@/components/wallet/WalletProvider';
import { DEMO_ASSET, TOTAL_SHARES } from '@/config/asset';
import { readFailure, useSaleState } from '@/hooks/useChainData';
import { formatPayment } from '@/lib/format';
import styles from './AssetCard.module.scss';

export function AssetCard() {
  const { status, openConnectModal } = useWallet();
  const saleQuery = useSaleState();
  const sale = saleQuery.data ?? null;
  const saleError = sale === null ? readFailure(saleQuery, 'the sale') : null;
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [buyOpen, setBuyOpen] = useState(false);

  const total = TOTAL_SHARES;
  const held = sale ? total - sale.remaining : 0n;
  const soldPct = sale ? Number((held * 100n) / total) : 0;
  const totalValue = sale ? formatPayment(sale.priceStroops * total) : null;

  // Without a wallet the CTA opens the connect modal; connected users get
  // the purchase modal right away.
  const onBuyClick = () => {
    if (status !== 'connected') {
      openConnectModal();
      return;
    }
    setBuyOpen(true);
  };

  return (
    <article className={styles.item}>
      {/* biome-ignore lint/a11y/useSemanticElements: a <button> wrapper would nest the gallery's arrow/dot buttons — invalid HTML that breaks hydration */}
      <div
        role='button'
        tabIndex={0}
        className={styles.link}
        onClick={() => setDetailsOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setDetailsOpen(true);
          }
        }}
        aria-label={`Detailed information about ${DEMO_ASSET.name}`}
      >
        <div className={styles.imageWrap}>
          <ImageGallery
            images={DEMO_ASSET.images}
            alt={`${DEMO_ASSET.name} — illustrative photo`}
            priority
          />
          <span className={styles.photoNote}>Illustrative photo · fictional demo asset</span>
          {sale && !sale.available && <span className={styles.paused}>Sale paused</span>}
        </div>

        <div className={styles.body}>
          <div className={styles.cost}>
            <h2 className={styles.costTitle}>{DEMO_ASSET.name}</h2>
            {totalValue ? (
              <div className={styles.costAmount}>{totalValue}</div>
            ) : (
              <span className={`${styles.skeleton} ${styles.skeletonAmount}`} />
            )}
          </div>
          <p className={styles.location}>{DEMO_ASSET.location}</p>

          <PropertySpecs />

          <div className={styles.statsBlock}>
            <div className={styles.statsItem}>
              <h3 className={styles.statsTitle}>Share price</h3>
              <div className={`${styles.statsValue} ${styles.statsPrice}`}>
                {sale ? (
                  <b>{formatPayment(sale.priceStroops)}</b>
                ) : (
                  <span className={`${styles.skeleton} ${styles.skeletonStat}`} />
                )}
              </div>
            </div>
            <div className={styles.statsItem}>
              <h3 className={styles.statsTitle}>Shares available</h3>
              <div className={`${styles.statsValue} ${styles.statsYield}`}>
                {sale ? (
                  <b>
                    {sale.remaining.toString()} / {total.toString()}
                  </b>
                ) : (
                  <span className={`${styles.skeleton} ${styles.skeletonStat}`} />
                )}
              </div>
            </div>
          </div>

          <div className={styles.progressBlock}>
            <div className={styles.progressLabels}>
              {sale ? (
                <>
                  <span>
                    Held by investors: <b>{held.toString()}</b>
                  </span>
                  <span>{soldPct}%</span>
                </>
              ) : (
                <span className={`${styles.skeleton} ${styles.skeletonLabel}`} />
              )}
            </div>
            <div className={styles.progressTrack}>
              <div className={styles.progressFill} style={{ width: `${soldPct}%` }} />
            </div>
          </div>
        </div>
      </div>

      <div className={styles.actions}>
        <Button variant='gradient' onClick={onBuyClick} disabled={sale !== null && !sale.available}>
          Buy share
        </Button>
        <Button variant='secondary' onClick={() => setDetailsOpen(true)}>
          Asset overview
        </Button>
        {/* Outside the clickable card body: a retry button cannot sit inside another button. */}
        {saleError && <LoadError message={saleError} onRetry={saleQuery.refetch} />}
      </div>

      {detailsOpen && <AssetDetailsModal onClose={() => setDetailsOpen(false)} />}
      {buyOpen && <PurchaseModal onClose={() => setBuyOpen(false)} />}
    </article>
  );
}
