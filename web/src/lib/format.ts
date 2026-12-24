import { OutcomeUnknown, SigningError } from './txErrors';

const STROOPS_IN_XLM = 10_000_000n;
/**
 * The contracts take i128 amounts, but XLM moves through the native asset
 * contract, whose balances are i64: no account can pay more than this.
 */
const I64_MAX = 2n ** 63n - 1n;

/** 1000000000n -> "100" ; 1234567n -> "0.1234567" (trailing zeros trimmed). */
export function stroopsToXlm(stroops: bigint): string {
  // The sign is split off first: BigInt division truncates toward zero and the
  // remainder keeps the sign, so -1234567n would otherwise print "0.-1234567".
  const sign = stroops < 0n ? '-' : '';
  const abs = stroops < 0n ? -stroops : stroops;
  const whole = abs / STROOPS_IN_XLM;
  const frac = (abs % STROOPS_IN_XLM).toString().padStart(7, '0').replace(/0+$/, '');
  return `${sign}${whole}${frac ? `.${frac}` : ''}`;
}

/**
 * "120.5" -> 1205000000n ; null when the input is not a positive XLM amount.
 *
 * Strict on purpose, because the result is signed for. Zero is refused: every
 * contract entrypoint that takes an amount rejects it. More than seven decimals
 * are refused rather than rounded, and so is a comma - "1,000" is one XLM to
 * half the world and a thousand to the other half. So is anything past the
 * i64 range of an XLM balance, which no transaction could ever pay.
 */
export function xlmToStroops(input: string): bigint | null {
  const m = input.trim().match(/^(\d+)(?:\.(\d{1,7}))?$/);
  if (!m) return null;
  const [, whole = '', frac = ''] = m;
  const stroops = BigInt(whole) * STROOPS_IN_XLM + BigInt(frac.padEnd(7, '0'));
  return stroops > 0n && stroops <= I64_MAX ? stroops : null;
}

/**
 * A Horizon balance ("99.9960000") to two decimals, rounded DOWN: "99.99".
 *
 * Rounding to nearest shows "100.00" beside a 100 XLM price the wallet cannot
 * pay. Done on the string, so no float gets a say either.
 */
export function formatBalance(balance: string): string {
  const m = balance.trim().match(/^(\d+)(?:\.(\d*))?$/);
  if (!m) return balance;
  const [, whole = '', frac = ''] = m;
  return `${formatAmount(BigInt(whole))}.${frac.padEnd(2, '0').slice(0, 2)}`;
}

/** "100000" -> "100,000" ; "1234.5" -> "1,234.5". */
export function formatAmount(value: string | number | bigint): string {
  const [int = '', frac] = String(value).split('.');
  const formatted = int.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return frac ? `${formatted}.${frac}` : formatted;
}

export function formatXlm(stroops: bigint): string {
  return formatAmount(stroopsToXlm(stroops));
}

export function shortAddress(address: string): string {
  return `${address.slice(0, 4)}…${address.slice(-4)}`;
}

/** 200 -> "2" ; 250 -> "2.5" ; 125 -> "1.25". Basis points as a percentage. */
export function formatBps(bps: number): string {
  const frac = (bps % 100).toString().padStart(2, '0').replace(/0+$/, '');
  return frac ? `${Math.trunc(bps / 100)}.${frac}` : String(bps / 100);
}

/** "1 share" ; "3 shares". */
export function plural(count: number | bigint, noun: string): string {
  return `${count} ${noun}${count === 1 || count === 1n ? '' : 's'}`;
}

/**
 * The amount a stepper actually stands at: what the user dialled, held inside
 * 1..max, or 0 when there is nothing to choose from. Computed once and used
 * for the number on screen, the quote and the transaction alike - a clamp
 * applied only to the display lets a form sign for more than it shows.
 */
export function clampAmount(amount: number, max: number): number {
  if (max < 1) return 0;
  return Math.min(Math.max(amount, 1), max);
}

const DAY: Intl.DateTimeFormatOptions = { day: '2-digit', month: 'short', year: 'numeric' };
const MINUTE: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit' };

