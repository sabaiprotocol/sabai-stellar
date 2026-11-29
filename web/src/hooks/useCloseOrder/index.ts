'use client';

import { useCallback } from 'react';
import { useWallet } from '@/components/WalletProvider';
import { useTxAction } from '@/hooks/useTxAction';
import { exchangeCall } from '@/lib/calls';
import type { Order } from '@/lib/stellar';

/**
 * Cancel one of the connected wallet's own orders. The escrowed shares come
 * back in the same transaction.
 *
 * One cancellation at a time: `closingId` says which order is in flight, so
 * only its own button spins, and a failure stays attached to the order it
 * happened on rather than painting every row.
 */
export function useCloseOrder(onClosed: () => void) {
  const { address } = useWallet();
  const { state, busy, label, run } = useTxAction<bigint>();

  const close = useCallback(
    async (order: Order) => {
      if (!address) return;
      const call = exchangeCall('close_order', { seller: address, order_id: order.id });
      if (await run(call, order.id)) onClosed();
    },
    [address, run, onClosed],
  );

  return {
    close,
    busy,
    closingId: state.step === 'signing' ? state.meta : null,
    /** What the button of the order in flight says. */
    label,
    failed: state.step === 'error' ? { orderId: state.meta, message: state.message } : null,
  };
}
