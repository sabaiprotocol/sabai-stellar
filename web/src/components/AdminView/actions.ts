import { PAYMENT_ASSET } from '@/config/deployment';
import { type ContractCall, exchangeCall, registryCall, rewardsCall, saleCall } from '@/lib/calls';
import {
  amountToStroops,
  formatAmount,
  formatBps,
  formatPayment,
  formatStroops,
  shortAddress,
} from '@/lib/format';
import { type AdminState, DEPLOYMENT } from '@/lib/stellar';

const { quorum, signers } = DEPLOYMENT.governance;

/**
 * The operator console as data: every switch the page offers, what it says
 * about itself and the call it signs. One component renders all of them, so
 * the busy state, the role check and the result line are written once.
 *
 * Text is plain strings; a span in backticks is rendered as code.
 */

/** Who can send an action from a browser wallet. */
export type Signer =
  /** The hot key the switches answer to. */
  | 'operator'
  /** Anyone with an account of their own - not the multisig, whose master
   *  key carries no weight, so Freighter cannot source a payment from it. */
  | 'any-account';

export interface AdminButton {
  /** Unique on the page: names the transaction while it runs and after. */
  id: string;
  label: string;
  /** The quieter style, for the direction that stops or takes back. */
  quiet?: boolean;
  /** The call, given the connected key and what the field holds - or null
   *  while the field does not hold a value the contract would take. */
  call: (caller: string, value: string) => ContractCall | null;
  /** The contract is already where this button would put it. */
  done?: (state: AdminState) => boolean;
  /** What the button says instead, once it is done. */
  doneLabel?: string;
}

export interface AdminAction {
  title: string;
  /** Paragraphs. */
  text: string[];
  signer: Signer;
  /** A single input the buttons read, when they need a value. */
  field?: { label: string; placeholder: string; inputMode: 'decimal' | 'numeric' };
  buttons: AdminButton[];
}

export interface AdminPanel {
  title: string;
  /** The contracts the panel's actions call. */
  hint: string;
  actions: AdminAction[];
}

const U64_MAX = 2n ** 64n - 1n;

/** "42" -> 42n; null for anything that is not an order id the contract could hold. */
export function parseOrderId(input: string): bigint | null {
  const trimmed = input.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const id = BigInt(trimmed);
  return id <= U64_MAX ? id : null;
}

