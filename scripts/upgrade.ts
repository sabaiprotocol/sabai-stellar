/**
 * Replace the code of live contracts without moving them or losing their state.
 *
 *   npm run upgrade                    # every contract whose wasm has changed
 *   npm run upgrade -- asset-sale      # just this one
 *
 * Two steps per contract, both signed by a quorum of the admin multisig:
 * upload the new wasm so the network stores it by hash, then `upgrade(hash)`
 * to re-point the existing contract id at it. Storage is untouched, so the
 * addresses in `deployments/testnet.json` keep working and the demo state -
 * who owns what, which orders are open, what has been sold - survives.
 *
 * Contracts already running the built code are skipped rather than re-pointed
 * at the hash they are on, so this is safe to run repeatedly and its output
 * says what actually changed.
 *
 * The deployment file is rewritten after EACH contract, with its new hash and
 * the git commit the wasm was built from, so a run that fails on the fourth
 * contract has still recorded the first three. If a run dies between an
 * upgrade landing and the file being written, the next run notices that the
 * ledger is ahead of the record and corrects it.
 *
 * An upgrade that changes the SHAPE of stored data needs a migration call
 * afterwards; this script does not attempt one, because what that call is
 * depends entirely on the change. Adding a new storage key is the safe case:
 * `DataKey` is a `contracttype` enum serialized by variant name, so a new
 * variant cannot shift an existing one.
 */

import { Keypair, nativeToScVal, type rpc } from '@stellar/stellar-sdk';
import {
  ADMIN_QUORUM,
  ADMIN_SIGNER_COUNT,
  adminSigner,
  buildContracts,
  CONTRACTS,
  type ContractKey,
  contractFor,
  type Deployment,
  errorMessage,
  formatXlm,
  loadEnv,
  readDeployment,
  runScript,
  sourceCommit,
  stellar,
  txLink,
  wasmHash,
  wasmPath,
  writeDeployment,
} from './lib.ts';
import { adminInvoker, networkProtocolVersion, onChainWasmHash, server } from './tx.ts';

/**
 * What `npm run upgrade -- <name>` accepts: a contract's crate name, its key
 * in the deployment file or its bindings directory, in any case.
 */
const ALIASES: Record<string, ContractKey> = {
  ...Object.fromEntries(
    CONTRACTS.flatMap(({ key, name, bindings }) => [
      [name, key],
      [bindings, key],
      [key.toLowerCase(), key],
    ]),
  ),
  sale: 'assetSale',
};

/** The hash a deployed contract is running. It has to exist: this is an upgrade. */
async function liveHash(rpcServer: rpc.Server, contractId: string): Promise<string> {
  const hash = await onChainWasmHash(rpcServer, contractId);
  if (hash === null) throw new Error(`${contractId} has no instance on this network`);
  return hash;
}

/**
 * Record what a contract is now running, straight away.
 *
 * Written after each contract rather than once at the end: the record used to
 * be updated only when the whole loop had finished, so an upgrade of five
 * contracts that failed on the fourth left three live contracts running code
 * the file knew nothing about.
 */
function recordUpgrade(d: Deployment, key: ContractKey, hash: string, commit: string): void {
  d.wasmHashes[key] = hash;
  d.wasmCommits = { ...d.wasmCommits, [key]: commit };
  d.updatedAt = new Date().toISOString();
  writeDeployment(d);
}

/** Contracts this run has changed, or whose record it has corrected. */
const changed: ContractKey[] = [];

