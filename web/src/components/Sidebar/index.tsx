'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ToggleSidebar } from '@/components/toggle/ToggleSidebar';
import { Icon } from '@/components/UI/Icon';
import { Logo } from '@/components/UI/Logo';
import { DEPLOYMENT } from '@/config/deployment';
import { EXPLORER } from '@/config/network';
import { isNavActive, navItemsFor } from '@/constants/nav';
import { useWallet } from '@/hooks/useWallet';
import styles from './Sidebar.module.scss';

/** Fixed left navigation, desktop only - below the tablet breakpoint the
 *  burger menu carries the same links. */
export function Sidebar() {
  const pathname = usePathname();
  const { address } = useWallet();
  const items = navItemsFor(address);

  return (
    <aside className={styles.aside}>
      {/* Both logo variants render; CSS shows one depending on slim mode. */}
      <Link href='/' className={styles.logo} aria-label='Sabai — home'>
        <span className={styles.logoFull}>
          <Logo />
        </span>
        <span className={styles.logoShort}>
          <Logo short />
        </span>
      </Link>

      <ToggleSidebar className={styles.toggle} />

      <nav className={styles.menu} aria-label='Sections'>
        <ul>
          {items.map((item) => {
            const active = isNavActive(item.href, pathname);
            return (
              <li key={item.href} className={styles.item}>
                <Link
                  href={item.href}
                  className={`${styles.link} ${active ? styles.active : ''}`}
                  aria-current={active ? 'page' : undefined}
                  // The slim rail hides the text, and the icon alone has no name.
                  aria-label={item.label}
                >
                  <Icon name={item.icon} />
                  <span>{item.label}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <div className={styles.bottom}>
        <p>Soroban PoC · Stellar testnet</p>
        <a
          href={`${EXPLORER}/contract/${DEPLOYMENT.contracts.assetSale}`}
          target='_blank'
          rel='noreferrer'
        >
          Sale contract ↗
        </a>
      </div>
    </aside>
  );
}
