'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useState } from 'react';
import { AssetDetailsModal } from '@/components/asset/AssetDetailsModal';
import { ImageGallery } from '@/components/asset/ImageGallery';
import { InfoGrid, type InfoGridItem } from '@/components/asset/InfoGrid';
import { MyOrders } from '@/components/portfolio/MyOrders';
import { TabPanel, TabsNav } from '@/components/Tabs/TabsNav';
import { ListSharesModal } from '@/components/trade/ListSharesModal';
import { PurchaseModal } from '@/components/trade/PurchaseModal';
import { SellChoiceModal, type SellRoute } from '@/components/trade/SellChoiceModal';
import { SellModal } from '@/components/trade/SellModal';
import { TxFeedback } from '@/components/tx/TxFeedback';
import { Button } from '@/components/UI/Button';
import { EmptyCard, EmptyText } from '@/components/UI/EmptyCard';
import { LoadError } from '@/components/UI/Notice';
import { ConnectCard } from '@/components/wallet/ConnectCard';
import { useWallet } from '@/components/wallet/WalletProvider';
import { DEMO_ASSET, TOTAL_SHARES } from '@/config/asset';
import { PAYMENT_ASSET } from '@/config/deployment';
import {
  readFailure,
  useHeldShares,
  useOrders,
  useRewards,
  useSaleState,
} from '@/hooks/useChainData';
import { useTxAction } from '@/hooks/useTxAction';
import { exchangeCall, rewardsCall } from '@/lib/calls';
import { formatAmount, formatPayment, formatStroops, shortAddress } from '@/lib/format';
import { EXPLORER } from '@/lib/stellar';
import styles from './PortfolioView.module.scss';

type TabValue = 'assets' | 'orders';
const TABS: { label: string; value: TabValue }[] = [
  { label: 'My assets', value: 'assets' },
  { label: 'My orders', value: 'orders' },
];

