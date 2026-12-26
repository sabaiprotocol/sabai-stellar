/**
 * Stroops in one whole unit. Every classic Stellar asset - XLM and an issued
 * one such as USDC alike - has seven decimal places, so this is not about XLM.
 */
export const STROOPS_PER_UNIT = 10_000_000n;

/**
 * The most stroops any balance can be. The contracts take i128 amounts, but
 * payments move through an asset contract whose balances are i64.
 */
export const MAX_STROOPS = 2n ** 63n - 1n;

/** Exactly, with all seven decimals: `1234500000n` -> `123.4500000`. */
export function stroopsToDecimal(stroops: bigint): string {
  // The sign is split off first: BigInt division truncates toward zero and the
  // remainder keeps the sign, so -1234567n would otherwise print "0.-1234567".
  const sign = stroops < 0n ? '-' : '';
  const magnitude = stroops < 0n ? -stroops : stroops;
  const fraction = (magnitude % STROOPS_PER_UNIT).toString().padStart(7, '0');
  return `${sign}${magnitude / STROOPS_PER_UNIT}.${fraction}`;
}

/**
 * "120.5" -> `1205000000n`; null when the text is not a plain decimal.
 *
 * More than seven decimals are refused rather than rounded, and so is a comma:
 * "1,000" is one to half the world and a thousand to the other half. The range
 * is left to the caller, which knows what to say about it.
 */
export function decimalToStroops(text: string): bigint | null {
  const match = /^(\d+)(?:\.(\d{1,7}))?$/.exec(text.trim());
  if (!match) return null;
  const [, whole = '0', fraction = ''] = match;
  return BigInt(whole) * STROOPS_PER_UNIT + BigInt(fraction.padEnd(7, '0'));
}