/* One locale for every date in the app, so a table never mixes two styles.
   The time zone is the reader's own. */

/** "04 Aug 2026" */
export function formatDate(date: Date | string): string {
  return new Date(date).toLocaleDateString('en-GB', DAY);
}

/** "04 Aug 2026, 13:59" */
export function formatDateTime(date: Date | string): string {
  return new Date(date).toLocaleString('en-GB', { ...DAY, ...MINUTE });
}

/** "13:59" */
export function formatTime(date: Date | string): string {
  return new Date(date).toLocaleTimeString('en-GB', MINUTE);
}

/** A ledger timestamp - seconds since the epoch, as the contracts store it. */
export function ledgerTime(seconds: bigint): Date {
  return new Date(Number(seconds) * 1000);
}

/** Schemes a document anchored on-chain can sensibly be linked under. */
const DOCUMENT_SCHEMES = new Set(['https:', 'ipfs:']);

/**
 * A URI read from the chain, as something safe to put in an `href` - or null.
 *
 * `terms.uri` is whatever the issuer stored, and an anchor will happily run
 * `javascript:` or open a `data:` page under this origin's name. Only the two
 * schemes a document can live under are let through; the rest is shown as
 * text, not linked.
 */
export function externalHref(uri: string): string | null {
  let url: URL;
  try {
    url = new URL(uri.trim());
  } catch {
    return null;
  }
  return DOCUMENT_SCHEMES.has(url.protocol) ? url.href : null;
}

export type ContractErrors = Record<number, string>;

/**
 * Every contract error in the deployment, in one table.
 *
 * The codes are globally unique by design (registry 1xx, share-token 2xx, sale
 * 3xx, exchange 4xx, rewards 5xx, governance 9xx) and that is what makes a
 * single table
 * correct. Every write in this app is a cross-contract call, and a failure
 * anywhere in the chain surfaces the INNER contract's code: buying goes
 * asset-sale -> share-token -> compliance-registry. With per-contract
 * numbering there is no way to tell whose #2 came back, so the UI would print
 * a confident, wrong sentence. Shared numbering removes the question.
 *
 * Keep this in step with each contract's `src/errors.rs`.
 */
export const CONTRACT_ERRORS: ContractErrors = {
  // compliance-registry
  101: 'Only the registered KYC provider can admit or revoke an investor.',
  102: 'This address is not cleared to hold shares.',
  103: 'A batch must hold between 1 and 100 addresses.',
  104: 'A protocol contract cannot be suspended. The freeze list is for investors; stopping the sale or the market is the halt.',
  // share-token
  201: 'Amounts must be positive whole numbers of shares.',
  202: 'Not enough shares on this address.',
  203: 'The approved allowance does not cover this amount.',
  204: 'The approval expiry is in the past.',
  205: 'This address cannot hold shares right now — it has not passed the demo KYC, or it is suspended, or the asset is halted.',
  206: 'Amount overflow.',
  207: 'That would issue more shares than this asset has.',
  208: 'Invalid share supply configuration.',
  209: 'This asset was already issued — the share count is fixed and cannot be added to.',
  210: 'The legal terms need an issuing entity, a jurisdiction and a document URI.',
  211: 'The rewards distributor is already connected to this token.',
  212: 'That address is not a rewards distributor built for this token.',
  213: 'The rewards distributor has to be connected before the shares are issued.',
  214: 'Shares cannot be returned to the treasury from the treasury itself or from a protocol contract.',
  // asset-sale
  301: 'The sale is currently disabled by the administrator.',
  302: 'Invalid amount — must be a positive whole number of shares.',
  303: 'Not enough shares left in the sale contract.',
  304: 'Invalid price configuration.',
  305: 'Amount overflow.',
  306: 'This address cannot buy right now — it has not passed the demo KYC, or it is suspended, or the asset is halted.',
  307: 'The buyback pool does not hold enough XLM for this sale right now.',
  308: 'Invalid buyback discount configuration.',
  309: 'The share price moved while you were signing — reopen the form for a fresh quote.',
  310: 'The accounts the sale pays out to cannot buy from it.',
  311: 'Invalid sale commission configuration.',
  // asset-exchange
  401: 'The secondary market is currently disabled by the administrator.',
  402: 'Invalid amount — must be a positive whole number of shares.',
  403: 'The price is outside the allowed band for this asset.',
  404: 'This order no longer exists — it was filled or cancelled.',
  405: 'You cannot buy from your own order.',
  406: 'The order holds fewer shares than requested.',
  407: 'Only the seller can cancel this order.',
  408: 'This address cannot trade right now — it has not passed the demo KYC, or it is suspended, or the asset is halted.',
  409: 'Amount overflow.',
  410: 'Invalid exchange configuration.',
  411: 'The seller of this order is no longer cleared to trade, so it cannot be filled.',
  412: 'The order book is full right now.',
  413: 'You already have the maximum number of open orders.',
  414: 'No shares are being held for this address.',
  // rewards-distributor
  501: 'There is nothing to claim on this address right now.',
  502: 'Invalid amount — must be a positive whole number.',
  503: 'Amount overflow.',
  504: 'This wallet is suspended by the compliance provider. Rent keeps accruing and can be claimed once the suspension is lifted.',
  505: 'Income cannot be distributed until the share token is connected to the distributor.',
  506: 'The distributor’s share count does not match the token’s supply cap.',
  // governance, shared by all five contracts
  901: 'This wallet does not hold the role this action needs. The operator can stop a market; opening one takes the admin multisig.',
  902: 'There is no admin handover waiting to be accepted.',
};