export const PANELS: AdminPanel[] = [
  {
    title: 'Incident switch',
    hint: 'compliance-registry contract',
    actions: [
      {
        title: 'Halt the asset',
        text: [
          'One transaction against the registry stops every movement of shares the registry is asked about: transfers, purchases, buybacks, listings, fills and cancellations. The share token, the sale and the exchange all ask this contract whether an address may hold shares, so none of them needs a pause of its own.',
          'It does not stop the admin’s forced return of shares to the treasury (`revoke_shares`), deposits of income, or claims: rent already earned stays claimable, because halting the asset is not the same as withholding a holder’s money. Suspending one investor is the KYC provider’s `freeze`, not this.',
          `Lifting it needs ${quorum} of ${signers} admin signatures, which is why there is no Resume button here.`,
        ],
        signer: 'operator',
        buttons: [
          {
            id: 'halt',
            label: 'Halt',
            quiet: true,
            call: (caller) => registryCall('pause', { caller }),
            done: (s) => s.paused,
            doneLabel: 'Halted',
          },
        ],
      },
    ],
  },
  {
    title: 'Markets',
    hint: 'asset-sale and asset-exchange contracts',
    actions: [
      {
        title: 'Primary sale',
        text: [
          'Close new purchases (`set_available`). Selling back to the buyback pool keeps working either way: closing distribution must not trap a holder who wants out.',
          `Opening the sale again needs ${quorum} of ${signers} admin signatures, which is why there is no Open button here: a stolen operator key can stop a sale and cannot restart one the admin stopped.`,
        ],
        signer: 'operator',
        buttons: [
          {
            id: 'close-sale',
            label: 'Close',
            quiet: true,
            call: (caller) => saleCall('set_available', { caller, available: false }),
            done: (s) => !s.sale.available,
          },
        ],
      },
      {
        title: 'Secondary market',
        text: [
          'Pause new orders and fills. Sellers can still cancel and take their escrow back while the market is paused — but not while the asset is halted, or while the seller is suspended or no longer cleared, because the refund is a share transfer the registry has to clear.',
          `Re-opening the market needs ${quorum} of ${signers} admin signatures, for the same reason as the sale.`,
        ],
        signer: 'operator',
        buttons: [
          {
            id: 'pause-exchange',
            label: 'Pause',
            quiet: true,
            call: (caller) => exchangeCall('set_available', { caller, available: false }),
            done: (s) => !s.exchange.available,
          },
        ],
      },
      {
        title: 'Force-cancel an order',
        text: [
          'Moderation tool (`close_order_by`): the escrowed shares can only go back to the seller, never to whoever cancelled it. That is what makes it safe to leave with a hot key.',
          'If the seller cannot receive shares right now — suspended, no longer cleared, or the asset is halted — the order still leaves the book, and the shares are held by the exchange in the seller’s name. The seller collects them from their portfolio once they are eligible again.',
        ],
        signer: 'operator',
        field: { label: 'Order id to force-cancel', placeholder: 'order id', inputMode: 'numeric' },
        buttons: [
          {
            id: 'force-cancel',
            label: 'Cancel',
            quiet: true,
            call: (caller, value) => {
              const orderId = parseOrderId(value);
              return orderId === null
                ? null
                : exchangeCall('close_order_by', { caller, order_id: orderId });
            },
          },
        ],
      },
    ],
  },
  {
    title: 'Money in',
    hint: 'rewards-distributor and the buyback pool',
    actions: [
      {
        title: 'Deposit a reward round',
        text: [
          `Distribute ${PAYMENT_ASSET.code} pro rata across all ${formatAmount(DEPLOYMENT.asset.totalShares)} shares (\`deposit\`), to whoever holds them at that moment. Holders then claim from their portfolio. Safe for a hot key because the money only moves inward: nothing in that contract sends it anywhere but to a holder claiming their own share.`,
        ],
        signer: 'operator',
        field: {
          label: `Reward round amount in ${PAYMENT_ASSET.code}`,
          placeholder: '50',
          inputMode: 'decimal',
        },
        buttons: [
          {
            id: 'deposit',
            label: 'Deposit',
            call: (from, value) => {
              const amount = amountToStroops(value);
              return amount === null ? null : rewardsCall('deposit', { from, amount });
            },
          },
        ],
      },
      {
        title: 'Fund the buyback pool',
        text: [
          `Move ${PAYMENT_ASSET.code} from this wallet into the pool that pays instant sell-backs (\`fund_buyback\`). Permissionless — anyone may top it up, so this one needs no role at all.`,
        ],
        signer: 'any-account',
        field: {
          label: `Amount to add to the buyback pool, in ${PAYMENT_ASSET.code}`,
          placeholder: '500',
          inputMode: 'decimal',
        },
        buttons: [
          {
            id: 'fund-buyback',
            label: 'Fund',
            call: (from, value) => {
              const amount = amountToStroops(value);
              return amount === null ? null : saleCall('fund_buyback', { from, amount });
            },
          },
        ],
      },
    ],
  },
];

/** A power of the multisig admin, and how it is exercised instead. */
export interface AdminOnly {
  title: string;
  text: string;
  /** A command to run from the repository root, or the entrypoint to call. */
  how: string;
}

/**
 * Everything the multisig admin holds and the console therefore cannot run.
 *
 * They are listed rather than hidden. A console that only shows what the
 * connected key can do makes the boundary invisible, and the boundary is the
 * interesting part: a browser wallet holding one signer key supplies one
 * signature at most, and each of these needs two of three.
 *
 * The scripts live in the `scripts` workspace, so a command run from the
 * repository root names it.
 */
