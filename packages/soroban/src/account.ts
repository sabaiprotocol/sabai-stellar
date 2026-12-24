function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null && key in value
    ? (value as Record<string, unknown>)[key]
    : undefined;
}

/**
 * XLM balance via Horizon; null when the account is not funded yet.
 *
 * Only a 404 means that. Horizon answering 429 or 503 says nothing about the
 * account, and reading it as "unfunded" would offer friendbot to a wallet that
 * holds ten thousand XLM - so every other failure is thrown.
 */
export async function fetchXlmBalance(
  horizonUrl: string,
  address: string,
  fetcher: typeof fetch = fetch,
): Promise<string | null> {
  const res = await fetcher(`${horizonUrl}/accounts/${address}`, {
    headers: { Accept: 'application/json' },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Horizon answered ${res.status} for the account balance`);
  const balances = field(await res.json(), 'balances');
  if (!Array.isArray(balances)) throw new Error('Horizon returned an account without balances');
  const native = balances.find((b: unknown) => field(b, 'asset_type') === 'native');
  const balance = field(native, 'balance');
  if (typeof balance !== 'string') throw new Error('Horizon returned no native balance');
  return balance;
}
