import { AssetCard } from '@/components/AssetCard';
import { RecentPurchases } from '@/components/RecentPurchases';
import styles from './Dapp.module.scss';

export function Dapp() {
  return (
    <main className={styles.layout}>
      <AssetCard />
      <RecentPurchases />
    </main>
  );
}
