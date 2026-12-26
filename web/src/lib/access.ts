import { DEPLOYMENT } from '../config/deployment';

/**
 * Whether `/admin` opens for this wallet at all.
 *
 * Two keys, not one. The operator holds the switches the page actually runs;
 * the admin account gets in read-only: its master key carries no weight, and
 * every admin call needs signatures from two of three separate signer keys,
 * where a browser wallet holding one of them supplies one at most. Both the nav
 * and the page itself ask this, so the tab can never appear for a wallet the
 * page then turns away - or stay hidden from one it would have let in.
 */
export function hasConsoleAccess(address: string | null): boolean {
  return address === DEPLOYMENT.accounts.operator || address === DEPLOYMENT.accounts.admin;
}
