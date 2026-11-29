'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useState } from 'react';
import { AssetDetailsModal } from '@/components/AssetDetailsModal';
import { ConnectCard } from '@/components/ConnectCard';
import { ImageGallery } from '@/components/ImageGallery';
import { InfoGrid, type InfoGridItem } from '@/components/InfoGrid';
import { ListSharesModal } from '@/components/ListSharesModal';
import { MyOrders } from '@/components/MyOrders';
import { PurchaseModal } from '@/components/PurchaseModal';
import { SellChoiceModal, type SellRoute } from '@/components/SellChoiceModal';
import { SellModal } from '@/components/SellModal';
import { TabPanel, TabsNav } from '@/components/TabsNav';
import { TxFeedback } from '@/components/TxFeedback';
import { Button } from '@/components/UI/Button';
import { EmptyCard, EmptyText } from '@/components/UI/EmptyCard';
import { LoadError } from '@/components/UI/Notice';
import { useWallet } from '@/components/WalletProvider';
import { DEMO_ASSET, TOTAL_SHARES } from '@/config/asset';
import { readFailure, useOrders, useRewards, useSaleState } from '@/hooks/useChainData';
import { useTxAction } from '@/hooks/useTxAction';
import { rewardsCall } from '@/lib/calls';
import { formatAmount, formatXlm, shortAddress } from '@/lib/format';
import { EXPLORER } from '@/lib/stellar';
import styles from './PortfolioView.module.scss';

type TabValue = 'assets' | 'orders';
const TABS: { label: string; value: TabValue }[] = [
  { label: 'My assets', value: 'assets' },
  { label: 'My orders', value: 'orders' },
];

/** What the two income calls did, in the words of the confirmation. */
const REWARDS_DONE: Record<'claim' | 'settle', string> = {
  claim: 'Income claimed — the XLM is in your wallet.',
  settle: 'Your shares are on the distributor’s books and earn from the next round.',
};

/** The user's position as a property card, plus their open secondary-market
 *  orders on a second tab. */
