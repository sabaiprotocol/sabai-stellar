/**
 * The admin calls, signed by a quorum of the multisig.
 *
 *   npm run admin -- resume
 *   npm run admin -- pause
 *   npm run admin -- set-price 120
 *   npm run admin -- withdraw-buyback 100
 *   npm run admin -- set-operator G...
 *   npm run admin -- transfer-admin G...
 *   npm run admin -- cancel-transfer
 *   npm run admin -- set-rewards-hook    # share token -> the deployed distributor
 *   npm run admin -- set-terms           # re-anchor the legal bundle
 *
 * This exists because /admin in the dApp deliberately cannot do any of it. A
 * browser wallet holds one key and every call here needs two of three, so the
 * page shows the boundary and this is what stands on the other side of it.
 *
 * In production the two signatures would come from different people on
 * different machines, and the transaction XDR would travel between them. Here
 * all three keys are in one `.env`, which is the one thing about this setup
 * that is a demo rather than a design. The script reads only what the admin
 * needs - ADMIN_PUBLIC and a quorum of signer secrets - and no other key.
 */
import { Address, nativeToScVal, StrKey, type xdr } from '@stellar/stellar-sdk';
import {
  ADMIN_QUORUM,
  ADMIN_SIGNER_COUNT,
  ASSET_TERMS,
  CONTRACTS,
  type ContractKey,
  contractFor,
  formatXlm,
  loadAdmin,
  parseXlm,
  readDeployment,
  runScript,
  sha256Bundle,
  termsScVal,
  txLink,
} from './lib.ts';
import { adminInvoker, server, view } from './tx.ts';

/** An account address from the command line, checksum included. */
function addressArg(name: string, raw: string | undefined): string {
  if (!raw || !StrKey.isValidEd25519PublicKey(raw)) {
    throw new Error(`${name} needs a G… address, got "${raw ?? ''}"`);
  }
  return raw;
}

/** A contract address from the command line, or the one the deployment records. */
function contractArg(name: string, raw: string | undefined, deployed: string): string {
  const target = raw ?? deployed;
  if (!StrKey.isValidContract(target)) {
    throw new Error(`${name} needs a C… contract address, got "${target}"`);
  }
  return target;
}

/** share-token `RewardsHookAlreadySet`: the hook is written once and never moved. */
const REWARDS_HOOK_ALREADY_SET = 211;

/** One contract a command is sent to. */
interface Target {
  name: string;
  contractId: string;
}

/** The roles one contract stores, as its views report them. */
export interface Roles {
  admin: string;
  operator: string;
  pendingAdmin: string | null;
}

/** The commands that change a role, and so are sent to all five contracts. */
const ROLE_METHODS = ['set_operator', 'transfer_admin', 'cancel_transfer_admin'];

/**
 * Whether a contract already stands where a role command would put it, so a
 * rerun after a partial fan-out skips it instead of signing the same change
 * again. A handover counts as done once the successor is named or has already
 * accepted.
 */
export function alreadyInPlace(
  method: string,
  argument: string | undefined,
  roles: Roles,
): boolean {
  switch (method) {
    case 'set_operator':
      return roles.operator === argument;
    case 'transfer_admin':
      return roles.pendingAdmin === argument || roles.admin === argument;
    case 'cancel_transfer_admin':
      return roles.pendingAdmin === null;
    default:
      return false;
  }
}

/** Where one contract of a fan-out ended up. */
export type Outcome = 'sent' | 'already in place' | 'failed' | 'not attempted';

/**
 * Send a command to each contract in turn, skipping the ones already in
 * place, and stop at the first failure. Every contract gets an outcome, the
 * ones never reached included, so a failure can say exactly what is left.
 */
export async function fanOut<T extends { name: string }>(
  targets: readonly T[],
  inPlace: (target: T) => Promise<boolean>,
  send: (target: T) => Promise<void>,
): Promise<{ outcomes: [name: string, outcome: Outcome][]; error?: unknown }> {
  const outcomes: [string, Outcome][] = targets.map(({ name }) => [name, 'not attempted']);
  for (const [i, target] of targets.entries()) {
    try {
      if (await inPlace(target)) {
        outcomes[i] = [target.name, 'already in place'];
        continue;
      }
      await send(target);
      outcomes[i] = [target.name, 'sent'];
    } catch (error) {
      outcomes[i] = [target.name, 'failed'];
      return { outcomes, error };
    }
  }
  return { outcomes };
}

