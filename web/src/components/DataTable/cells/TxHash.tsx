'use client';

import { useCallback, useState } from 'react';
import { Icon } from '@/components/UI/Icon';
import { EXPLORER } from '@/config/network';
import styles from '../DataTable.module.scss';

export function TxHash({ hash }: { hash: string }) {
  const [copied, setCopied] = useState(false);

  const copy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(hash);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked - the explorer link still carries the hash */
    }
  }, [hash]);

  return (
    <span className={styles.hash}>
      <a
        className={styles.hashLink}
        href={`${EXPLORER}/tx/${hash}`}
        target='_blank'
        rel='noreferrer'
      >
        {hash.slice(0, 6)}…{hash.slice(-4)} ↗
      </a>
      <button
        type='button'
        className={`${styles.copy} ${copied ? styles.copied : ''}`}
        onClick={copy}
        aria-label='Copy transaction hash'
        title={copied ? 'Copied' : 'Copy hash'}
      >
        <Icon name='copy-file' />
      </button>
    </span>
  );
}
