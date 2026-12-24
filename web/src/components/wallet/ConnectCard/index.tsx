'use client';

import { Button } from '@/components/UI/Button';
import { EmptyCard, EmptyText } from '@/components/UI/EmptyCard';
import { useWallet } from '@/components/wallet/WalletProvider';

interface Props {
  title: string;
  /** What connecting will show on this page. */
  text: string;
}

/** What a wallet-only page shows until a wallet is connected. */
export function ConnectCard({ title, text }: Props) {
  const { restoring, openConnectModal } = useWallet();
  return (
    <EmptyCard title={title}>
      <EmptyText>{text}</EmptyText>
      <Button variant='gradient' onClick={openConnectModal} disabled={restoring}>
        {restoring ? 'Restoring session…' : 'Connect wallet'}
      </Button>
    </EmptyCard>
  );
}
