import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseDeploymentRecord, sameContracts } from './deployment-record.ts';

const TEXT = readFileSync(
  path.resolve(import.meta.dirname, '../../../../../deployments/testnet.json'),
  'utf8',
);
const change = (edit: (record: { contracts: Record<string, string> }) => void) => {
  const record = JSON.parse(TEXT);
  edit(record);
  return JSON.stringify(record);
};

describe('parseDeploymentRecord', () => {
  it('reads the committed testnet record', () => {
    const { contracts, paymentAsset, startLedger } = parseDeploymentRecord(TEXT);
    expect(Object.keys(contracts)).toEqual([
      'registry',
      'shareToken',
      'assetSale',
      'exchange',
      'rewards',
    ]);
    expect(paymentAsset.contractId).toMatch(/^C/);
    expect(startLedger === null || startLedger > 0).toBe(true);
  });

  it('refuses an address with a wrong checksum', () => {
    const wrong = change((r) => {
      r.contracts.rewards = `${r.contracts.rewards?.slice(0, -1)}A`;
    });
    expect(() => parseDeploymentRecord(wrong)).toThrow(/rewards/);
  });

  it('refuses a record without one of the contracts', () => {
    const wrong = change((r) => {
      delete r.contracts.exchange;
    });
    expect(() => parseDeploymentRecord(wrong)).toThrow(/exchange/);
  });
});

it('sameContracts sees one other address', () => {
  const { contracts } = parseDeploymentRecord(TEXT);
  expect(sameContracts(contracts, { ...contracts })).toBe(true);
  expect(sameContracts(contracts, { ...contracts, rewards: contracts.registry })).toBe(false);
});
