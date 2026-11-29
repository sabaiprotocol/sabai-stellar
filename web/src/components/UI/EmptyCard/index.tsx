import type { ReactNode } from 'react';
import styles from './EmptyCard.module.scss';

interface Props {
  title: string;
  /** Paragraphs, and usually one button after them. */
  children: ReactNode;
}

/** The centred card a page shows instead of its content. */
export function EmptyCard({ title, children }: Props) {
  return (
    <div className={styles.card}>
      <h2 className={styles.title}>{title}</h2>
      {children}
    </div>
  );
}

export function EmptyText({ children }: { children: ReactNode }) {
  return <p className={styles.text}>{children}</p>;
}
