'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/** Must match the exit animation duration in the modal SCSS. */
const EXIT_MS = 200;

/**
 * Every mounted modal, innermost last. Modals nest - a document opens on top
 * of the buy sheet - so Esc and the focus trap must reach only the topmost
 * one, and the body scroll lock must survive until the LAST of them closes.
 */
const stack: symbol[] = [];

/**
 * Shared modal lifecycle: Esc-to-close, body scroll lock, and a graceful
 * exit - closing flips `closing` (the SCSS plays the reverse animation) and
 * only then the parent unmounts the modal.
 *
 * `locked` holds the modal open against the user: while a signature is
 * pending, Esc must not dismiss the only place its result will be shown.
 */
export function useModalTransition(onClose: () => void, locked = false) {
  const [closing, setClosing] = useState(false);
  const timer = useRef<number | null>(null);
  /** Identity of this modal inside `stack`; stable across re-renders. */
  const [token] = useState(() => Symbol('modal'));

  // Consumers pass inline callbacks, so the latest ones are kept in refs and
  // nothing below has to re-subscribe when they change identity.
  const onCloseRef = useRef(onClose);
  const lockedRef = useRef(locked);
  useEffect(() => {
    onCloseRef.current = onClose;
    lockedRef.current = locked;
  });

  /** Start the exit and unmount when it has played. Safe to call twice. */
  const close = useCallback(() => {
    if (timer.current !== null) return;
    setClosing(true);
    timer.current = window.setTimeout(() => onCloseRef.current(), EXIT_MS);
  }, []);

  /** The user asking to close: honoured unless the modal is locked. */
  const requestClose = useCallback(() => {
    if (!lockedRef.current) close();
  }, [close]);

  const isTopmost = useCallback(() => stack[stack.length - 1] === token, [token]);

  useEffect(() => {
    stack.push(token);
    document.body.style.overflow = 'hidden';
    return () => {
      const i = stack.lastIndexOf(token);
      if (i !== -1) stack.splice(i, 1);
      if (stack.length === 0) document.body.style.overflow = '';
      if (timer.current !== null) {
        window.clearTimeout(timer.current);
        timer.current = null;
      }
    };
  }, [token]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isTopmost()) requestClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [requestClose, isTopmost]);

  return { closing, close, requestClose, isTopmost };
}
