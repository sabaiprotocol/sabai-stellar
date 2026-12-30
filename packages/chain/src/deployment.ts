/** The keys a contract goes by in a deployment record. */
export type ContractKey = 'registry' | 'shareToken' | 'assetSale' | 'exchange' | 'rewards';

/** The asset a deployment is paid in: its sale, market, buyback and income. */
export interface PaymentAsset {
  /** What an amount is labelled with. */
  code: string;
  /** The issuing account, or null for native XLM. */
  issuer: string | null;
  /** The Stellar Asset Contract the payments go through. */
  contractId: string;
}

/** `deployments/<network>.json`, as `deploy` writes it. */
export interface Deployment {
  network: string;
  protocolVersion: number;
  updatedAt: string;
  /**
   * A ledger at or before the creation of the first contract. A reader of the
   * events starts here. Absent from records written before this field existed.
   */
  startLedger?: number;
  asset: {
    name: string;
    symbol: string;
    priceStroops: string;
    totalShares: string;
    buybackDiscountBps: number;
    saleCommissionBps: number;
  };
  accounts: {
    /** The 2-of-3 multisig. `governance.quorum` says what that means. */
    admin: string;
    operator: string;
    treasury: string;
    feeTo: string;
    kycProvider: string;
  };
  governance: { quorum: number; signers: number; adminAccountLink: string };
  contracts: Record<ContractKey, string> & { nativeSac: string };
  /** Absent when the deployment is paid in native XLM - see `paymentAssetOf`. */
  paymentAsset?: PaymentAsset;
  links: Record<ContractKey, string>;
  /** sha256 of the wasm deployed for each contract - see `npm run verify-wasm`. */
  wasmHashes: Record<ContractKey, string>;
  /**
   * The git commit each contract's wasm was built from, so "which source is
   * this?" has an answer that does not depend on anyone's memory. Ends in
   * `-dirty` when `contracts/` had uncommitted changes at build time, which
   * means the commit alone will NOT reproduce the hash above.
   *
   * Per contract because `upgrade` replaces them one at a time. Absent from
   * records written before this field existed.
   */
  wasmCommits?: Partial<Record<ContractKey, string>>;
  exchange: { commissionBps: number; minRateStroops: string; maxRateStroops: string };
}

/** What a deployment is paid in. A record that does not say is paid in XLM. */
export function paymentAssetOf(
  deployment: Pick<Deployment, 'paymentAsset'> & { contracts: { nativeSac: string } },
): PaymentAsset {
  return (
    deployment.paymentAsset ?? {
      code: 'XLM',
      issuer: null,
      contractId: deployment.contracts.nativeSac,
    }
  );
}
