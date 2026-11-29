import { type ContractCall, exchangeCall, registryCall, rewardsCall, saleCall } from '@/lib/calls';
import { formatAmount, formatBps, formatXlm, shortAddress, xlmToStroops } from '@/lib/format';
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
        title: 'Halt every movement of shares',
        text: [
          'One transaction against the registry stops minting, transfers, purchases, buybacks, listings and fills across all five contracts — every write asks this contract whether an address may hold shares, so nothing else needs a pause of its own. Rent already earned stays claimable: halting the asset is not the same as withholding a holder’s money. Suspending one investor is the KYC provider’s `freeze`, not this.',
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
          'Open or close new purchases (`set_available`). Selling back to the buyback pool keeps working either way: closing distribution must not trap a holder who wants out.',
        ],
        signer: 'operator',
        buttons: [
          {
            id: 'open-sale',
            label: 'Open',
            call: (caller) => saleCall('set_available', { caller, available: true }),
            done: (s) => s.sale.available,
          },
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
        text: ['Pause new orders and fills. Sellers can always cancel and reclaim their escrow.'],
        signer: 'operator',
        buttons: [
          {
            id: 'open-exchange',
            label: 'Open',
            call: (caller) => exchangeCall('set_available', { caller, available: true }),
            done: (s) => s.exchange.available,
          },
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
          'Moderation tool (`close_order_by`): the escrowed shares always go back to the seller, never to whoever cancelled it. That is what makes it safe to leave with a hot key.',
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
          `Distribute XLM pro rata across all ${formatAmount(DEPLOYMENT.asset.totalShares)} shares (\`deposit\`), to whoever holds them at that moment. Holders then claim from their portfolio. Safe for a hot key because the money only moves inward: nothing in that contract sends it anywhere but to a holder claiming their own share.`,
        ],
        signer: 'operator',
        field: { label: 'Reward round amount in XLM', placeholder: '50', inputMode: 'decimal' },
        buttons: [
          {
            id: 'deposit',
            label: 'Deposit',
            call: (from, value) => {
              const amount = xlmToStroops(value);
              return amount === null ? null : rewardsCall('deposit', { from, amount });
            },
          },
        ],
      },
      {
        title: 'Fund the buyback pool',
        text: [
          'Move XLM from this wallet into the pool that pays instant sell-backs (`fund_buyback`). Permissionless — anyone may top it up, so this one needs no role at all.',
        ],
        signer: 'any-account',
        field: {
          label: 'Amount to add to the buyback pool, in XLM',
          placeholder: '500',
          inputMode: 'decimal',
        },
        buttons: [
          {
            id: 'fund-buyback',
            label: 'Fund',
            call: (from, value) => {
              const amount = xlmToStroops(value);
              return amount === null ? null : saleCall('fund_buyback', { from, amount });
            },
          },
        ],
      },
    ],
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
  { label: 'Share price', value: (s) => `${formatXlm(s.sale.priceStroops)} XLM` },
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
  { label: 'Buyback pool', value: (s) => `${formatXlm(s.buybackPool)} XLM` },
  { label: 'Rewards deposited', value: (s) => `${formatXlm(s.rewardsDeposited)} XLM` },
  // The solvency pair. Read off the contract, not computed here: the pool has
  // to cover every claim still outstanding.
  {
    label: 'Rewards pool / owed',
    value: (s) => `${formatXlm(s.rewardsPool)} / ${formatXlm(s.rewardsOutstanding)} XLM`,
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
