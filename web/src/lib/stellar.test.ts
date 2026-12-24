import { describe, expect, it } from 'vitest';
import { DEPLOYMENT } from '@/config/deployment';
import { HORIZON_URL } from '@/config/network';
import { fetchXlmBalance, hasConsoleAccess } from './stellar';

const ADDRESS = 'GDGDXKNKTBLG7Q6AXIVPXY7VAUB4BQDLQS7CPBKDRPJPDWFMQPD43B4D';

function horizon(status: number, body: unknown = {}) {
  const urls: string[] = [];
  const fetcher: typeof fetch = async (input) => {
    urls.push(String(input));
    return new Response(JSON.stringify(body), { status });
  };
  return { fetcher, urls };
}

describe('fetchXlmBalance', () => {
  it('returns the native balance of a funded account', async () => {
    const { fetcher, urls } = horizon(200, {
      balances: [
        { asset_type: 'credit_alphanum4', balance: '5.0000000' },
        { asset_type: 'native', balance: '9999.9999900' },
      ],
    });
    await expect(fetchXlmBalance(ADDRESS, fetcher)).resolves.toBe('9999.9999900');
    expect(urls).toEqual([`${HORIZON_URL}/accounts/${ADDRESS}`]);
  });

  it('reads a 404 as an account that is not funded yet', async () => {
    await expect(fetchXlmBalance(ADDRESS, horizon(404).fetcher)).resolves.toBeNull();
  });

  it.each([400, 429, 500, 503])(
    'throws on HTTP %d instead of calling it unfunded',
    async (status) => {
      await expect(fetchXlmBalance(ADDRESS, horizon(status).fetcher)).rejects.toThrow(
        String(status),
      );
    },
  );

  it('throws on a body that is not an account', async () => {
    await expect(fetchXlmBalance(ADDRESS, horizon(200, { nope: true }).fetcher)).rejects.toThrow();
    await expect(
      fetchXlmBalance(ADDRESS, horizon(200, { balances: [] }).fetcher),
    ).rejects.toThrow();
  });

  it('lets a network failure through', async () => {
    const offline: typeof fetch = async () => {
      throw new TypeError('Failed to fetch');
    };
    await expect(fetchXlmBalance(ADDRESS, offline)).rejects.toThrow('Failed to fetch');
  });
});

describe('hasConsoleAccess', () => {
  it('opens for the operator and the admin account only', () => {
    expect(hasConsoleAccess(DEPLOYMENT.accounts.operator)).toBe(true);
    expect(hasConsoleAccess(DEPLOYMENT.accounts.admin)).toBe(true);
    expect(hasConsoleAccess(DEPLOYMENT.accounts.treasury)).toBe(false);
    expect(hasConsoleAccess(null)).toBe(false);
  });
});
