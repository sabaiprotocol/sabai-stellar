import { AssetCard } from '@/components/market/AssetCard';
import { RecentPurchases } from '@/components/market/RecentPurchases';
import styles from './MarketView.module.scss';

export function MarketView() {
  return (
    <main className={styles.layout}>
      <AssetCard />
      <RecentPurchases />
    </main>
  );
}
