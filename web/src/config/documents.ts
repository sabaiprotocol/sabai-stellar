/**
 * Demo document set for the asset page. These are NOT legal records: they
 * describe how this testnet proof of concept works and what a real offering
 * would need instead. On the production platform the same slots are filled
 * from the media service (`/api/property/:id/documents`), gated per user by
 * whitelist / holder status.
 *
 * Every figure is taken from the deployment file, never typed in here, so the
 * text cannot disagree with the contracts it describes. The ones a contract
 * fixes in its constructor are stated as facts; the price, which the admin
 * can change, is stated as what it was at deployment.
 */
import deployment from '../../../deployments/testnet.json';
import { formatAmount, formatBps, formatXlm } from '../lib/format';

export interface DocSection {
  heading?: string;
  paragraphs?: string[];
  list?: string[];
}

export interface DemoDocument {
  id: string;
  title: string;
  /** Short line under the title in the list and the modal header. */
  kind: string;
  sections: DocSection[];
}

const { asset, exchange, contracts } = deployment;
const symbol = asset.symbol;
const totalShares = formatAmount(asset.totalShares);
/** One share as a percentage of the asset, e.g. "0.1". */
const oneSharePct = String(Number((100 / Number(asset.totalShares)).toFixed(4)));
const xlm = (stroops: string) => `${formatXlm(BigInt(stroops))} XLM`;

