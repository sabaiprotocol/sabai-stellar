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

  it('say who can move shares without the holder, and where to', () => {
    const terms = text('token-terms');
    // share-token `revoke_shares`: admin only, no holder signature, treasury only.
    expect(terms).toContain('The operator cannot take shares out of a holder’s wallet.');
    expect(terms).toContain(
      `The admin multisig can, with ${deployment.governance.quorum} of its ${deployment.governance.signers} signatures and without the holder’s: \`revoke_shares\``,
    );
    expect(terms).toContain(
      `the treasury address fixed when the token was deployed (${deployment.accounts.treasury}) and can go nowhere else`,
    );
    // It skips the registry and the halt on purpose, so neither may be promised.
    expect(terms).toContain('the one movement of shares the registry is not asked about');
    expect(terms).toContain('A halt does not stop it either.');
    expect(terms).not.toContain('Neither can take shares');
    expect(terms).not.toContain('no route around it');
  });

  it('do not promise a cancellation the registry can refuse', () => {
    const terms = text('token-terms');
    // asset-exchange refunds escrow with a share transfer, which asks the registry.
    expect(terms).not.toMatch(/can always cancel/);
    expect(terms).toContain('Pausing the market does not stop the seller cancelling.');
    expect(terms).toContain(
      'does not go through while the deployment is halted or while the seller is suspended or no longer cleared',
    );
  });

  it('do not promise claims to a suspended holder', () => {
    // rewards-distributor `claim` refuses a frozen holder (#504), not a halt.
    const terms = text('token-terms');
    expect(terms).not.toContain('claim their balance at any time');
    expect(terms).toContain('only a holder the KYC provider has suspended cannot');
  });

  it('rebuild the registry testnet runs, and name the command that compares', () => {
    const verify = text('verify');
    expect(verify).toContain('`npm run build:contracts`');
    expect(verify).toContain('`npm run verify-wasm --workspace scripts`');
    // A plain build leaves out the registry's `demo` feature, so its hash cannot match.
    expect(verify).not.toContain('(`stellar contract build`)');
  });

  it('describe income as credited at deposit and kept through a sale', () => {
    const terms = text('token-terms');
    expect(terms).toContain('whoever holds them at the moment it is deposited');
    expect(terms).toContain('stays yours when you later sell, list or transfer');
    // The 0.1 wording, which the distributor no longer matches.
    expect(terms).not.toContain('balance held at claim time');
  });
});