/** After a failed fan-out: which contracts have the change, which do not, and what to run. */
export function fanOutSummary(
  outcomes: readonly [name: string, outcome: Outcome][],
  rerun: string,
): string[] {
  const done = outcomes.filter(([, o]) => o === 'sent' || o === 'already in place');
  const left = outcomes.filter(([, o]) => o === 'failed' || o === 'not attempted');
  const list = (rows: typeof outcomes) =>
    rows.length === 0 ? 'none' : rows.map(([name, o]) => `${name} (${o})`).join(', ');
  return [
    `Done on ${done.length} of ${outcomes.length}: ${list(done)}`,
    `NOT done on ${left.length}: ${list(left)}`,
    `Fix the cause and run \`${rerun}\` again: it skips the contracts already in place.`,
  ];
}

/** What `runScript` prints after a fan-out over several contracts has failed part-way. */
let afterFailure: string[] = [];

async function main(): Promise<void> {
  const admin = loadAdmin();
  const d = readDeployment();
  const [command, argument] = process.argv.slice(2);

  const target = (key: ContractKey): Target => ({
    name: contractFor(key).name,
    contractId: d.contracts[key],
  });
  // Each contract stores its own roles, so a role change is five transactions
  // and not one. Doing four of them and stopping would leave the deployment
  // with two different admins, which is why these commands fan out here rather
  // than leaving it to whoever remembers - and why a failure part-way says
  // which contracts have the change, and a rerun skips those.
  const everywhere = CONTRACTS.map(({ key }) => target(key));

  // `args` is a function, not a value. As a plain object literal every entry's
  // arguments would be evaluated when the table is built, so `resume` - which
  // takes none - would still fail on `set-price`'s missing amount.
  const plan: Record<string, { on: Target[]; method: string; args: () => xdr.ScVal[] }> = {
    resume: { on: [target('registry')], method: 'resume', args: () => [] },
    pause: {
      on: [target('registry')],
      method: 'pause',
      args: () => [Address.fromString(admin.adminPublic).toScVal()],
    },
    // Closing a market is the operator's, from /admin. Opening one is not: it
    // costs a quorum, so a stolen hot key cannot restart what the admin
    // stopped. These two are the only way to open.
    'open-sale': {
      on: [target('assetSale')],
      method: 'set_available',
      args: () => [Address.fromString(admin.adminPublic).toScVal(), nativeToScVal(true)],
    },
    'open-exchange': {
      on: [target('exchange')],
      method: 'set_available',
      args: () => [Address.fromString(admin.adminPublic).toScVal(), nativeToScVal(true)],
    },
    'set-price': {
      on: [target('assetSale')],
      method: 'set_price',
      args: () => [nativeToScVal(parseXlm('set-price', argument), { type: 'i128' })],
    },
    'withdraw-buyback': {
      on: [target('assetSale')],
      method: 'withdraw_buyback',
      args: () => [
        Address.fromString(admin.adminPublic).toScVal(),
        nativeToScVal(parseXlm('withdraw-buyback', argument), { type: 'i128' }),
      ],
    },
    'set-operator': {
      on: everywhere,
      method: 'set_operator',
      args: () => [Address.fromString(addressArg('set-operator', argument)).toScVal()],
    },
    'transfer-admin': {
      on: everywhere,
      method: 'transfer_admin',
      args: () => [Address.fromString(addressArg('transfer-admin', argument)).toScVal()],
    },
    'cancel-transfer': { on: everywhere, method: 'cancel_transfer_admin', args: () => [] },
    // The share token tells the distributor about every balance change, which
    // is what keeps a holder earning from the ledger they bought on without
    // anybody calling `settle`, and the distributor refuses a rent round
    // (#505) until it is wired. `deploy` does this itself; the command exists
    // for a token deployed without one and not yet issued: the token refuses
    // a hook once shares exist (#213), and refuses an address that is not a
    // distributor built for it (#212). It is set ONCE - see the check before
    // sending, below. One contract, not two: the markets no
    // longer know the distributor exists.
    'set-rewards-hook': {
      on: [target('shareToken')],
      method: 'set_rewards_hook',
      args: () => [
        Address.fromString(
          contractArg('set-rewards-hook', argument, d.contracts.rewards),
        ).toScVal(),
      ],
    },
    // Re-anchor after the constitutional bundle is amended. Deliberately takes
    // no arguments: the hash is computed from the files in this working tree,
    // so what lands on the ledger is what a reader can check out and hash - not
    // a value somebody typed. Every version stays visible in `terms_set`.
    'set-terms': {
      on: [target('shareToken')],
      method: 'set_terms',
      args: () => [termsScVal()],
    },
  };

  const call = command ? plan[command] : undefined;
  if (!call) {
    throw new Error(`Usage: npm run admin -- <${Object.keys(plan).join('|')}> [argument]`);
  }
  const args = call.args();

  console.log(`${call.method} on ${call.on.length} contract(s)`);
  console.log(`  signed ${ADMIN_QUORUM}-of-${ADMIN_SIGNER_COUNT} by the admin account`);
  if (call.method === 'set_terms') {
    console.log(`  issuer: ${ASSET_TERMS.issuer}`);
    console.log(`  bundle: ${ASSET_TERMS.uri}`);
    console.log(`  sha256: ${sha256Bundle(ASSET_TERMS.docPaths)}`);
  }
  const rpcServer = server();

  // The hook is set once: a second `set_rewards_hook` is rejected by the token
  // with #211 whatever address it carries. So the ledger is asked first, and a
  // transaction that can only fail is not signed by two cold keys and sent.
  if (call.method === 'set_rewards_hook') {
    const wanted = contractArg('set-rewards-hook', argument, d.contracts.rewards);
    const wired = await view(rpcServer, admin.adminPublic, d.contracts.shareToken, 'rewards_hook');
    if (wired === wanted) {
      console.log(`  already wired to ${wanted}, nothing to send`);
      return;
    }
    if (wired !== null) {
      throw new Error(
        `the rewards hook is already wired to ${String(wired)} and is set once ` +
          `(share-token #${REWARDS_HOOK_ALREADY_SET}): it cannot be re-pointed at ${wanted}`,
      );
    }
  }

  const asAdmin = adminInvoker(rpcServer, admin);
  const read = (contractId: string, method: string): Promise<unknown> =>
    view(rpcServer, admin.adminPublic, contractId, method);
  const result = await fanOut(
    call.on,
    async ({ name, contractId }) => {
      if (!ROLE_METHODS.includes(call.method)) return false;
      const inPlace = alreadyInPlace(call.method, argument, {
        admin: String(await read(contractId, 'admin')),
        operator: String(await read(contractId, 'operator')),
        pendingAdmin: ((await read(contractId, 'pending_admin')) ?? null) as string | null,
      });
      if (inPlace) console.log(`  ${name.padEnd(20)}already in place, skipped`);
      return inPlace;
    },
    async ({ name, contractId }) => {
      const sent = await asAdmin(contractId, call.method, args);
      console.log(`  ${name.padEnd(20)}${txLink(sent.hash)} (${formatXlm(sent.feeCharged)} XLM)`);
    },
  );
  if ('error' in result) {
    if (call.on.length > 1) {
      afterFailure = fanOutSummary(
        result.outcomes,
        `npm run admin -- ${command}${argument === undefined ? '' : ` ${argument}`}`,
      );
    }
    throw result.error;
  }
  if (call.method === 'transfer_admin') {
    console.log('\nNamed, not in force. The successor has to call accept_admin itself.');
  }
  if (call.method === 'set_rewards_hook') {
    // Read back rather than reported from the argument: what matters is what
    // the token will call on the next transfer, not what was asked for.
    const hook = await view(rpcServer, admin.adminPublic, d.contracts.shareToken, 'rewards_hook');
    console.log(`\nshare-token.rewards_hook() now reads ${String(hook)}`);
  }
}

// Run only as a script: the tests import the fan-out from here.
if (process.argv[1]?.endsWith('admin.ts')) {
  runScript(main, () => {
    if (afterFailure.length > 0) console.error(`\n${afterFailure.join('\n')}`);
  });
}
