/**
 * The contract error codes the drills assert on, by name.
 *
 * The numbers are not written here. They are looked up in the generated
 * bindings, which are generated from the contracts' own spec, so a drill says
 * "the sale must answer NotWhitelisted" and the code it checks for is whatever
 * the contract currently means by that. If a contract renames or drops one of
 * these, the lookup fails when this module is loaded - before any transaction
 * is sent - and `npm test` fails with it.
 */
import { AccessError, Errors as SaleErrors } from '@sabai/bindings-asset-sale';
import { Errors as ExchangeErrors } from '@sabai/bindings-exchange';
import { Errors as RegistryErrors } from '@sabai/bindings-registry';
import { Errors as RewardsErrors } from '@sabai/bindings-rewards';
import { Errors as TokenErrors } from '@sabai/bindings-share-token';

/** The shape `stellar contract bindings typescript` gives an error enum. */
export type ErrorTable = Readonly<Record<number, { message: string }>>;

/** The numeric code of a contract error, from its name in the Rust enum. */
export function errorCode(table: ErrorTable, name: string): number {
  const found = Object.entries(table).find(([, entry]) => entry.message === name);
  if (!found) {
    throw new Error(
      `the contract bindings have no error named ${name}. If the contracts changed, run ` +
        '`npm run bindings` and update the drills to the new name',
    );
  }
  return Number(found[0]);
}

export const ERR = {
  /** Governance, shared by all five contracts. */
  access: {
    /** The caller holds neither the admin nor the operator role. */
    NotAuthorized: errorCode(AccessError, 'NotAuthorized'),
  },
  registry: {
    /** The freeze list is for investors: a protocol contract cannot be put on it. */
    ProtocolContract: errorCode(RegistryErrors, 'ProtocolContract'),
  },
  sale: {
    /** The registry does not clear the buyer - which is also what a halt looks like. */
    NotWhitelisted: errorCode(SaleErrors, 'NotWhitelisted'),
  },
  exchange: {
    /** The registry does not clear the seller: halted, suspended or never admitted. */
    NotWhitelisted: errorCode(ExchangeErrors, 'NotWhitelisted'),
  },
  rewards: {
    /** The holder is suspended; their rent keeps accruing and cannot be claimed. */
    HolderFrozen: errorCode(RewardsErrors, 'HolderFrozen'),
  },
  token: {
    /** The issuance already happened. There is no second one. */
    AlreadyIssued: errorCode(TokenErrors, 'AlreadyIssued'),
    /** One side of a transfer is not cleared to hold shares. */
    NotAllowed: errorCode(TokenErrors, 'NotAllowed'),
  },
} as const;
