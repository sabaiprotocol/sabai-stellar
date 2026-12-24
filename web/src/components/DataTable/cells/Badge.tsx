import type { ReactNode } from 'react';
import styles from '../DataTable.module.scss';

type Tone = 'green' | 'blue' | 'red' | 'orange' | 'gray';

export function Badge({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={`${styles.badge} ${styles[tone]}`}>{children}</span>;
}
