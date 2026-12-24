'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { AssetDetailsModal } from '@/components/asset/AssetDetailsModal';
import { MarketOrderCard } from '@/components/secondaryMarket/MarketOrderCard';
import { OrderBook } from '@/components/secondaryMarket/OrderBook';
import { BuyOrderModal } from '@/components/trade/BuyOrderModal';
import { ListSharesModal } from '@/components/trade/ListSharesModal';
import { Button } from '@/components/UI/Button';
import { EmptyCard, EmptyText } from '@/components/UI/EmptyCard';
import { LoadError } from '@/components/UI/Notice';
import { useWallet } from '@/components/wallet/WalletProvider';
import { DEMO_ASSET } from '@/config/asset';
import { readFailure, useExchangeConfig, useOrders, useSaleState } from '@/hooks/useChainData';
import { formatBps, formatPayment, plural, stroopsToAmount } from '@/lib/format';
import type { Order } from '@/lib/stellar';
import styles from './SecondaryMarketView.module.scss';

/** P2P marketplace page:
 *  a card per asset with its order book inside, the full book below, and the
 *  contract-enforced trading rules last. Your own orders are excluded from
 *  the card (they live in the portfolio's My orders tab). */
export function SecondaryMarketView() {
  const { status, address, shareBalance, openConnectModal } = useWallet();
  const configQuery = useExchangeConfig();
  const config = configQuery.data ?? null;
  const ordersQuery = useOrders();
  /** null until the book is read - not the same as an empty one. */
  const orders = ordersQuery.data ?? null;
  const [buying, setBuying] = useState<Order | null>(null);
  const [listOpen, setListOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  /** The primary price shown next to the best market bid. */
  const sale = useSaleState().data ?? null;
  const router = useRouter();

  const owned = shareBalance ?? 0n;
  const connected = status === 'connected';
  const others = (orders ?? [])
    .filter((o) => o.seller !== address)
    .sort((a, b) => (a.rate === b.rate ? Number(a.id - b.id) : Number(a.rate - b.rate)));
  const mine = (orders ?? []).filter((o) => o.seller === address);
  const ordersError = orders === null ? readFailure(ordersQuery, 'the order book') : null;
  const configError = config === null ? readFailure(configQuery, 'the market rules') : null;

  return (
    <main className={styles.layout}>
      <div className={styles.items}>
        {ordersError ? (
          <LoadError message={ordersError} onRetry={ordersQuery.refetch} />
        ) : orders === null ? (
          <div className={styles.cardSkeleton} aria-hidden='true' />
        ) : others.length > 0 ? (
          <MarketOrderCard
            orders={others}
            primaryPriceStroops={sale?.priceStroops ?? null}
            onBuy={(o) => (connected ? setBuying(o) : openConnectModal())}
            onSell={() => (connected ? setListOpen(true) : openConnectModal())}
            canSell={!connected || owned > 0n}
            onOpenDetails={() => setDetailsOpen(true)}
          />
        ) : (
          <EmptyCard title='No open orders right now'>
            <EmptyText>
              Nobody is reselling {DEMO_ASSET.symbol} at the moment. Buy from the primary sale, or
              list your own shares and become the first seller here.
            </EmptyText>
            {connected && owned > 0n ? (
              <Button variant='gradient' onClick={() => setListOpen(true)}>
                List shares for sale
              </Button>
            ) : (
              <Button variant='gradient' onClick={() => router.push('/')}>
                Go to asset market
              </Button>
            )}
          </EmptyCard>
        )}
      </div>

      {mine.length > 0 && (
        <p className={styles.mineNote}>
          You have {plural(mine.length, 'open order')} of your own — manage{' '}
          {mine.length === 1 ? 'it' : 'them'} in{' '}
          <button
            type='button'
            className={styles.linkButton}
            onClick={() => router.push('/portfolio')}
          >
            My portfolio → My orders
          </button>
        </p>
      )}

      <OrderBook />

      <section className={styles.rules}>
        <h3 className={styles.rulesTitle}>Market rules · enforced by the exchange contract</h3>
        <div className={styles.stats}>
          <div className={styles.stat}>
            <span className={styles.statLabel}>Platform commission</span>
            <span className={styles.statValue}>
              {config ? `${formatBps(config.commissionBps)}%` : '…'}
            </span>
          </div>
          <div className={styles.stat}>
            <span className={styles.statLabel}>Allowed price band</span>
            <span className={styles.statValue}>
              {config
                ? `${stroopsToAmount(config.minRateStroops)}–${formatPayment(config.maxRateStroops)}`
                : '…'}
            </span>
          </div>
          <div className={styles.stat}>
            <span className={styles.statLabel}>Trading status</span>
            <span className={styles.statValue}>
              {config ? (config.available ? 'Open' : 'Paused') : '…'}
            </span>
          </div>
        </div>
        {configError && <LoadError message={configError} onRetry={configQuery.refetch} />}
        <p className={styles.rulesText}>
          Listed shares sit in on-chain escrow until someone buys them or the seller cancels. Buyers
          pay the seller directly, partial fills are allowed, and the commission is deducted in the
          same atomic transaction. Both sides must have passed the demo KYC.
        </p>
      </section>

      {listOpen && <ListSharesModal owned={owned} onClose={() => setListOpen(false)} />}
      {buying && <BuyOrderModal order={buying} onClose={() => setBuying(null)} />}
      {detailsOpen && <AssetDetailsModal onClose={() => setDetailsOpen(false)} />}
    </main>
  );
}
