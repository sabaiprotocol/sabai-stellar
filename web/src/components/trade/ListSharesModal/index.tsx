'use client';

import { useCallback, useState } from 'react';
import { ConsentCheck } from '@/components/documents/ConsentCheck';
import { Modal } from '@/components/modals/Modal';
import { TxFeedback } from '@/components/tx/TxFeedback';
import { Button } from '@/components/UI/Button';
import { LoadError, Notice } from '@/components/UI/Notice';
import { Stepper } from '@/components/UI/Stepper';
import { useWallet } from '@/components/wallet/WalletProvider';
import { DEMO_ASSET } from '@/config/asset';
import { PAYMENT_ASSET } from '@/config/deployment';
import { readFailure, useExchangeConfig, useSaleState } from '@/hooks/useChainData';
import { useTxAction } from '@/hooks/useTxAction';
import { exchangeCall } from '@/lib/calls';
import {
  amountToStroops,
  clampAmount,
  formatBps,
  formatPayment,
  plural,
  stroopsToAmount,
} from '@/lib/format';
import styles from './ListSharesModal.module.scss';

interface Props {
  /** Shares the connected wallet holds - the stepper's upper bound. */
  owned: bigint;
  onClose: () => void;
}

const BPS = 10_000n;

/** Place a sell order on the secondary market: amount, price, commission
 *  preview, then the shares move into on-chain escrow. */
export function ListSharesModal({ owned, onClose }: Props) {
  const { address } = useWallet();
  const { state: list, busy, unresolved, label: txLabel, run, recheck } = useTxAction<number>();
  const [dialled, setDialled] = useState(1);
  /** null until the user types: the field then shows the live primary price. */
  const [typedPrice, setTypedPrice] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);

  /** The on-chain band and commission. */
  const configQuery = useExchangeConfig();
  const config = configQuery.data ?? null;
  // The starting price is the sale's current one, read from the chain. The
  // deployment file only knows what it was on the day of the deploy.
  const sale = useSaleState().data ?? null;
  const price = typedPrice ?? (sale ? stroopsToAmount(sale.priceStroops) : '');

  const max = Number(owned);
  const amount = clampAmount(dialled, max);

  const rateStroops = amountToStroops(price);
  const rateOutOfBand =
    rateStroops !== null &&
    config !== null &&
    (rateStroops < config.minRateStroops || rateStroops > config.maxRateStroops);
  const priceInvalid = rateStroops === null || rateOutOfBand;

  const totalStroops = rateStroops !== null ? rateStroops * BigInt(amount) : null;
  const commissionStroops =
    totalStroops !== null && config !== null
      ? (totalStroops * BigInt(config.commissionBps)) / BPS
      : null;
  const netStroops =
    totalStroops !== null && commissionStroops !== null ? totalStroops - commissionStroops : null;

  const submitList = useCallback(async () => {
    if (!address || rateStroops === null) return;
    await run(
      exchangeCall('add_order', { seller: address, amount: BigInt(amount), rate: rateStroops }),
      amount,
    );
  }, [address, amount, rateStroops, run]);

  const configError = config === null ? readFailure(configQuery, 'the market rules') : null;

  return (
    <Modal label='List shares for sale' className={styles.modal} busy={busy} onClose={onClose}>
      <h2 className={styles.title}>List shares for sale</h2>
      <p className={styles.subtitle}>
        {DEMO_ASSET.name} · {DEMO_ASSET.symbol} · secondary market
      </p>

      <div className={styles.walletRow}>
        <span className={styles.walletLabel}>You hold</span>
        <span className={styles.walletValue}>
          {owned.toString()} {DEMO_ASSET.symbol}
        </span>
      </div>

      <div className={styles.amountRow}>
        <span className={styles.walletLabel}>Shares to list</span>
        <Stepper
          label='shares to list'
          value={amount}
          max={max}
          onChange={setDialled}
          disabled={busy || max === 0}
        />
      </div>

      <div className={styles.priceField}>
        <span className={styles.walletLabel}>
          Price per share
          {config && (
            <>
              {' '}
              ({stroopsToAmount(config.minRateStroops)}–{formatPayment(config.maxRateStroops)})
            </>
          )}
        </span>
        <input
          className={`${styles.priceInput} ${priceInvalid && price !== '' ? styles.invalid : ''}`}
          value={price}
          onChange={(e) => setTypedPrice(e.target.value)}
          inputMode='decimal'
          disabled={busy}
          aria-label={`Price per share in ${PAYMENT_ASSET.code}`}
          aria-invalid={priceInvalid && price !== ''}
        />
      </div>

      <div className={styles.feeRows}>
        <div className={styles.feeRow}>
          <span>Order total</span>
          <b>{totalStroops !== null ? `${formatPayment(totalStroops)}` : '—'}</b>
        </div>
        <div className={styles.feeRow}>
          <span>
            Platform commission
            {config ? ` (${formatBps(config.commissionBps)}%)` : ''}
          </span>
          <b>{commissionStroops !== null ? `${formatPayment(commissionStroops)}` : '—'}</b>
        </div>
        <div className={`${styles.feeRow} ${styles.feeRowStrong}`}>
          <span>You receive if fully sold</span>
          <b>{netStroops !== null ? `${formatPayment(netStroops)}` : '—'}</b>
        </div>
      </div>

      <ConsentCheck
        checked={consent}
        onChange={setConsent}
        disabled={busy}
        text='By continuing, I agree with the terms of this order'
      />

      <Button
        variant='gradient'
        onClick={submitList}
        loading={busy}
        disabled={busy || unresolved || !consent || amount === 0 || priceInvalid || config === null}
      >
        {txLabel ?? `List ${plural(amount, 'share')} for sale`}
      </Button>

      {configError && <LoadError message={configError} onRetry={configQuery.refetch} />}

      {rateOutOfBand && config && (
        <Notice tone='error'>
          The price must stay between {stroopsToAmount(config.minRateStroops)} and{' '}
          {formatPayment(config.maxRateStroops)} per share — the band fixed on-chain when the
          exchange was deployed.
        </Notice>
      )}

      <p className={styles.note}>
        Your shares move into on-chain escrow until someone buys them or you cancel the order.
        Buyers pay you directly — the contract deducts the platform commission and sends the rest
        straight to your wallet.
      </p>

      <TxFeedback
        state={list}
        onRecheck={recheck}
        success={(listed) => (
          <>
            Listed <b>{plural(listed, 'share')}</b> on the secondary market.
          </>
        )}
      />
    </Modal>
  );
}
