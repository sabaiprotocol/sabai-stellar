'use client';

import { useCallback, useState } from 'react';
import { ConsentCheck } from '@/components/documents/ConsentCheck';
import { KycGate } from '@/components/kyc/KycGate';
import { Modal } from '@/components/modals/Modal';
import { TxFeedback } from '@/components/tx/TxFeedback';
import { Button } from '@/components/UI/Button';
import { LoadError } from '@/components/UI/Notice';
import { Stepper } from '@/components/UI/Stepper';
import { useWallet } from '@/components/wallet/WalletProvider';
import { DEMO_ASSET, TOTAL_SHARES } from '@/config/asset';
import { readFailure, useSaleState } from '@/hooks/useChainData';
import { useKycGate } from '@/hooks/useKycGate';
import { useTxAction } from '@/hooks/useTxAction';
import { saleCall } from '@/lib/calls';
import { clampAmount, formatBalance, formatPayment, plural } from '@/lib/format';
import { FRIENDBOT_URL } from '@/lib/stellar';
import styles from './PurchaseModal.module.scss';

interface Props {
  onClose: () => void;
}

export function PurchaseModal({ onClose }: Props) {
  const { address, xlmBalance, shareBalance, balanceError, refreshBalances } = useWallet();
  const saleQuery = useSaleState();
  const sale = saleQuery.data ?? null;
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
  const [funding, setFunding] = useState<'idle' | 'busy' | 'done' | 'error'>('idle');
  const [consent, setConsent] = useState(false);

  const busy = signing || kyc.registering;

  const fundWithFriendbot = useCallback(async () => {
    if (!address) return;
    setFunding('busy');
    try {
      const res = await fetch(`${FRIENDBOT_URL}/?addr=${encodeURIComponent(address)}`);
      if (!res.ok) throw new Error(`friendbot: HTTP ${res.status}`);
      setFunding('done');
      // Friendbot answers once it has submitted, and Horizon only knows the
      // account after that ledger closes and is ingested a few seconds later.
      // A single read here always comes back empty, so keep asking.
      for (let i = 0; i < 15; i++) {
        if (await refreshBalances()) return;
        await new Promise((r) => setTimeout(r, 1500));
      }
    } catch {
      setFunding('error');
    }
  }, [address, refreshBalances]);

  /**
   * The stepper cannot walk past what `buy` would actually accept. That is
   * `available_for_purchase`, not `remaining`: a sale switched off is holding
   * inventory it will not sell, and offering it here would let the user sign
   * for shares the contract then refuses.
   */
  const maxShares = sale ? Number(sale.forSale) : 1;
  const soldOut = sale !== null && sale.forSale === 0n;
  /** The one amount everything below uses: shown, quoted and signed for. */
  const amount = clampAmount(dialled, maxShares);
  const costStroops = sale && amount > 0 ? sale.priceStroops * BigInt(amount) : null;

  const submitBuy = useCallback(async () => {
    if (!address || costStroops === null) return;
    await run(
      // The quote on the button, sent as the ceiling the contract enforces:
      // a price raised before this lands aborts instead of charging more.
      saleCall('buy', { buyer: address, amount: BigInt(amount), max_cost: costStroops }),
      { shares: amount, cost: costStroops },
    );
  }, [address, costStroops, amount, run]);

  const owned = shareBalance ?? 0n;
  const ownershipPct =
    owned > 0n ? (Number((owned * 10_000n) / TOTAL_SHARES) / 100).toFixed(2) : null;
  const positionValue = sale && owned > 0n ? formatPayment(sale.priceStroops * owned) : null;
  const saleError = sale === null ? readFailure(saleQuery, 'the sale') : null;

  return (
    <Modal label='Buy a fractional share' className={styles.modal} busy={busy} onClose={onClose}>
      <h2 className={styles.title}>Buy a fractional share</h2>
      <p className={styles.subtitle}>
        {DEMO_ASSET.name} · {DEMO_ASSET.symbol}
      </p>

      <div className={styles.walletRow}>
        <span className={styles.walletLabel}>XLM balance</span>
        <span className={styles.walletValue}>
          {xlmBalance === undefined
            ? '…'
            : xlmBalance !== null
              ? formatBalance(xlmBalance)
              : funding === 'idle' || funding === 'error'
                ? '— (fund via friendbot)'
                : 'Funding…'}
        </span>
      </div>

      <div className={styles.amountRow}>
        <span className={styles.walletLabel}>Shares</span>
        <Stepper
          label='shares to buy'
          value={amount}
          max={maxShares}
          onChange={setDialled}
          disabled={busy || soldOut}
        />
      </div>

      {saleError && <LoadError message={saleError} onRetry={saleQuery.refetch} />}

      <KycGate
        kyc={kyc}
        busy={busy}
        note='This asset is KYC-gated on-chain: the share token asks the compliance registry before shares move, so an address it has not cleared cannot receive any. One free transaction adds yours — in production a licensed KYC provider signs this instead.'
      >
        <ConsentCheck checked={consent} onChange={setConsent} disabled={busy} />
        <Button
          variant='gradient'
          onClick={submitBuy}
          loading={signing}
          disabled={busy || unresolved || !consent || !sale || !sale.available || soldOut}
        >
          {txLabel ??
            (soldOut
              ? 'Sold out — try the secondary market'
              : sale && !sale.available
                ? 'The sale is closed right now'
                : costStroops !== null
                  ? `Buy for ${formatPayment(costStroops)}`
                  : 'Loading…')}
        </Button>
      </KycGate>

      <TxFeedback
        state={buy}
        onRecheck={recheck}
        success={(bought) => (
          <>
            You bought <b>{plural(bought.shares, 'share')}</b> of {DEMO_ASSET.symbol} for{' '}
            <b>{formatPayment(bought.cost)}</b>.
          </>
        )}
      />

      {owned > 0n && (
        <div className={styles.position}>
          <h3 className={styles.positionTitle}>My position</h3>
          <div className={styles.positionRow}>
            <span>Shares owned</span>
            <b>
              {owned.toString()} {DEMO_ASSET.symbol}
            </b>
          </div>
          {ownershipPct && (
            <div className={styles.positionRow}>
              <span>Ownership</span>
              <b>{ownershipPct}%</b>
            </div>
          )}
          {positionValue && (
            <div className={styles.positionRow}>
              <span>Position value</span>
              <b>{positionValue}</b>
            </div>
          )}
        </div>
      )}

      {balanceError && <LoadError message={balanceError} onRetry={refreshBalances} />}

      {/* Offered only when Horizon said the account does not exist - not while
          the balance is merely unknown. */}
      {xlmBalance === null && (
        <p className={styles.hint}>
          {funding === 'done' ? (
            'Account funded — 10,000 test XLM received. The balance updates in a moment.'
          ) : (
            <>
              Need test XLM?{' '}
              <button
                type='button'
                className={styles.hintAction}
                onClick={fundWithFriendbot}
                disabled={funding === 'busy'}
              >
                {funding === 'busy' ? 'Funding…' : 'Fund this account with friendbot (free)'}
              </button>
              <span role='status'>
                {funding === 'error' && ' Friendbot did not respond — try again in a minute.'}
              </span>
            </>
          )}
        </p>
      )}
    </Modal>
  );
}