export const ADMIN_ONLY: AdminOnly[] = [
  {
    title: 'Lift the halt',
    text: 'Halting is one hot signature; starting the asset again is not. Being wrong about stopping costs an hour of downtime, being wrong about restarting can cost an investor their money.',
    how: 'npm run admin --workspace scripts -- resume',
  },
  {
    title: 'Open the sale or the market',
    text: 'Closing either is one hot signature; opening is not. A market the admin closed during an incident is exactly what a stolen operator key would be used to restart. The market is `open-exchange`.',
    how: 'npm run admin --workspace scripts -- open-sale',
  },
  {
    title: 'Change the share price',
    text: 'A price of one stroop empties the inventory into whoever notices first, so a stolen operator key would be worth the whole tranche.',
    how: 'npm run admin --workspace scripts -- set-price 120',
  },
  {
    title: 'Withdraw from the buyback pool',
    text: 'The only entrypoint in the sale that moves money outward.',
    how: 'npm run admin --workspace scripts -- withdraw-buyback 100',
  },
  {
    title: 'Issue or return shares',
    text: 'The issuance already ran and can never run again, whoever signs. A forced return takes shares from a holder without their signature and can send them only to the treasury address fixed at deployment.',
    how: 'share_token.mint / revoke_shares, 2-of-3',
  },
  {
    title: 'Replace the contract code',
    text: 'An upgrade uploads the new wasm and re-points the contract at it; the address and the stored state stay as they are.',
    how: 'npm run upgrade --workspace scripts',
  },
  {
    title: 'Hand the admin role on',
    text: 'A handover names a successor on all five contracts, who then has to sign for it themselves.',
    how: 'npm run admin --workspace scripts -- transfer-admin <G…>',
  },
];

/** The label of a button, by its id - for the line that reports its outcome. */
export function actionLabel(id: string): string {
  for (const panel of PANELS) {
    for (const action of panel.actions) {
      const button = action.buttons.find((b) => b.id === id);
      if (button) return `${action.title}: ${button.label}`;
    }
  }
  return id;
}

/** One tile of the state strip above the panels. */
export interface AdminStat {
  label: string;
  value: (state: AdminState) => string;
}

export const STATS: AdminStat[] = [
  { label: 'Share price', value: (s) => `${formatPayment(s.sale.priceStroops)}` },
  { label: 'Sale status', value: (s) => (s.sale.available ? 'Open' : 'Closed') },
  { label: 'Deployment', value: (s) => (s.paused ? 'HALTED' : 'Live') },
  {
    label: 'Held / supply',
    value: (s) => `${s.totalSupply - s.sale.remaining} / ${s.totalSupply}`,
  },
  // Held here vs actually on offer: a closed sale is sitting on inventory it
  // will not sell, and the two numbers diverge.
  { label: 'Inventory / on offer', value: (s) => `${s.sale.remaining} / ${s.sale.forSale}` },
  {
    label: 'Commission sale / market',
    value: (s) => `${formatBps(s.sale.commissionBps)}% / ${formatBps(s.exchange.commissionBps)}%`,
  },
  { label: 'Buyback pool', value: (s) => `${formatPayment(s.buybackPool)}` },
  { label: 'Rewards deposited', value: (s) => `${formatPayment(s.rewardsDeposited)}` },
  // The solvency pair. Read off the contract, not computed here: the pool has
  // to cover every claim still outstanding.
  {
    label: 'Rewards pool / owed',
    value: (s) => `${formatStroops(s.rewardsPool)} / ${formatPayment(s.rewardsOutstanding)}`,
  },
  { label: 'Exchange status', value: (s) => (s.exchange.available ? 'Open' : 'Paused') },
  { label: 'Open orders / escrow', value: (s) => `${s.openOrders} / ${s.escrowedShares}` },
  // Read from the registry, not from the deployment file: a role rotated after
  // this build was made would otherwise show the old key.
  {
    label: 'Handover pending',
    value: (s) => (s.roles.pendingAdmin ? shortAddress(s.roles.pendingAdmin) : 'no'),
  },
];
