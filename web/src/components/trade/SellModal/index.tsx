'use client';

import { useCallback, useState } from 'react';
import { Modal } from '@/components/modals/Modal';
import { TxFeedback } from '@/components/tx/TxFeedback';
import { Button } from '@/components/UI/Button';
import { LoadError, Notice } from '@/components/UI/Notice';
import { Stepper } from '@/components/UI/Stepper';
import { useWallet } from '@/components/wallet/WalletProvider';
import { DEMO_ASSET } from '@/config/asset';
import { PAYMENT_ASSET } from '@/config/deployment';
import { readFailure, useBuybackPool, useBuybackQuote, useSaleState } from '@/hooks/useChainData';
import { useTxAction } from '@/hooks/useTxAction';
import { saleCall } from '@/lib/calls';
import { clampAmount, formatBps, formatPayment, formatStroops, plural } from '@/lib/format';
import styles from './SellModal.module.scss';

interface Props {
  /** Shares the connected wallet holds - the stepper's upper bound. */
  owned: bigint;
  onClose: () => void;
}

/** Sell shares back to the contract's buyback pool, at its discount to the price. */
export function SellModal({ owned, onClose }: Props) {
  const { address } = useWallet();
  const {
    state: sell,
    busy,
    unresolved,
    label: txLabel,
    run,
    recheck,
  } = useTxAction<{ shares: number; payout: bigint }>();
  const [dialled, setDialled] = useState(1);

  const max = Number(owned);
  const amount = clampAmount(dialled, max);

  const sale = useSaleState().data ?? null;
  /** The pool caps how much the contract can pay out. */
  const poolQuery = useBuybackPool();
  const pool = poolQuery.data ?? null;
  // Asked of the contract rather than recomputed here: `sell` pays whatever
  // `buyback_quote` returns, so this is the figure worth signing against.
  const quoteQuery = useBuybackQuote(BigInt(amount));
  const payoutStroops = quoteQuery.data ?? null;

  const submitSell = useCallback(async () => {
    if (!address || payoutStroops === null) return;
    await run(
      // The quote on the button, sent as the floor the contract enforces:
      // a price cut before this lands aborts instead of paying less.
      saleCall('sell', { seller: address, amount: BigInt(amount), min_payout: payoutStroops }),
      { shares: amount, payout: payoutStroops },
    );
  }, [address, payoutStroops, amount, run]);

  const poolTooSmall = pool !== null && payoutStroops !== null && payoutStroops > pool;
  // The quote rounds down, and `sell` refuses a zero floor rather than take
  // shares for nothing.
  const worthless = payoutStroops === 0n;
  const quoteError = payoutStroops === null ? readFailure(quoteQuery, 'the buyback quote') : null;
  const poolError = pool === null ? readFailure(poolQuery, 'the buyback pool') : null;

  return (
    <Modal label='Sell shares back' className={styles.modal} busy={busy} onClose={onClose}>
      <h2 className={styles.title}>Sell shares back</h2>
      <p className={styles.subtitle}>
        {DEMO_ASSET.name} · {DEMO_ASSET.symbol}
      </p>

      <div className={styles.walletRow}>
        <span className={styles.walletLabel}>You hold</span>
        <span className={styles.walletValue}>
          {owned.toString()} {DEMO_ASSET.symbol}
        </span>
      </div>

      <div className={styles.walletRow}>
        <span className={styles.walletLabel}>Buyback pool</span>
        <span className={styles.walletValue}>{pool === null ? '…' : `${formatPayment(pool)}`}</span>
      </div>

      <div className={styles.amountRow}>
        <span className={styles.walletLabel}>Shares to sell</span>
        <Stepper
          label='shares to sell'
          value={amount}
          max={max}
          onChange={setDialled}
          disabled={busy || max === 0}
        />
      </div>

      <Button
        variant='gradient'
        onClick={submitSell}
        loading={busy}
        disabled={
          busy || unresolved || payoutStroops === null || worthless || amount === 0 || poolTooSmall
        }
      >
        {txLabel ??
          (amount === 0
            ? 'No shares left to sell'
            : payoutStroops !== null
              ? `Sell for ${formatPayment(payoutStroops)}`
              : 'Loading…')}
      </Button>

      {quoteError && <LoadError message={quoteError} onRetry={quoteQuery.refetch} />}
      {poolError && <LoadError message={poolError} onRetry={poolQuery.refetch} />}

      {poolTooSmall && (
        <Notice tone='error'>
          The buyback pool holds only {pool !== null ? formatStroops(pool) : '…'}{' '}
          {PAYMENT_ASSET.code} right now — reduce the amount or try later when the pool is refilled.
        </Notice>
      )}

      <p className={styles.note}>
        The issuer buys shares back at {sale ? formatBps(sale.buybackDiscountBps) : '…'}% below the
        primary price of {sale ? formatStroops(sale.priceStroops) : '…'} {PAYMENT_ASSET.code},
        straight from the on-chain buyback pool — shares return to the sale inventory,{' '}
        {PAYMENT_ASSET.code} reaches your wallet in the same transaction. The discount is fixed at
        deployment and the admin cannot change it. Sell on the secondary market instead if you want
        to set your own price.
      </p>

      <TxFeedback
        state={sell}
        onRecheck={recheck}
        success={(sold) => (
          <>
            You sold <b>{plural(sold.shares, 'share')}</b> back for{' '}
            <b>{formatPayment(sold.payout)}</b>.
          </>
        )}
      />
    </Modal>
  );
}
