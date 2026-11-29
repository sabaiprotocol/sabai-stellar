import { describe, expect, it } from 'vitest';
import deployment from '../../../deployments/testnet.json';
import { formatBps, formatXlm } from '../lib/format';
import { DOCUMENTS } from './documents';

const text = (id: string) => {
  const doc = DOCUMENTS.find((d) => d.id === id);
  if (!doc) throw new Error(`no document ${id}`);
  return doc.sections
    .flatMap((s) => [s.heading ?? '', ...(s.paragraphs ?? []), ...(s.list ?? [])])
    .join('\n');
};

describe('the demo documents', () => {
  it('quote the deployment, not figures typed into the copy', () => {
    const terms = text('token-terms');
    expect(terms).toContain(`${formatBps(deployment.exchange.commissionBps)}%`);
    expect(terms).toContain(`${formatBps(deployment.asset.saleCommissionBps)}%`);
    expect(terms).toContain(`${formatBps(deployment.asset.buybackDiscountBps)}% below`);
    expect(terms).toContain(`${formatXlm(BigInt(deployment.exchange.minRateStroops))} XLM`);
    expect(terms).toContain(`${formatXlm(BigInt(deployment.exchange.maxRateStroops))} XLM`);
    expect(text('asset-sheet')).toContain(
      `${formatXlm(BigInt(deployment.asset.priceStroops))} XLM per share`,
    );
  });

  it('list every contract of the deployment, the registry included', () => {
    const verify = text('verify');
    for (const id of Object.values(deployment.contracts)) {
      if (id === deployment.contracts.nativeSac) continue;
      expect(verify).toContain(id);
    }
  });

  it('describe income as credited at deposit and kept through a sale', () => {
    const terms = text('token-terms');
    expect(terms).toContain('whoever holds them at the moment it is deposited');
    expect(terms).toContain('stays yours when you later sell, list or transfer');
    // The 0.1 wording, which the distributor no longer matches.
    expect(terms).not.toContain('balance held at claim time');
  });
});