async function main(): Promise<void> {
  const env = loadEnv();
  const d = readDeployment();
  const requested = process.argv.slice(2);

  const targets: ContractKey[] = [];
  for (const name of requested) {
    const key = ALIASES[name.toLowerCase()];
    if (!key) {
      throw new Error(`Unknown contract "${name}". One of: ${Object.keys(ALIASES).join(', ')}`);
    }
    if (!targets.includes(key)) targets.push(key);
  }
  if (targets.length === 0) targets.push(...CONTRACTS.map((c) => c.key));

  // The record says which protocol the deployment runs on, and the dApp shows
  // it. A network upgrade since the last deploy would leave that figure stale,
  // so it is refreshed whenever the contracts are. A failed read keeps the
  // recorded value, which was true when written, rather than stop an upgrade.
  try {
    d.protocolVersion = await networkProtocolVersion(server());
  } catch (e) {
    console.warn(
      `  could not read the protocol version (${errorMessage(e)}); the recorded ` +
        `${d.protocolVersion} is kept`,
    );
  }

  console.log('Building contracts first, so the hash below is of the code in this tree...');
  buildContracts();
  const commit = sourceCommit();
  if (commit.endsWith('-dirty')) {
    console.warn(
      'contracts/ has uncommitted changes: the commit recorded for this upgrade will not ' +
        'reproduce its wasm. Commit first if the record is meant to be verifiable.',
    );
  }

  const rpcServer = server();
  const asAdmin = adminInvoker(rpcServer, adminSigner(env));
  for (const key of targets) {
    const contract = contractFor(key);
    const contractId = d.contracts[key];
    const local = wasmHash(contract.wasm);
    const live = await liveHash(rpcServer, contractId);
    if (local === live) {
      console.log(`\n${key}  already running this code (${live.slice(0, 12)}…), skipping`);
      // The ledger is ahead of the file: an earlier run upgraded this contract
      // and stopped before it could say so. Nothing to send, but the record
      // is wrong until it is brought back in line.
      if (d.wasmHashes[key] !== live) {
        console.log(`  the record still had ${d.wasmHashes[key].slice(0, 12)}…, corrected`);
        recordUpgrade(d, key, live, commit);
        changed.push(key);
      }
      continue;
    }

    console.log(`\n${key}  ${contractId}`);
    console.log(`  on-chain  ${live}`);
    console.log(`  built     ${local}`);

    // Uploading is idempotent and needs no quorum - it only stores code by its
    // own hash and grants it nothing. The deployer pays, as it does on deploy.
    console.log('  uploading the new wasm...');
    const uploaded = stellar(['contract', 'upload', '--wasm', wasmPath(contract.wasm)], {
      source: Keypair.fromSecret(env.deployerSecret),
    });
    if (uploaded !== local) {
      throw new Error(`the network stored ${uploaded}, the local artifact hashes to ${local}`);
    }

    const sent = await asAdmin(contractId, 'upgrade', [nativeToScVal(Buffer.from(local, 'hex'))]);
    console.log(
      `  upgraded, ${ADMIN_QUORUM}-of-${ADMIN_SIGNER_COUNT}: ${txLink(sent.hash)} (${formatXlm(sent.feeCharged)} XLM)`,
    );

    const after = await liveHash(rpcServer, contractId);
    if (after !== local) {
      throw new Error(`${key} still reports ${after} after the upgrade`);
    }
    recordUpgrade(d, key, local, commit);
    changed.push(key);
  }

  if (changed.length === 0) {
    console.log('\nNothing to do: every contract is already running the built code.');
    return;
  }

  console.log(`\nUpgraded ${changed.length}: ${changed.join(', ')}`);
  console.log(
    `deployments/${d.network}.json records the new hashes and the commit they came from.`,
  );
  if (changed.includes('shareToken') || changed.includes('rewards')) {
    // An upgrade replaces code and leaves storage alone, so a token upgraded
    // into having a rewards hook has one that points nowhere, and the
    // distributor refuses rent rounds (#505) until it is set.
    console.log('If this upgrade introduced the rewards hook: npm run admin -- set-rewards-hook');
  }
  console.log('Next: npm run verify-wasm, and re-run the drills.');
}

runScript(main, () => {
  if (changed.length > 0) {
    console.error(
      `\nAlready upgraded and recorded: ${changed.join(', ')}. Run \`npm run upgrade\` again ` +
        'once the cause is fixed: it skips whatever is already running the built code.',
    );
  }
});
