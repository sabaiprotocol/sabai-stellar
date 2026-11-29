'use client';

import { Modal } from '@/components/UI/Modal';
import { LoadError } from '@/components/UI/Notice';
import { DEMO_ASSET } from '@/config/asset';
import { readFailure, useBuybackPool, useBuybackQuote, useSaleState } from '@/hooks/useChainData';
import { formatBps, formatXlm, stroopsToXlm } from '@/lib/format';
import styles from './SellChoiceModal.module.scss';

export type SellRoute = 'buyback' | 'market';

interface Props {
  /** Shares in the wallet - both routes need at least one. */
  owned: bigint;
  onPick: (route: SellRoute) => void;
  onClose: () => void;
}

/** Two ways out of a position behind one button: sell instantly to the
 *  contract's buyback pool at its discounted price, or list on the secondary
 *  market at your own price. */
export function SellChoiceModal({ owned, onPick, onClose }: Props) {
  const sale = useSaleState().data ?? null;
  /** Caps how much the buyback route can pay out. */
  const poolQuery = useBuybackPool();
  const pool = poolQuery.data ?? null;
  const quoteQuery = useBuybackQuote(1n);
  const buybackPerShare = quoteQuery.data ?? null;

  const poolEmpty = pool !== null && buybackPerShare !== null && pool < buybackPerShare;
  const readError =
    (buybackPerShare === null ? readFailure(quoteQuery, 'the buyback quote') : null) ??
    (pool === null ? readFailure(poolQuery, 'the buyback pool') : null);

  return (
    <Modal label='How would you like to sell?' className={styles.modal} onClose={onClose}>
      <h2 className={styles.title}>Sell shares</h2>
      <p className={styles.subtitle}>
        {DEMO_ASSET.name} · you hold {owned.toString()} {DEMO_ASSET.symbol}
      </p>

      <div className={styles.options}>
        <button
          type='button'
          className={styles.option}
          onClick={() => onPick('buyback')}
          disabled={owned === 0n || poolEmpty}
        >
          <span className={styles.optionHead}>
            <span className={styles.optionTitle}>Sell back instantly</span>
            <span className={styles.optionPrice}>
              {buybackPerShare !== null ? `${stroopsToXlm(buybackPerShare)} XLM / share` : '…'}
            </span>
          </span>
          <span className={styles.optionText}>
            The issuer buys your shares back {sale ? formatBps(sale.buybackDiscountBps) : '…'}%
            below the primary price — one transaction, no waiting for a counterparty.{' '}
            {pool !== null && `Pool holds ${formatXlm(pool)} XLM.`}
            {poolEmpty && ' Not enough for a share right now.'}
          </span>
        </button>

        <button
          type='button'
          className={styles.option}
          onClick={() => onPick('market')}
          disabled={owned === 0n}
        >
          <span className={styles.optionHead}>
            <span className={styles.optionTitle}>List on the secondary market</span>
            <span className={styles.optionPrice}>your price</span>
          </span>
          <span className={styles.optionText}>
            Set your own price per share and wait for a buyer. Shares sit in on-chain escrow, buyers
            can take them in parts, and you can cancel the order to take back what is unsold.
          </span>
        </button>
      </div>

      {readError && (
        <LoadError
          message={readError}
          onRetry={() => Promise.all([quoteQuery.refetch(), poolQuery.refetch()])}
        />
      )}
    </Modal>
  );
}
