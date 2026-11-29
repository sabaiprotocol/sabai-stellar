/**
 * One-command testnet deploy for the Sabai Stellar PoC.
 *
 *   npm run deploy               # deploy, or continue an unfinished deployment
 *   npm run deploy -- --fresh    # abandon an unfinished one and start again
 *
 * Steps: build wasm -> deploy the compliance registry -> deploy share-token,
 * asset-sale, rewards-distributor and asset-exchange against it -> point every
 * contract's operator role at the hot key -> wire the share token's rewards
 * hook to the distributor -> record the legal terms -> admit the addresses that
 * hold shares as participants -> issue the shares into the treasury -> move a
 * tranche from there into the sale contract -> enable the sale -> seed the
 * buyback pool -> write deployments/testnet.json.
 *
 * Order matters twice. Nothing can hold shares before the registry admits it,
 * so the registry goes up first and the participants are set before the
 * issuance. And the rewards hook is wired before the issuance too: the token
 * tells the distributor about every balance change from that call onwards, so
 * a hook set after the mint would leave the distributor's books short of
 * whatever had already moved - and the distributor refuses a rent round until
 * the hook points at it, so every deposit and seeding step depends on this one.
 *
 * Three different keys sign here, and the split is the point:
 *
 *   deployer  uploads the wasm and pays the deploy fees. Holds no role
 *             afterwards except `fee_to`.
 *   admin     a 2-of-3 multisig ACCOUNT. Every call below marked "admin"
 *             carries two signatures; `npm run setup-multisig` builds it and
 *             `npm run governance-drill` proves one signature is refused.
 *   treasury  custody. Issuance is minted here, and funding the sale is its
 *             own transaction that the deployer cannot make on its own.
 *
 * The registry is per-PLATFORM, not per-asset. Issuing a second asset means
 * deploying share-token / asset-sale / rewards / exchange again and pointing
 * them at this same registry - every investor already verified stays verified.
 *
 * Nothing is lost if it stops half-way. Every contract id and every completed
 * step is written to the deployment file as it happens (under `pending`, next
 * to the last finished deployment, which stays in force until this one is
 * complete), and the next run continues from there. The steps that must not
 * happen twice - the issuance, the tranche, the buyback seed, the set-once
 * rewards hook - also ask the ledger whether they already happened, so a
 * transaction that landed just before a crash is not sent again.
 *
 * Re-runnable: once a deployment is complete, the next run deploys a fresh set
 * of contracts and replaces the record (old contracts simply stop being
 * referenced).
 */
import { join } from 'node:path';
import { Address, Asset, Keypair, nativeToScVal, type rpc, type xdr } from '@stellar/stellar-sdk';
import {
  ADMIN_QUORUM,
  ADMIN_SIGNER_COUNT,
  ASSET_NAME,
  ASSET_SYMBOL,
  ASSET_TERMS,
  accountLink,
  adminQuorum,
  BUYBACK_DISCOUNT_BPS,
  buildContracts,
  CONTRACTS,
  type ContractKey,
  completeDeployment,
  contractLink,
  type Deployment,
  type Env,
  EXCHANGE_COMMISSION_BPS,
  EXCHANGE_MAX_RATE_STROOPS,
  EXCHANGE_MIN_RATE_STROOPS,
  errorMessage,
  loadEnv,
  network,
  type PendingDeployment,
  readPendingDeployment,
  SALE_COMMISSION_BPS,
  SALE_TRANCHE,
  SHARE_PRICE_STROOPS,
  sha256Bundle,
  sourceCommit,
  stellar,
  TOTAL_SHARES,
  termsScVal,
  WASM_DIR,
  wasmHash,
  withRetry,
  writePendingDeployment,
} from './lib.ts';
import { adminInvoker, invoke, onChainWasmHash, server, view, xlm } from './tx.ts';

/**
 * 500 XLM in the buyback pool, from the deployer's friendbot-funded balance:
 * enough for several reviewers to walk the full cycle (each share sold back
 * takes 95 XLM out of the pool).
 */
const BUYBACK_SEED_STROOPS = 5_000_000_000n;

