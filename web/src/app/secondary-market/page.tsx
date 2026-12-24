import type { Metadata } from 'next';
import { SecondaryMarketView } from '@/components/secondaryMarket/SecondaryMarketView';

export const metadata: Metadata = {
  title: 'Secondary market — Sabai RWA on Stellar',
};

export default function SecondaryMarketPage() {
  return <SecondaryMarketView />;
}
