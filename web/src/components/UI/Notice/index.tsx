import type { ReactNode } from 'react';
import styles from './Notice.module.scss';

interface Props {
  tone: 'error' | 'success';
  className?: string;
  children: ReactNode;
}

/**
 * A boxed message that is also announced: an error interrupts (`alert`), a
 * success waits its turn (`status`).
 */
export function Notice({ tone, className, children }: Props) {
  return (
    <div
      className={[styles.notice, styles[tone], className].filter(Boolean).join(' ')}
      role={tone === 'error' ? 'alert' : 'status'}
    >
      {children}
    </div>
  );
}

interface LoadErrorProps {
  /** What could not be read, as a sentence. */
  message: string;
  /** Leave out when a retry happens on its own (a polled read). */
  onRetry?: () => unknown;
  className?: string;
}

/** A text-style button inside a notice: the one thing to do about it. */
export function NoticeAction({
  onClick,
  children,
}: {
  onClick: () => unknown;
  children: ReactNode;
}) {
  // Called bare: a refetch handed the click event would read it as options.
  return (
    <button type='button' className={styles.retry} onClick={() => onClick()}>
      {children}
    </button>
  );
}

/**
 * A read that failed, said out loud. Never rendered as an empty list or a
 * zero: "no orders" and "could not ask" are different facts.
 */
export function LoadError({ message, onRetry, className }: LoadErrorProps) {
  return (
    <Notice tone='error' className={className}>
      {message}
      {onRetry && (
        <>
          {' '}
          <NoticeAction onClick={onRetry}>Try again</NoticeAction>
        </>
      )}
    </Notice>
  );
}