export interface DeployOptions {
  /** Ignore an unfinished deployment and deploy a new set of contracts. */
  fresh?: boolean;
}

/**
 * The protocol the network is on, for the record file. Deliberately tolerant:
 * every contract is already deployed by the time this runs, and letting an RPC
 * hiccup throw here would hold up the record of what was just created.
 */
async function protocolVersion(rpcServer: rpc.Server): Promise<number> {
  try {
    const info = await withRetry('getVersionInfo', () => rpcServer.getVersionInfo());
    return info.protocolVersion;
  } catch (e) {
    console.warn(`  could not read the protocol version from RPC, recording 0: ${errorMessage(e)}`);
    return 0;
  }
}

/**
 * The checkpoint to work from: an unfinished deployment if there is one worth
 * continuing, otherwise an empty one.
 *
 * "Worth continuing" is checked against the ledger. A testnet reset removes
 * every contract, and a checkpoint that survived one names addresses that no
 * longer exist - resuming it would fail on the first call with an error about
 * a missing contract, which says nothing about the cause.
 */
async function startOrResume(rpcServer: rpc.Server, fresh: boolean): Promise<PendingDeployment> {
  const blank = (): PendingDeployment => ({
    startedAt: new Date().toISOString(),
    contracts: {},
    wasmHashes: {},
    wasmCommits: {},
    done: [],
  });
  const pending = readPendingDeployment();
  if (!pending) return blank();

  const created = Object.entries(pending.contracts)
    .map(([key, id]) => `${key} ${id}`)
    .join(', ');
  if (fresh) {
    console.log(`--fresh: abandoning the deployment started ${pending.startedAt}`);
    if (created) console.log(`  its contracts stay on the network, unreferenced: ${created}`);
    return blank();
  }
  const probe = pending.contracts.registry;
  if (probe && (await onChainWasmHash(rpcServer, probe)) === null) {
    console.log(
      `The unfinished deployment started ${pending.startedAt} is no longer on the network ` +
        '(a testnet reset removes every contract). Starting a new one.',
    );
    return blank();
  }
  console.log(
    `Continuing the deployment started ${pending.startedAt}: ${pending.done.length} step(s) ` +
      'already recorded. `npm run deploy -- --fresh` abandons it and deploys a new set.',
  );
  return pending;
}

