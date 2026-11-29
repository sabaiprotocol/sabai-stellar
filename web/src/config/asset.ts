import deployment from '../../../deployments/testnet.json';
import { formatAmount } from '../lib/format';

/** Shares issued for this asset. Fixed at deployment: the token mints once. */
export const TOTAL_SHARES = BigInt(deployment.asset.totalShares);

const totalSharesText = formatAmount(deployment.asset.totalShares);

/**
 * Demo asset content. FICTIONAL - this property does not exist.
 * See the README compliance disclaimer: testnet demo, not an offering.
 *
 * The name, symbol and share count are the deployed token's, read from the
 * deployment file rather than repeated here; the rest is illustration.
 */
export const DEMO_ASSET = {
  name: deployment.asset.name,
  symbol: deployment.asset.symbol,
  location: 'Phuket, Thailand (fictional demo asset)',
  description:
    `A demo tokenized villa: ${totalSharesText} indivisible shares, each recorded on the ` +
    'Stellar testnet via Soroban smart contracts. Connect a Freighter wallet, ' +
    'buy a fractional share with testnet XLM and verify the transaction ' +
    'on-chain — the full RWA purchase flow in miniature.',
  /** Photos live in /public/assets/images/rwa - the gallery controls
   *  appear automatically when there is more than one. */
  images: [
    '/assets/images/rwa/villa__001.webp',
    '/assets/images/rwa/villa__002.webp',
    '/assets/images/rwa/villa__003.webp',
    '/assets/images/rwa/villa__007.webp',
  ],
  specs: [
    { icon: 'bed', value: '4', label: 'bedrooms' },
    { icon: 'bath', value: '3', label: 'bathrooms' },
    { icon: 'area', value: '420 m²', label: 'built area' },
  ],
  facts: [
    { label: 'Type', value: 'Villa · 4 BR' },
    { label: 'Built area', value: '420 m²' },
    { label: 'Land plot', value: '1,200 m²' },
    { label: 'Total shares', value: totalSharesText },
  ],
} as const;

export type SpecIcon = (typeof DEMO_ASSET.specs)[number]['icon'];