export const DOCUMENTS: DemoDocument[] = [
  {
    id: 'asset-sheet',
    title: 'Asset information sheet',
    kind: 'Demo document · fictional asset',
    sections: [
      {
        paragraphs: [
          `${asset.name} (${symbol}) is a fictional property created for this proof of concept. It does not exist, is not for sale, and no rights of any kind attach to the tokens described here.`,
        ],
      },
      {
        heading: 'Property (illustrative)',
        list: [
          'Type: villa, 4 bedrooms, 3 bathrooms',
          'Built area: 420 m² on a 1,200 m² plot',
          'Location: Phuket, Thailand — used only to make the demo concrete',
          'Photographs: stock imagery, marked as illustrative throughout the app',
        ],
      },
      {
        heading: 'Share structure',
        list: [
          `Total supply: ${totalShares} indivisible shares (${symbol}), issued once at deployment. The token cannot issue a second time, and its supply cap has no setter.`,
          `Primary price at deployment: ${xlm(asset.priceStroops)} per share. The admin multisig can reprice the sale; the live price is the one on the asset card.`,
          'Minimum purchase: 1 share',
          `One share is ${oneSharePct}% of the demo asset`,
        ],
      },
      {
        heading: 'What a real offering would add',
        paragraphs: [
          'A production listing on the Sabai platform carries a title deed, the incorporation certificate of the company formed for this one asset, an independent valuation, rental projections and the subscription agreement — each issued by an identified party and delivered under the document permissions the platform enforces per investor.',
        ],
      },
    ],
  },
  {
    id: 'token-terms',
    title: 'Token terms',
    kind: 'Demo document · how the contracts behave',
    sections: [
      {
        paragraphs: [
          'Every rule below is enforced by the Soroban contracts listed in the On-chain tab — there is no backend that can override them.',
        ],
      },
      {
        heading: 'Eligibility',
        list: [
          'Only addresses the compliance registry has cleared can hold shares. The share token asks the registry on every movement — purchase, sale, listing, fill and plain wallet-to-wallet transfer alike — so there is no route around it.',
          'In this demo anyone can clear themselves with one free transaction ("Pass demo KYC"); in production only a licensed KYC provider writes the registry.',
          'The registry can suspend one holder, or halt every movement of shares at once. Income already earned stays claimable through a halt.',
        ],
      },
      {
        heading: 'Primary sale',
        list: [
          'The sale contract holds unsold inventory and sells at its current price; payment goes to the treasury account, less the platform commission, in the same transaction that delivers the shares.',
          `The sale commission is ${formatBps(asset.saleCommissionBps)}% of the price, fixed when the sale was deployed.`,
          'The operator can open or close the sale; only the admin multisig can change the price. Neither can take shares out of a holder’s wallet.',
          'A purchase names the most it will pay, so a price raised while you sign aborts the purchase instead of charging more.',
        ],
      },
      {
        heading: 'Instant buyback',
        list: [
          `Holders may sell shares back to the sale contract at ${formatBps(asset.buybackDiscountBps)}% below the current price, paid from an on-chain buyback pool. The discount is fixed when the sale is deployed and has no setter; without it, buying and selling back in a loop could drain the pool.`,
          'The pool is finite: when it cannot cover a sale the contract rejects the transaction, and the app says so before you sign.',
          'Selling back keeps working while the sale is closed: closing distribution must not trap a holder who wants out.',
        ],
      },
      {
        heading: 'Secondary market',
        list: [
          `Sellers list shares at their own price, inside the band fixed when the exchange was deployed: ${xlm(exchange.minRateStroops)} to ${xlm(exchange.maxRateStroops)} per share.`,
          'Listed shares move into contract escrow until the order is filled or cancelled; the seller can always cancel, even while trading is paused.',
          `Buyers may fill an order partially. The platform commission, ${formatBps(exchange.commissionBps)}% fixed at deployment, is deducted from the seller’s proceeds in the same atomic transaction.`,
          'The order book is bounded, in total and per seller, so no single address can make it expensive for everyone else to use.',
          'Both sides of every trade must be cleared by the registry.',
        ],
      },
      {
        heading: 'Income',
        list: [
          `The issuer deposits income in rounds. Each round is divided pro rata across all ${totalShares} shares and credited to whoever holds them at the moment it is deposited.`,
          'The share token reports every balance change to the distributor. Income you have earned therefore stays yours when you later sell, list or transfer the shares, and shares earn for their new holder from the moment they arrive — no extra transaction on either side.',
          'Holders claim their balance at any time. Rounds deposited before you held the shares are not yours.',
          'Shares in the sale’s inventory or escrowed in an open order are held by a contract, which cannot claim; their slice of a round stays in the pool. A seller earns on the shares again the moment the order is cancelled.',
          'Simplification of this PoC: a round is not weighted by how long the shares were held, so someone who bought a minute before a deposit is paid the same as someone who held all quarter.',
        ],
      },
    ],
  },
  {
    id: 'compliance',
    title: 'Compliance and risk disclaimer',
    kind: 'Required reading · testnet demo',
    sections: [
      {
        paragraphs: [
          'This application runs on the Stellar test network. Balances are test XLM obtained free from friendbot and have no monetary value. Nothing here is an offer, solicitation or recommendation to buy securities or any other financial instrument.',
        ],
      },
      {
        heading: 'What is deliberately simplified',
        list: [
          'KYC/AML: the whitelist is self-service so reviewers can walk the whole flow. A production deployment gates it behind an identity provider (SEP-12) and sanctions screening.',
          `Issuer: no legal entity stands behind ${symbol}. In the reference structure one company is formed per asset — a Wyoming DAO LLC — and the tokens are membership interests in it; the document set is drafted (docs/legal/ in the repository, hashed onto the share token) but nothing is incorporated and no title has been transferred.`,
          'Custody: keys stay in the user’s Freighter wallet; there is no recovery path if they are lost.',
          'Market data: prices are whatever participants set on testnet — they reflect nothing real.',
        ],
      },
      {
        heading: 'Technical risks that remain in production',
        list: [
          'Smart-contract risk: the contracts in this repository are unaudited.',
          'Liquidity risk: the secondary market only matches what other holders offer, and the buyback pool can run dry.',
          'Network risk: testnet is reset periodically by the Stellar Development Foundation; contract state does not survive a reset.',
        ],
      },
    ],
  },
  {
    id: 'verify',
    title: 'How to verify this yourself',
    kind: 'Reviewer guide · on-chain evidence',
    sections: [
      {
        paragraphs: [
          'Every number in this app is read from the contracts below through public RPC. Nothing is served from a database — there is no backend.',
        ],
      },
      {
        heading: 'Contract addresses (testnet)',
        list: [
          `Compliance registry — ${contracts.registry}`,
          `Share token — ${contracts.shareToken}`,
          `Asset sale — ${contracts.assetSale}`,
          `Asset exchange — ${contracts.exchange}`,
          `Rewards distributor — ${contracts.rewards}`,
        ],
      },
      {
        heading: 'Checks a reviewer can run',
        list: [
          'Open any address on stellar.expert and compare the contract state with what the app shows.',
          'Buy one share, then find the resulting "buy" event under the sale contract — the Transactions page reads exactly those events.',
          'Rebuild the contracts from source (`stellar contract build`) and compare each wasm hash with the one the network stores for the contract. This app does not make that comparison for you.',
          'Call any read method yourself: `stellar contract invoke --id <contract> -- price` returns the same value the card shows.',
        ],
      },
    ],
  },
];

/** Documents linked from the purchase / listing consent checkboxes. */
export const CONSENT_DOCUMENT_IDS = ['token-terms', 'compliance'];
