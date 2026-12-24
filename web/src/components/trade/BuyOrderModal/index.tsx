'use client';

import { useCallback, useState } from 'react';
import { ConsentCheck } from '@/components/documents/ConsentCheck';
import { KycGate } from '@/components/kyc/KycGate';
import { Modal } from '@/components/modals/Modal';
import { TxFeedback } from '@/components/tx/TxFeedback';
import { Button } from '@/components/UI/Button';
import { Notice } from '@/components/UI/Notice';
import { Stepper } from '@/components/UI/Stepper';
import { useWallet } from '@/components/wallet/WalletProvider';
import { DEMO_ASSET } from '@/config/asset';
import { useOrders } from '@/hooks/useChainData';
import { useKycGate } from '@/hooks/useKycGate';
import { useTxAction } from '@/hooks/useTxAction';
import { exchangeCall } from '@/lib/calls';
import { clampAmount, formatPayment, plural, shortAddress } from '@/lib/format';
import type { Order } from '@/lib/stellar';
import styles from './BuyOrderModal.module.scss';

interface Props {
  /** The order as it was when the user picked it. */
  order: Order;
  onClose: () => void;
}

/** Fill someone else's sell order, fully or in part. */
export function BuyOrderModal({ order: picked, onClose }: Props) {
  const { address } = useWallet();
  // The book moves while the form is open: another buyer can take part of the
  // order or all of it. The live entry is what the stepper and the price follow.
  const book = useOrders().data;
  const live = book?.find((o) => o.id === picked.id);
  const order = live ?? picked;
  const gone = book !== undefined && live === undefined;
  const kyc = useKycGate(address);
  const {
    state: buy,
    busy: signing,
    unresolved,
    label: txLabel,
    run,
    recheck,
  } = useTxAction<{ shares: number; cost: bigint }>();
  const [dialled, setDialled] = useState(1);
  const [consent, setConsent] = useState(false);

  const busy = signing || kyc.registering;
  const max = gone ? 0 : Number(order.remaining);
  const amount = clampAmount(dialled, max);

  /** An order's price is fixed when it is placed, so this is what a fill charges. */
  const costStroops = order.rate * BigInt(amount);

  const submitBuy = useCallback(async () => {
    if (!address) return;
    await run(
      exchangeCall('swap_order', { buyer: address, order_id: order.id, amount: BigInt(amount) }),
      { shares: amount, cost: costStroops },
    );
  }, [address, order.id, amount, costStroops, run]);

  return (
    <Modal label='Buy from order' className={styles.modal} busy={busy} onClose={onClose}>
      <h2 className={styles.title}>Buy from order #{order.id.toString()}</h2>
      <p className={styles.subtitle}>
        {DEMO_ASSET.name} · {DEMO_ASSET.symbol} · secondary market
      </p>

      <div className={styles.walletRow}>
        <span className={styles.walletLabel}>Seller</span>
        <span className={styles.walletValue} title={order.seller}>
          {shortAddress(order.seller)}
        </span>
      </div>

      <div className={styles.walletRow}>
        <span className={styles.walletLabel}>Price per share</span>
        <span className={styles.walletValue}>{formatPayment(order.rate)}</span>
      </div>

      <div className={styles.walletRow}>
        <span className={styles.walletLabel}>Available in this order</span>
        <span className={styles.walletValue}>
          {order.remaining.toString()} {DEMO_ASSET.symbol}
        </span>
      </div>

      <div className={styles.amountRow}>
        <span className={styles.walletLabel}>Shares to buy</span>
        <Stepper
          label='shares to buy'
          value={amount}
          max={max}
          onChange={setDialled}
          disabled={busy || max === 0}
        />
      </div>

      <KycGate
        kyc={kyc}
        busy={busy}
        note='The secondary market asks the same on-chain registry as the primary sale — one free transaction adds your address.'
      >
        <ConsentCheck
          checked={consent}
          onChange={setConsent}
          disabled={busy}
          text='By continuing, I agree with the terms of this trade'
        />
        <Button
          variant='gradient'
          onClick={submitBuy}
          loading={signing}
          disabled={busy || unresolved || !consent || amount === 0}
        >
          {txLabel ?? `Buy for ${formatPayment(costStroops)}`}
        </Button>
      </KycGate>

      {gone && buy.step !== 'done' && (
        <Notice tone='error'>
          This order is no longer on the book — it was filled or cancelled.
        </Notice>
      )}

      <p className={styles.note}>
        You pay the seller directly on-chain: the contract sends them the price minus the platform
        commission and hands you the shares in the same atomic transaction.
      </p>

      <TxFeedback
        state={buy}
        onRecheck={recheck}
        success={(bought) => (
          <>
            You bought <b>{plural(bought.shares, 'share')}</b> from {shortAddress(order.seller)} for{' '}
            <b>{formatPayment(bought.cost)}</b>.
          </>
        )}
      />
    </Modal>
  );
}
