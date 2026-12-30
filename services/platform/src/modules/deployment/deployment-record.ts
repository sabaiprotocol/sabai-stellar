import { readFile } from 'node:fs/promises';
import { paymentAssetOf } from '@sabai/chain';
import { StrKey } from '@stellar/stellar-sdk';
import { z } from 'zod';

const contractId = z.string().refine((id) => StrKey.isValidContract(id), 'is not a contract id');

/** The five contracts that publish events. */
export const contractsSchema = z.object({
  registry: contractId,
  shareToken: contractId,
  assetSale: contractId,
  exchange: contractId,
  rewards: contractId,
});
export const paymentAssetSchema = z.object({
  code: z.string(),
  issuer: z.string().nullable(),
  contractId,
});
const recordSchema = z.object({
  contracts: z.object({ ...contractsSchema.shape, nativeSac: contractId }),
  paymentAsset: paymentAssetSchema.optional(),
  startLedger: z.number().int().positive().optional(),
});

export type Contracts = z.infer<typeof contractsSchema>;

/** What the service takes from `deployments/<network>.json`. */
export interface DeploymentRecord {
  contracts: Contracts;
  paymentAsset: z.infer<typeof paymentAssetSchema>;
  startLedger: number | null;
}

export function parseDeploymentRecord(text: string): DeploymentRecord {
  const record = recordSchema.parse(JSON.parse(text));
  return {
    contracts: contractsSchema.parse(record.contracts),
    paymentAsset: paymentAssetOf(record),
    startLedger: record.startLedger ?? null,
  };
}

export async function readDeploymentRecord(file: string): Promise<DeploymentRecord> {
  return parseDeploymentRecord(await readFile(file, 'utf8'));
}

/** True if the two sets have the same five addresses. */
export function sameContracts(a: Contracts, b: Contracts): boolean {
  return (Object.keys(contractsSchema.shape) as (keyof Contracts)[]).every((k) => a[k] === b[k]);
}
