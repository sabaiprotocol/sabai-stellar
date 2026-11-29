/** localStorage keys, in one place: the pre-paint script in the root layout
 *  reads the same ones the toggles write. */
export const STORAGE_KEYS = {
  /** Set while the user is connected, so a reload restores the session silently. */
  wallet: 'slr1-wallet',
  theme: 'slr1-theme',
  sidebar: 'slr1-sidebar',
} as const;