/** What the two income calls did, in the words of the confirmation. */
const REWARDS_DONE: Record<'claim' | 'settle', string> = {
  claim: `Income claimed — the ${PAYMENT_ASSET.code} is in your wallet.`,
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
  /** Escrow of an order the operator force-closed while this wallet could not
   *  receive shares. Zero for almost everyone, so a failed read is not an
   *  error on screen: the shares stay where they are and the next read finds
   *  them. */
  const heldQuery = useHeldShares(address);
  const held = heldQuery.data ?? 0n;
  const heldTx = useTxAction<bigint>();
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

  const runHeldTx = heldTx.run;
  const submitWithdrawHeld = useCallback(async () => {
    if (!address || held === 0n) return;
    await runHeldTx(exchangeCall('withdraw_held', { seller: address }), held);
  }, [address, held, runHeldTx]);

  const owned = shareBalance ?? 0n;

  // Rendered whatever the wallet does next, and closed only by the user. A
  // wallet that disconnects or changes network while a purchase or a sale is
  // settling must not take the dialog down with it: the outcome would land in
  // a component that no longer exists, and nobody would see it. Both returns
  // below put this second, beside <main>, so React keeps the same instances
  // when the page switches between them.
  const modals = (
    <>
      {detailsOpen && <AssetDetailsModal onClose={() => setDetailsOpen(false)} />}
      {buyOpen && <PurchaseModal onClose={() => setBuyOpen(false)} />}
      {sell === 'choice' && (
        <SellChoiceModal owned={owned} onPick={setSell} onClose={() => setSell('closed')} />
      )}
      {sell === 'buyback' && <SellModal owned={owned} onClose={() => setSell('closed')} />}
      {sell === 'market' && <ListSharesModal owned={owned} onClose={() => setSell('closed')} />}
    </>
  );

  if (status !== 'connected' || !address) {
    return (
      <>
        <main className={styles.layout}>
          <ConnectCard
            title='My portfolio'
            text={`Connect your Freighter wallet to see your ${DEMO_ASSET.symbol} position, ownership share and balances.`}
          />
        </main>
        {modals}
      </>
    );
  }

  const ordersError = myOrders === null ? readFailure(ordersQuery, 'the order book') : null;
  const rewardsError = rewards === null ? readFailure(rewardsQuery, 'your income') : null;
  const saleError = sale === null ? readFailure(saleQuery, 'the share price') : null;

  const escrowed = (myOrders ?? []).reduce((sum, o) => sum + o.remaining, 0n);
  // Shares escrowed in open orders are still yours until someone buys them,
  // and so are shares held from an order the operator cancelled.
  const position = owned + escrowed + held;
  const pct = (Number((position * 10_000n) / TOTAL_SHARES) / 100).toFixed(2);
  const positionValue = sale ? formatPayment(sale.priceStroops * position) : null;
  const claimable = rewards?.claimable ?? 0n;
  /**
   * Shares in the WALLET that the distributor is not counting - which is what
   * `settle` can fix, and all it can fix. Zero for any position the share token
   * has kept in step; only one last written before the token was connected to
   * the distributor can lag behind.
   *
   * Not `position`: escrowed shares are held by the exchange contract, and the
   * distributor counts the balance an address actually holds, so a settle
   * cannot make them earn. Clamped at zero for the same reason.
   */
  const notEarning = rewards && owned > rewards.earningShares ? owned - rewards.earningShares : 0n;

  const items: InfoGridItem[] = [
    {
      icon: 'coins',
      title:
        held > 0n
          ? 'Shares (wallet + with the exchange)'
          : escrowed > 0n
            ? 'Shares (wallet + listed)'
            : 'Shares held',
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
          <span>{rewards ? formatStroops(rewards.earned) : '…'}</span> {PAYMENT_ASSET.code}
        </>
      ),
    },
    {
      icon: 'chart-pie',
      title: 'Claimed',
      value: (
        <>
          <span>{rewards ? formatStroops(rewards.claimed) : '…'}</span> {PAYMENT_ASSET.code}
        </>
      ),
    },
    {
      icon: 'transfer-in',
      title: 'Available for claim',
      value: (
        <>
          <span>{rewards ? formatStroops(claimable) : '…'}</span> {PAYMENT_ASSET.code}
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
                <div className={styles.costAmount}>{positionValue}</div>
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
              disabled={rewardsTx.unresolved}
            >
              {rewardsTx.label ?? `Start earning on ${notEarning.toString()} ${DEMO_ASSET.symbol}`}
            </Button>
          ) : (
            <Button
              variant='gradient'
              className={styles.claimButton}
              onClick={submitClaim}
              loading={rewardsTx.busy}
              disabled={rewardsTx.unresolved || claimable === 0n}
            >
              {rewardsTx.label ??
                `Claim ${rewards ? formatStroops(claimable) : '…'} ${PAYMENT_ASSET.code}`}
            </Button>
          )}
          {notEarning > 0n && (
            <p className={styles.claimNote}>
              {notEarning.toString()} {DEMO_ASSET.symbol} you hold were last recorded before the
              share token began reporting balance changes to the distributor, so they are not
              earning. One call brings the position up to date; it moves no money. Rounds deposited
              before you held the shares are not yours either way.
            </p>
          )}
          {escrowed > 0n && (
            <p className={styles.claimNote}>
              {escrowed.toString()} {DEMO_ASSET.symbol} are escrowed in your open orders. They are
              still yours, and what they earned before you listed them stays yours, but while listed
              they sit with the exchange contract, so rounds deposited meanwhile are not credited to
              you. They earn again the moment you cancel the order.
            </p>
          )}
          {(held > 0n || heldTx.state.step !== 'idle') && (
            <>
              {held > 0n && (
                <>
                  <p className={styles.claimNote}>
                    {held.toString()} {DEMO_ASSET.symbol} are being held for you by the exchange. An
                    order of yours was cancelled by the operator at a time when this address could
                    not receive shares, so they were kept in your name instead of returned. They can
                    go to nobody else. Withdrawing works once this address is cleared to hold shares
                    again; until then they do not earn income for you.
                  </p>
                  <Button
                    variant='secondary'
                    onClick={submitWithdrawHeld}
                    loading={heldTx.busy}
                    disabled={heldTx.unresolved}
                  >
                    {heldTx.label ?? `Withdraw ${held.toString()} ${DEMO_ASSET.symbol}`}
                  </Button>
                </>
              )}
              <TxFeedback
                state={heldTx.state}
                onRecheck={heldTx.recheck}
                success={(amount) =>
                  `${amount.toString()} ${DEMO_ASSET.symbol} are back in your wallet.`
                }
              />
            </>
          )}
          {ordersError && <LoadError message={ordersError} onRetry={ordersQuery.refetch} />}
          {rewardsError && <LoadError message={rewardsError} onRetry={rewardsQuery.refetch} />}
          {saleError && <LoadError message={saleError} onRetry={saleQuery.refetch} />}
          <TxFeedback
            state={rewardsTx.state}
            onRecheck={rewardsTx.recheck}
            success={(call) => REWARDS_DONE[call]}
          />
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
    <>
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
      </main>
      {modals}
    </>
  );
}