export async function runDeploy(options: DeployOptions = {}): Promise<void> {
  const env = loadEnv();
  const rpcServer = server();
  const net = network();
  console.log(`Network: ${net.name} (${net.rpcUrl})`);

  const progress = await startOrResume(rpcServer, options.fresh ?? false);
  const save = (): void => writePendingDeployment(progress);

  const commit = sourceCommit();
  if (commit.endsWith('-dirty')) {
    console.warn(
      'contracts/ has uncommitted changes: the commit recorded for this deployment will not ' +
        'reproduce its wasm. Commit first if the record is meant to be verifiable.',
    );
  }
  const earlier = new Set(Object.values(progress.wasmCommits));
  earlier.delete(commit);
  if (earlier.size > 0) {
    console.warn(
      `Contracts already deployed were built from ${[...earlier].join(', ')}; anything deployed ` +
        `now is built from ${commit}. Both are recorded, per contract.`,
    );
  }

  const admin = adminInvoker(rpcServer, { adminPublic: env.adminPublic, quorum: adminQuorum(env) });
  /** An admin call: sourced by the multisig account, signed by a quorum of it. */
  const asAdmin = async (
    contractId: string,
    method: string,
    args: xdr.ScVal[] = [],
  ): Promise<void> => {
    const sent = await admin(contractId, method, args);
    console.log(`  ${method} signed ${ADMIN_QUORUM}-of-${ADMIN_SIGNER_COUNT} — ${sent.hash}`);
  };
  const read = (contractId: string, method: string, ...args: xdr.ScVal[]): Promise<unknown> =>
    view(rpcServer, env.deployerPublic, contractId, method, ...args);

  /** Run something once per deployment, and checkpoint that it happened. */
  const once = async (key: string, run: () => Promise<void>): Promise<void> => {
    if (progress.done.includes(key)) {
      console.log(`  already done: ${key}`);
      return;
    }
    await run();
    progress.done.push(key);
    save();
  };

  /** The id of a contract deployed earlier in this run, or in the one being continued. */
  const id = (key: keyof PendingDeployment['contracts']): string => {
    const contractId = progress.contracts[key];
    if (!contractId) throw new Error(`${key} is not deployed yet`);
    return contractId;
  };

  /** Deploy one contract unless the checkpoint already has it. */
  const deploy = async (key: ContractKey, constructorArgs: () => string[]): Promise<void> => {
    const contract = CONTRACTS.find((c) => c.key === key);
    if (!contract) throw new Error(`unknown contract ${key}`);
    const existing = progress.contracts[key];
    if (existing) {
      console.log(`  already deployed: ${existing}`);
      return;
    }
    const hash = wasmHash(contract.wasm);
    const contractId = deployContract(env, contract.wasm, constructorArgs());
    // Recorded before anything else is attempted: from here on the contract
    // exists, and the only copy of its address is the one about to be written.
    progress.contracts[key] = contractId;
    progress.wasmHashes[key] = hash;
    progress.wasmCommits[key] = commit;
    save();
    console.log(`  ${contract.name}: ${contractId}`);
  };

  const steps: [title: string, run: () => Promise<void>][] = [
    [
      'Building contracts (wasm release)',
      async () => {
        buildContracts();
      },
    ],
    [
      // Derived, not looked up: the id of the native asset's contract is a
      // hash of the network passphrase, so it needs neither the CLI nor a
      // round trip.
      'Resolving native XLM SAC address',
      async () => {
        progress.contracts.nativeSac = Asset.native().contractId(net.passphrase);
        console.log(`  ${progress.contracts.nativeSac}`);
      },
    ],
    [
      'Deploying compliance-registry (shared across all assets)',
      async () => {
        await deploy('registry', () => [
          '--admin',
          env.adminPublic,
          '--kyc_provider',
          env.kycProviderPublic,
        ]);
        console.log(`  admin (2-of-3 multisig): ${env.adminPublic}`);
        console.log(`  kyc provider: ${env.kycProviderPublic}`);
      },
    ],
    [
      'Deploying share-token',
      () =>
        deploy('shareToken', () => [
          '--admin',
          env.adminPublic,
          '--name',
          ASSET_NAME,
          '--symbol',
          ASSET_SYMBOL,
          '--registry',
          id('registry'),
          '--treasury',
          env.treasuryPublic,
          '--max_supply',
          TOTAL_SHARES.toString(),
        ]),
    ],
    [
      'Deploying asset-sale',
      () =>
        deploy('assetSale', () => [
          '--admin',
          env.adminPublic,
          '--share_token',
          id('shareToken'),
          '--payment_token',
          id('nativeSac'),
          '--treasury',
          env.treasuryPublic,
          '--registry',
          id('registry'),
          // The issuer's proceeds and the platform's commission are different
          // accounts: the treasury is the asset's, the fee account is ours.
          '--fee_to',
          env.deployerPublic,
          '--price',
          SHARE_PRICE_STROOPS.toString(),
          '--buyback_discount_bps',
          BUYBACK_DISCOUNT_BPS.toString(),
          '--commission_bps',
          SALE_COMMISSION_BPS.toString(),
        ]),
    ],
    [
      'Deploying rewards-distributor',
      () =>
        deploy('rewards', () => [
          '--admin',
          env.adminPublic,
          '--share_token',
          id('shareToken'),
          '--payment_token',
          id('nativeSac'),
          '--registry',
          id('registry'),
          '--total_shares',
          TOTAL_SHARES.toString(),
        ]),
    ],
    [
      'Deploying asset-exchange (secondary market)',
      () =>
        deploy('exchange', () => [
          '--admin',
          env.adminPublic,
          '--share_token',
          id('shareToken'),
          '--payment_token',
          id('nativeSac'),
          '--registry',
          id('registry'),
          '--fee_to',
          env.deployerPublic,
          '--commission_bps',
          EXCHANGE_COMMISSION_BPS.toString(),
          '--min_rate',
          EXCHANGE_MIN_RATE_STROOPS.toString(),
          '--max_rate',
          EXCHANGE_MAX_RATE_STROOPS.toString(),
        ]),
    ],
    [
      // The operator role starts out pointing at the admin, so until this step
      // the deployment has no hot key at all. Five admin transactions hand
      // each contract's day-to-day switches to one ordinary key that can
      // never issue, confiscate, reprice or withdraw.
      'Pointing the operator role at the hot key',
      async () => {
        console.log(`  operator: ${env.operatorPublic}`);
        const operatorArg = [Address.fromString(env.operatorPublic).toScVal()];
        for (const { key } of CONTRACTS) {
          await once(`set_operator:${key}`, () => asAdmin(id(key), 'set_operator', operatorArg));
        }
      },
    ],
    [
      // Without this the distributor never hears about a purchase: the buyer
      // holds shares, the distributor's books say they hold none, and the
      // distributor refuses a rent round outright (#505) rather than pay it to
      // nobody. The hook is written once and cannot be moved (#211), so the
      // ledger is asked before the call - a hook that is already there is not
      // set again - and the wiring is read back after it.
      "Wiring the share token's rewards hook to the distributor",
      async () => {
        const rewards = id('rewards');
        await once('set_rewards_hook', async () => {
          const wired = await read(id('shareToken'), 'rewards_hook');
          if (wired === null) {
            await asAdmin(id('shareToken'), 'set_rewards_hook', [
              Address.fromString(rewards).toScVal(),
            ]);
          }
          const hook = await read(id('shareToken'), 'rewards_hook');
          if (hook !== rewards) {
            throw new Error(
              `share-token.rewards_hook() reads back ${String(hook)}, expected ${rewards}. The ` +
                'hook is set once, so this token cannot be repaired: deploy again with --fresh',
            );
          }
        });
        console.log(`  every balance change now reaches ${rewards}`);
      },
    ],
    [
      'Recording the legal terms on the share token',
      async () => {
        console.log(`  issuer: ${ASSET_TERMS.issuer}`);
        console.log(`  bundle: ${ASSET_TERMS.uri}`);
        console.log(`  sha256: ${sha256Bundle(ASSET_TERMS.docPaths)}`);
        await once('set_terms', () => asAdmin(id('shareToken'), 'set_terms', [termsScVal()]));
      },
    ],
    [
      'Admitting the addresses that hold shares as participants',
      async () => {
        const participants: [key: string, name: string, address: string][] = [
          ['assetSale', 'asset-sale', id('assetSale')],
          ['exchange', 'asset-exchange', id('exchange')],
          ['treasury', 'treasury (custody of the issuance)', env.treasuryPublic],
          ['admin', 'admin (receives withdrawn inventory)', env.adminPublic],
        ];
        for (const [key, name, address] of participants) {
          console.log(`  participant: ${name}`);
          await once(`set_participant:${key}`, () =>
            asAdmin(id('registry'), 'set_participant', [
              Address.fromString(address).toScVal(),
              nativeToScVal(true),
            ]),
          );
        }
      },
    ],
    [
      // The issuance. It runs once and can never run again, whatever the
      // amount: a tokenized building has the share count it has, and the
      // distributor divides income by that same number. `issued()` is asked
      // first, so a mint that landed in a run that then died is not repeated
      // into the contract's own refusal.
      `Issuing ${TOTAL_SHARES} ${ASSET_SYMBOL} into the treasury`,
      () =>
        once('mint', async () => {
          if ((await read(id('shareToken'), 'issued')) === true) {
            console.log('  the ledger says the issuance already happened');
            return;
          }
          await asAdmin(id('shareToken'), 'mint', [
            Address.fromString(env.treasuryPublic).toScVal(),
            nativeToScVal(TOTAL_SHARES, { type: 'i128' }),
          ]);
        }),
    ],
    [
      // Signed by the treasury, not the admin. The sale can only ever
      // distribute what custody has handed it. What is sent is whatever the
      // sale is still short of the tranche, so a second attempt tops up to the
      // tranche instead of sending it twice.
      `Funding the sale with a tranche of ${SALE_TRANCHE} ${ASSET_SYMBOL}`,
      () =>
        once('fund_sale', async () => {
          const sale = Address.fromString(id('assetSale')).toScVal();
          const held = await read(id('shareToken'), 'balance', sale);
          if (typeof held !== 'bigint') throw new Error('share-token.balance() is not a number');
          const missing = SALE_TRANCHE - held;
          if (missing <= 0n) {
            console.log(`  the sale already holds ${held} ${ASSET_SYMBOL}`);
            return;
          }
          const sent = await invoke(rpcServer, {
            contractId: id('shareToken'),
            method: 'transfer',
            args: [
              Address.fromString(env.treasuryPublic).toScVal(),
              sale,
              nativeToScVal(missing, { type: 'i128' }),
            ],
            signers: [Keypair.fromSecret(env.treasurySecret)],
          });
          console.log(`  transfer signed by the treasury — ${sent.hash}`);
        }),
    ],
    [
      'Enabling the sale',
      () =>
        once('set_available', () =>
          asAdmin(id('assetSale'), 'set_available', [
            Address.fromString(env.adminPublic).toScVal(),
            nativeToScVal(true),
          ]),
        ),
    ],
    [
      // Funding is permissionless, so this needs no role: the deployer pays it
      // in like anybody could.
      //
      // No reward round here. Income is credited to whoever holds shares at
      // the moment of the deposit, and right now that is this contract's own
      // unsold inventory, which never claims. `npm run deposit-round` seeds
      // one after the demo holders exist.
      `Seeding the buyback pool (${xlm(BUYBACK_SEED_STROOPS)} XLM)`,
      () =>
        once('fund_buyback', async () => {
          const pooled = await read(id('assetSale'), 'buyback_pool');
          if (typeof pooled !== 'bigint')
            throw new Error('asset-sale.buyback_pool() is not a number');
          const missing = BUYBACK_SEED_STROOPS - pooled;
          if (missing <= 0n) {
            console.log(`  the pool already holds ${xlm(pooled)} XLM`);
            return;
          }
          const sent = await invoke(rpcServer, {
            contractId: id('assetSale'),
            method: 'fund_buyback',
            args: [
              Address.fromString(env.deployerPublic).toScVal(),
              nativeToScVal(missing, { type: 'i128' }),
            ],
            signers: [Keypair.fromSecret(env.deployerSecret)],
          });
          console.log(`  fund_buyback signed by the deployer — ${sent.hash}`);
        }),
    ],
    [
      `Writing deployments/${net.name}.json`,
      async () => {
        completeDeployment(await record(rpcServer, env, progress));
      },
    ],
  ];

  for (const [index, [title, run]] of steps.entries()) {
    console.log(`${index + 1}/${steps.length} ${title}...`);
    try {
      await run();
    } catch (e) {
      // Nothing created yet means nothing to continue: the plain error is the
      // whole story. Otherwise say where the record is, because the natural
      // reaction to a failed deploy is to start over, and that is the one
      // thing that would orphan what already exists.
      if (Object.keys(progress.contracts).length <= 1) throw e;
      throw new Error(
        `${errorMessage(e)}\n\nStopped at step ${index + 1} of ${steps.length}. Everything ` +
          `created so far is recorded in deployments/${net.name}.json: fix the cause and run ` +
          '`npm run deploy` again, and it continues from here.',
        { cause: e },
      );
    }
  }

  console.log('\nDone. Explorer:');
  console.log(
    `  admin account (${ADMIN_QUORUM}-of-${ADMIN_SIGNER_COUNT}): ${accountLink(env.adminPublic)}`,
  );
  for (const { key, name } of CONTRACTS) {
    console.log(`  ${name.padEnd(20)}${contractLink(id(key))}`);
  }
  console.log('  rewards hook        share-token -> rewards-distributor, wired and read back');
  console.log(
    '\nNext: npm run bindings if the contract interface changed, then seed some holders ' +
      '(npm run smoke-buy) and npm run deposit-round.',
  );
}

