'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ToggleTheme } from '@/components/toggle/ToggleTheme';
import { Icon } from '@/components/UI/Icon';
import { DEPLOYMENT } from '@/config/deployment';
import { EXPLORER } from '@/config/network';
import { isNavActive, navItemsFor } from '@/constants/nav';
import { useWallet } from '@/hooks/useWallet';
import styles from './MobileMenu.module.scss';

interface Props {
  open: boolean;
  onClose: () => void;
}

/** Slide-in panel below the header: the sidebar navigation plus everything
 *  the compact header bar hides. */
export function MobileMenu({ open, onClose }: Props) {
  const pathname = usePathname();
  const { address } = useWallet();
  const items = navItemsFor(address);

  return (
    // `inert` while closed: the panel is only moved off-screen, so without it
    // Tab would walk through a dozen links nobody can see.
    <nav
      className={`${styles.menu} ${open ? styles.open : ''}`}
      aria-label='Site'
      aria-hidden={!open}
      inert={!open}
    >
      <ul className={styles.list}>
        {items.map((item) => {
          const active = isNavActive(item.href, pathname);
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                className={`${styles.link} ${active ? styles.activeLink : ''}`}
                aria-current={active ? 'page' : undefined}
                onClick={onClose}
              >
                <Icon name={item.icon} />
                <span className={styles.label}>{item.label}</span>
              </Link>
            </li>
          );
        })}
        <li className={styles.row}>
          <span className={styles.label}>Network</span>
          <span className={styles.badge}>Testnet</span>
        </li>
        <li className={styles.row}>
          <span className={styles.label}>Theme</span>
          <ToggleTheme />
        </li>
        <li>
          <a
            className={styles.link}
            href={`${EXPLORER}/contract/${DEPLOYMENT.contracts.assetSale}`}
            target='_blank'
            rel='noreferrer'
            onClick={onClose}
          >
            Sale contract ↗
          </a>
        </li>
        <li>
          <a
            className={styles.link}
            href={`${EXPLORER}/contract/${DEPLOYMENT.contracts.shareToken}`}
            target='_blank'
            rel='noreferrer'
            onClick={onClose}
          >
            Share token ({DEPLOYMENT.asset.symbol}) ↗
          </a>
        </li>
      </ul>
    </nav>
  );
}