export const DECLINED_MESSAGE = 'Signature request was declined in Freighter.';
/* Narrow on purpose: "insufficient" alone also names an underpriced fee and a
   resource shortfall, neither of which a top-up fixes. */
const NO_FUNDS = /not sufficient|insufficient balance|underfunded|enough XLM/i;
const CONTRACT_CODE = /Error\(Contract, #(\d+)\)/;

const truncated = (text: string) => (text.length > 220 ? `${text.slice(0, 220)}…` : text);

/**
 * Anything thrown on the write path -> one sentence a user can act on.
 * Simulation failures carry the contract error as `Error(Contract, #306)`;
 * everything unrecognised falls through truncated rather than hidden.
 *
 * A declined signature is recognised by its type alone: only the signing step
 * raises a `SigningError`, while a sentence about an on-chain failure can say
 * "rejected" as easily as a wallet can. A contract code is looked for before
 * the loose balance pattern, because a failed simulation drags the host's
 * diagnostic events along, and those routinely contain "balance".
 */
export function txErrorMessage(error: unknown): string {
  if (error instanceof SigningError) {
    return error.declined
      ? DECLINED_MESSAGE
      : truncated(`Freighter did not sign this transaction: ${error.message}`);
  }
  if (error instanceof OutcomeUnknown) return error.message;

  const raw = error instanceof Error ? error.message : String(error);

  const code = raw.match(CONTRACT_CODE);
  const known = code ? CONTRACT_ERRORS[Number(code[1])] : undefined;
  if (known) return known;

  if (NO_FUNDS.test(raw)) {
    return 'Not enough testnet XLM to complete this transaction.';
  }
  return truncated(raw);
}

/**
 * How a call that did not confirm ended, as the form that started it shows it.
 * An unknown outcome keeps its hash: it is the one thing the user can check.
 */
export type TxFailure =
  | { step: 'error'; message: string }
  | { step: 'unknown'; message: string; hash: string; validUntil: number };

export function txFailure(error: unknown): TxFailure {
  const message = txErrorMessage(error);
  return error instanceof OutcomeUnknown
    ? { step: 'unknown', message, hash: error.hash, validUntil: error.validUntil }
    : { step: 'error', message };
}

/**
 * Bytes as lower-case hex - a document or wasm hash.
 *
 * Not `toString('hex')`: contract reads return a plain `Uint8Array`, whose
 * `toString` ignores the argument and answers "171,171,...". The generated
 * bindings type such a field as `Buffer`, so the compiler does not object.
 */
export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}