/**
 * The finished record, from a checkpoint in which every contract exists.
 *
 * The wasm hashes are read back from the ledger rather than copied from the
 * checkpoint. The checkpoint holds the hash of the local artifact at the time
 * of each deploy; what the record promises is the hash of what is DEPLOYED,
 * and if those two ever differ the record should carry the true one and the
 * run should say so, not find out at the next `verify-wasm`.
 */
async function record(
  rpcServer: rpc.Server,
  env: Env,
  progress: PendingDeployment,
): Promise<Deployment> {
  const entries = await Promise.all(
    CONTRACTS.map(async ({ key, name }) => {
      const contractId = progress.contracts[key];
      if (!contractId) throw new Error(`${name} is not deployed`);
      const live = await onChainWasmHash(rpcServer, contractId);
      if (live === null) throw new Error(`${name} (${contractId}) has no instance on the network`);
      if (live !== progress.wasmHashes[key]) {
        console.warn(
          `  ${name}: the network stores wasm ${live}, the artifact that was deployed hashed ` +
            `to ${progress.wasmHashes[key]}. Recording the on-chain hash.`,
        );
      }
      return { key, contractId, hash: live };
    }),
  );
  const perContract = <T>(pick: (entry: (typeof entries)[number]) => T): Record<ContractKey, T> =>
    Object.fromEntries(entries.map((entry) => [entry.key, pick(entry)])) as Record<ContractKey, T>;
  const nativeSac = progress.contracts.nativeSac;
  if (!nativeSac) throw new Error('the native asset contract id was not resolved');

  return {
    network: network().name,
    protocolVersion: await protocolVersion(rpcServer),
    updatedAt: new Date().toISOString(),
    asset: {
      name: ASSET_NAME,
      symbol: ASSET_SYMBOL,
      priceStroops: SHARE_PRICE_STROOPS.toString(),
      totalShares: TOTAL_SHARES.toString(),
      buybackDiscountBps: BUYBACK_DISCOUNT_BPS,
      saleCommissionBps: SALE_COMMISSION_BPS,
    },
    accounts: {
      admin: env.adminPublic,
      operator: env.operatorPublic,
      treasury: env.treasuryPublic,
      feeTo: env.deployerPublic,
      kycProvider: env.kycProviderPublic,
    },
    governance: {
      quorum: ADMIN_QUORUM,
      signers: ADMIN_SIGNER_COUNT,
      adminAccountLink: accountLink(env.adminPublic),
    },
    contracts: { ...perContract((entry) => entry.contractId), nativeSac },
    links: perContract((entry) => contractLink(entry.contractId)),
    wasmHashes: perContract((entry) => entry.hash),
    wasmCommits: progress.wasmCommits,
    exchange: {
      commissionBps: EXCHANGE_COMMISSION_BPS,
      minRateStroops: EXCHANGE_MIN_RATE_STROOPS.toString(),
      maxRateStroops: EXCHANGE_MAX_RATE_STROOPS.toString(),
    },
  };
}

/**
 * Deploy one contract, signed by the deployer, with its constructor args. The
 * deployer's key reaches the CLI through its environment, not its argv.
 */
function deployContract(env: Env, wasm: string, constructorArgs: string[]): string {
  return stellar(['contract', 'deploy', '--wasm', join(WASM_DIR, wasm), '--', ...constructorArgs], {
    source: Keypair.fromSecret(env.deployerSecret),
  });
}

if (process.argv[1]?.endsWith('deploy.ts')) {
  const flags = process.argv.slice(2);
  const unknown = flags.filter((flag) => flag !== '--fresh');
  if (unknown.length > 0) {
    console.error(`Unknown argument ${unknown.join(' ')}. Usage: npm run deploy [-- --fresh]`);
    process.exit(1);
  }
  runDeploy({ fresh: flags.includes('--fresh') }).catch((e) => {
    console.error(errorMessage(e));
    process.exit(1);
  });
}
