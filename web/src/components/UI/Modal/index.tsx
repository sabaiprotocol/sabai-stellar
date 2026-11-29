'use client';

import type { CSSProperties, ReactNode } from 'react';
import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useModalTransition } from '@/hooks/useModalTransition';
import styles from './Modal.module.scss';

interface Props {
  /** Accessible name of the dialog. */
  label: string;
  /** Sheet width in px; it never exceeds the viewport. */
  width?: number;
  /** Applied to the sheet - padding, layout and typography live in the caller. */
  className?: string;
  /** Holds the dialog open while a signature is pending: the backdrop, Esc and
   *  the close button all stop closing it until the call has an outcome. */
  busy?: boolean;
  /** Suppresses the default close button; the content supplies its own. */
  hideClose?: boolean;
  /** Closes the modal once this turns true, keeping the exit animation. */
  closeWhen?: boolean;
  onClose: () => void;
  /** Function form receives the animated close, for content that closes itself. */
  children: ReactNode | ((close: () => void) => ReactNode);
}

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'video[controls]',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

/** What Tab can land on inside `root`, in document order. */
function focusableIn(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => el.getClientRects().length > 0,
  );
}

/**
 * Dialog shell: backdrop, sheet, enter/exit animation, Esc, scroll lock, and
 * focus - moved into the dialog when it opens, kept inside it while it is the
 * topmost one, and handed back to whatever opened it when it closes.
 *
 * Always portalled onto document.body. A sheet keeps the `transform` from its
 * entry animation, which would make it the containing block for any nested
 * `position: fixed` dialog - a document opened from the buy sheet would then
 * be sized and clipped by that sheet. Portalling also means stacking follows
 * mount order, so nested dialogs need no z-index bookkeeping.
 */
export function Modal({
  label,
  width = 420,
  className,
  busy = false,
  hideClose = false,
  closeWhen = false,
  onClose,
  children,
}: Props) {
  const { closing, close, requestClose, isTopmost } = useModalTransition(onClose, busy);
  const sheet = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (closeWhen) close();
  }, [closeWhen, close]);

  // Focus goes to the sheet itself rather than to its first control: the
  // dialog's name is announced, and no button is one stray Enter from firing.
  useEffect(() => {
    const opener = document.activeElement;
    sheet.current?.focus();
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const root = sheet.current;
      if (e.key !== 'Tab' || !root || !isTopmost()) return;
      const items = focusableIn(root);
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (!first || !last) {
        e.preventDefault();
        root.focus();
      } else if (active === root || !root.contains(active)) {
        // On the sheet itself, or lost to the page behind (the focused control
        // was disabled or removed): step back in at the matching end.
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [isTopmost]);

  if (typeof window === 'undefined') return null;

  return createPortal(
    <div
      className={`${styles.backdrop} ${closing ? styles.isClosing : ''}`}
      onClick={requestClose}
      role='presentation'
    >
      <div
        ref={sheet}
        className={`${styles.sheet} ${className ?? ''}`}
        style={{ '--modal-width': `${width}px` } as CSSProperties}
        onClick={(e) => e.stopPropagation()}
        role='dialog'
        aria-modal='true'
        aria-label={label}
        aria-busy={busy || undefined}
        tabIndex={-1}
      >
        {!hideClose && (
          <button
            type='button'
            className={styles.close}
            onClick={requestClose}
            disabled={busy}
            aria-label='Close'
          >
            ✕
          </button>
        )}
        {typeof children === 'function' ? children(requestClose) : children}
      </div>
    </div>,
    window.document.body,
  );
}
