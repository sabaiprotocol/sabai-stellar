'use client';

import type { KeyboardEvent, ReactNode } from 'react';
import { useRef } from 'react';
import styles from './TabsNav.module.scss';

export interface Tab<T extends string = string> {
  label: string;
  value: T;
}

interface Props<T extends string> {
  /** Shared with the matching `TabPanel`, which the tabs point at. */
  id: string;
  /** What this set of tabs switches between. */
  label: string;
  tabs: readonly Tab<T>[];
  activeValue: T;
  onTabClick: (value: T) => void;
}

const tabId = (id: string, value: string) => `${id}-tab-${value}`;
const panelId = (id: string) => `${id}-panel`;

const STEP: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

/**
 * A tab list in the ARIA sense: one tab stop, arrow keys to move between tabs,
 * and the selected tab named as the label of the panel it controls.
 * Generic in the tab value so callers keep their own union, no casts.
 */
export function TabsNav<T extends string>({ id, label, tabs, activeValue, onTabClick }: Props<T>) {
  const buttons = useRef(new Map<T, HTMLButtonElement>());

  const onKeyDown = (e: KeyboardEvent, index: number) => {
    const step = STEP[e.key];
    const target =
      e.key === 'Home'
        ? tabs[0]
        : e.key === 'End'
          ? tabs[tabs.length - 1]
          : step !== undefined
            ? tabs[(index + step + tabs.length) % tabs.length]
            : undefined;
    if (!target) return;
    e.preventDefault();
    onTabClick(target.value);
    buttons.current.get(target.value)?.focus();
  };

  return (
    <div className={styles.nav}>
      <div className={styles.list} role='tablist' aria-label={label}>
        {tabs.map((tab, index) => {
          const active = activeValue === tab.value;
          return (
            <div key={tab.value} className={styles.item} role='presentation'>
              <button
                ref={(el) => {
                  if (el) buttons.current.set(tab.value, el);
                  else buttons.current.delete(tab.value);
                }}
                type='button'
                role='tab'
                id={tabId(id, tab.value)}
                aria-selected={active}
                aria-controls={panelId(id)}
                tabIndex={active ? 0 : -1}
                className={`${styles.link} ${active ? styles.active : ''}`}
                onClick={() => onTabClick(tab.value)}
                onKeyDown={(e) => onKeyDown(e, index)}
              >
                {tab.label}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface PanelProps {
  /** The `id` of the `TabsNav` this panel belongs to. */
  id: string;
  /** The selected tab, which labels the panel. */
  activeValue: string;
  /** Without one the panel adds no box of its own, so the content keeps
   *  whatever grid or flex layout it was already a child of. */
  className?: string;
  children: ReactNode;
}

export function TabPanel({ id, activeValue, className, children }: PanelProps) {
  return (
    <div
      role='tabpanel'
      id={panelId(id)}
      aria-labelledby={tabId(id, activeValue)}
      className={className ?? styles.panel}
    >
      {children}
    </div>
  );
}