export function PortfolioView() {
  const { status, address, shareBalance, balanceError, refreshBalances } = useWallet();
  const [tab, setTab] = useState<TabValue>('assets');
  const saleQuery = useSaleState();
  const sale = saleQuery.data ?? null;
  // Keyed by address: another wallet starts from "unknown", never from these.
  const rewardsQuery = useRewards(address);
  const rewards = rewardsQuery.data ?? null;
  const ordersQuery = useOrders();
  /** null until the book is read; the wallet's open orders (escrow). */
  const myOrders = ordersQuery.data?.filter((o) => o.seller === address) ?? null;
  const [buyOpen, setBuyOpen] = useState(false);
  /** 'choice' asks buyback vs market first, then routes to the real modal. */
  const [sell, setSell] = useState<'closed' | 'choice' | SellRoute>('closed');
  const [detailsOpen, setDetailsOpen] = useState(false);
  /** Claim and settle share one action - only one of the two buttons is on
   *  screen at a time. */
  const rewardsTx = useTxAction<'claim' | 'settle'>();
  const router = useRouter();

  const runRewardsTx = rewardsTx.run;

  const submitClaim = useCallback(async () => {
    if (!address) return;
    await runRewardsTx(rewardsCall('claim', { user: address }), 'claim');
  }, [address, runRewardsTx]);

  /** Bring newly acquired shares onto the distributor's books so they start
   *  earning from the next round. Moves no money. */
  const submitSettle = useCallback(async () => {
    if (!address) return;
    await runRewardsTx(rewardsCall('settle', { user: address }), 'settle');
  }, [address, runRewardsTx]);

  if (status !== 'connected' || !address) {
    return (
      <main className={styles.layout}>
        <ConnectCard
          title='My portfolio'
          text={`Connect your Freighter wallet to see your ${DEMO_ASSET.symbol} position, ownership share and balances.`}
        />
      </main>
    );
  }

  const ordersError = myOrders === null ? readFailure(ordersQuery, 'the order book') : null;
  const rewardsError = rewards === null ? readFailure(rewardsQuery, 'your income') : null;
  const saleError = sale === null ? readFailure(saleQuery, 'the share price') : null;

  const escrowed = (myOrders ?? []).reduce((sum, o) => sum + o.remaining, 0n);
  const owned = shareBalance ?? 0n;
  // Shares escrowed in open orders are still yours until someone buys them.
  const position = owned + escrowed;
  const pct = (Number((position * 10_000n) / TOTAL_SHARES) / 100).toFixed(2);
  const positionValue = sale ? formatXlm(sale.priceStroops * position) : null;
  const claimable = rewards?.claimable ?? 0n;
  /**
   * Shares in the WALLET that the distributor is not yet counting - which is
   * what `settle` can fix, and all it can fix.
   *
   * Not `position`: escrowed shares are held by the exchange contract, and the
   * distributor pays against the balance an address actually holds. Counting
   * them here made the button reappear for every listed share after a settle
   * had already done everything it could, charging a fee each time to change
   * nothing. Clamped at zero because a listing made after a settle leaves the
   * recorded balance above the wallet's.
   */
  const notEarning = rewards && owned > rewards.earningShares ? owned - rewards.earningShares : 0n;

  const items: InfoGridItem[] = [
    {
      icon: 'coins',
      title: escrowed > 0n ? 'Shares (wallet + listed)' : 'Shares held',
      value: (
        <>
          <span>{position.toString()}</span> of {formatAmount(TOTAL_SHARES.toString())}
        </>
      ),
    },
    {
      icon: 'cash',
      title: 'Earned',
      value: (
        <>
          <span>{rewards ? formatXlm(rewards.earned) : '…'}</span> XLM
        </>
      ),
    },
    {
      icon: 'chart-pie',
      title: 'Claimed',
      value: (
        <>
          <span>{rewards ? formatXlm(rewards.claimed) : '…'}</span> XLM
        </>
      ),
    },
    {
      icon: 'transfer-in',
      title: 'Available for claim',
      value: (
        <>
          <span>{rewards ? formatXlm(claimable) : '…'}</span> XLM
        </>
      ),
    },
  ];

  const skeleton = <div className={styles.cardSkeleton} aria-hidden='true' />;

  function renderAssets() {
    // Whether there is a position at all is not known until the balance is,
    // nor - for an empty wallet - until the book says nothing is listed. A
    // failed read says so; a pending one holds a card-shaped skeleton.
    if (shareBalance === null) {
      return balanceError ? (
        <LoadError message={balanceError} onRetry={refreshBalances} />
      ) : (
        skeleton
      );
    }
    if (myOrders === null && owned === 0n) {
      return ordersError ? (
        <LoadError message={ordersError} onRetry={ordersQuery.refetch} />
      ) : (
        skeleton
      );
    }

    // The card appears only once the wallet actually holds shares (in the
    // wallet or escrowed) - before that the portfolio points to the market.
    if (position === 0n) {
      return (
        <EmptyCard title='No shares yet'>
          <EmptyText>
            You do not own any {DEMO_ASSET.symbol} shares. Buy your first fractional share on the
            asset market — it will appear here.
          </EmptyText>
          <Button variant='gradient' onClick={() => router.push('/')}>
            Go to market
          </Button>
        </EmptyCard>
      );
    }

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
          </div>

          <div className={styles.body}>
            <div className={styles.cost}>
              <h2 className={styles.costTitle}>{DEMO_ASSET.name}</h2>
              {positionValue ? (
                <div className={styles.costAmount}>{positionValue} XLM</div>
              ) : (
                <span className={`${styles.skeleton} ${styles.skeletonAmount}`} />
              )}
            </div>
            <p className={styles.location}>
              {DEMO_ASSET.location} · {pct}% ownership
            </p>

            <InfoGrid items={items} />
          </div>
        </div>

        <div className={styles.actions}>
          <Button
            variant='gradient'
            onClick={() => setBuyOpen(true)}
            disabled={sale !== null && !sale.available}
          >
            Buy more shares
          </Button>
          {/* One Sell entry point; the modal asks buyback or secondary market. */}
          <Button variant='secondary' onClick={() => setSell('choice')} disabled={owned === 0n}>
            Sell shares
          </Button>
          {notEarning > 0n ? (
            <Button
              variant='gradient'
              className={styles.claimButton}
              onClick={submitSettle}
              loading={rewardsTx.busy}
            >
              {rewardsTx.label ?? `Start earning on ${notEarning.toString()} ${DEMO_ASSET.symbol}`}
            </Button>
          ) : (
            <Button
              variant='gradient'
              className={styles.claimButton}
              onClick={submitClaim}
              loading={rewardsTx.busy}
              disabled={claimable === 0n}
            >
              {rewardsTx.label ?? `Claim ${rewards ? formatXlm(claimable) : '…'} XLM`}
            </Button>
          )}
          {notEarning > 0n && (
            <p className={styles.claimNote}>
              {notEarning.toString()} {DEMO_ASSET.symbol} you hold are not on the distributor's
              books yet, so they earn nothing until one free-of-charge call registers them. Buying
              from the sale or filling an order does this for you inside the purchase — these
              arrived by a plain wallet-to-wallet transfer, which no contract is watching. Rounds
              distributed before you owned the shares are not yours either way, which is what stops
              the same shares being paid twice as they change hands.
            </p>
          )}
          {escrowed > 0n && (
            <p className={styles.claimNote}>
              {escrowed.toString()} {DEMO_ASSET.symbol} are escrowed in your open orders. They are
              still yours, and they earn nothing while listed, because income is paid against the
              balance an address actually holds and those sit with the exchange contract. Cancel or
              fill the order and they start earning again after a settle.
            </p>
          )}
          {ordersError && <LoadError message={ordersError} onRetry={ordersQuery.refetch} />}
          {rewardsError && <LoadError message={rewardsError} onRetry={rewardsQuery.refetch} />}
          {saleError && <LoadError message={saleError} onRetry={saleQuery.refetch} />}
          <TxFeedback state={rewardsTx.state} success={(call) => REWARDS_DONE[call]} />
        </div>
      </article>
    );
  }

  function renderOrders() {
    if (myOrders === null) {
      return ordersError ? (
        <LoadError message={ordersError} onRetry={ordersQuery.refetch} />
      ) : (
        skeleton
      );
    }

    if (myOrders.length === 0) {
      return (
        <EmptyCard title='You currently have no open orders'>
          <EmptyText>
            Nothing of yours is listed on the secondary market. List shares at your own price — they
            stay in on-chain escrow until a buyer takes them or you cancel.
          </EmptyText>
          <Button variant='gradient' onClick={() => setSell('market')} disabled={owned === 0n}>
            List shares for sale
          </Button>
        </EmptyCard>
      );
    }

    return (
      <MyOrders
        orders={myOrders}
        onSellMore={() => setSell('market')}
        onOpenDetails={() => setDetailsOpen(true)}
        canSellMore={owned > 0n}
      />
    );
  }

  return (
    <main className={styles.layout}>
      <div className={styles.tabs}>
        <TabsNav
          id='portfolio'
          label='Portfolio sections'
          tabs={TABS}
          activeValue={tab}
          onTabClick={setTab}
        />
      </div>

      <TabPanel id='portfolio' activeValue={tab}>
        {tab === 'assets' ? renderAssets() : renderOrders()}
      </TabPanel>

      <p className={styles.note}>
        Wallet {shortAddress(address)} — full on-chain history on{' '}
        <a href={`${EXPLORER}/account/${address}`} target='_blank' rel='noreferrer'>
          stellar.expert ↗
        </a>
      </p>

      {detailsOpen && <AssetDetailsModal onClose={() => setDetailsOpen(false)} />}
      {buyOpen && <PurchaseModal onClose={() => setBuyOpen(false)} />}
      {sell === 'choice' && (
        <SellChoiceModal owned={owned} onPick={setSell} onClose={() => setSell('closed')} />
      )}
      {sell === 'buyback' && <SellModal owned={owned} onClose={() => setSell('closed')} />}
      {sell === 'market' && <ListSharesModal owned={owned} onClose={() => setSell('closed')} />}
    </main>
  );
}
