/**
 * Reproducible-build check: prove that the bytes running on the network are
 * the bytes this repository builds.
 *
 * Three values have to agree for each contract - the hash recorded in
 * deployments/<network>.json, the sha256 of the local artifact, and the wasm
 * hash the network stores for the deployed instance. A reviewer can run this
 * without trusting anything in the repository except the source.
 *
 * It does not build anything: it compares the artifacts already in
 * contracts/target, so build them first, with the toolchain the repository
 * pins (contracts/rust-toolchain.toml, stellar-cli 30.0.1). From the
 * repository root, where `build:contracts` is defined:
 *
 *   npm run build:contracts && npm run verify-wasm --workspace scripts
 *
 * `build:contracts` produces the testnet set, the registry with its `demo`
 * feature included, because that is what testnet runs. Read-only: no key is
 * loaded and nothing is signed. CI runs it every day (verify-deployment.yml).
 */
import {
  CONTRACTS,
  missingArtifacts,
  readDeployment,
  runScript,
  WASM_DIR,
  wasmHash,
} from './lib.ts';
import { onChainWasmHash, server } from './tx.ts';

async function main(): Promise<void> {
  const d = readDeployment();
  const missing = missingArtifacts();
  if (missing.length > 0) {
    throw new Error(
      `Not built: ${missing.join(', ')}.\n` +
        'verify-wasm compares the local artifacts and does not build them. From the ' +
        'repository root: npm run build:contracts && npm run verify-wasm --workspace scripts',
    );
  }
  const rpcServer = server();

  console.log(`Network: ${d.network} (protocol ${d.protocolVersion})`);
  console.log(`Local artifacts: ${WASM_DIR}\n`);

  let mismatches = 0;
  for (const { key, name, wasm } of CONTRACTS) {
    const contractId = d.contracts[key];
    const recorded = d.wasmHashes[key];
    const local = wasmHash(wasm);
    const chain = await onChainWasmHash(rpcServer, contractId);
    const ok = chain !== null && local === chain && local === recorded;
    if (!ok) mismatches++;

    console.log(name);
    console.log(`  contract  ${contractId}`);
    console.log(`  on-chain  ${chain ?? 'no instance on this network'}`);
    console.log(`  recorded  ${recorded}`);
    console.log(`  local     ${local}  ${ok ? 'match' : 'MISMATCH'}\n`);
  }

  if (mismatches > 0) {
    throw new Error(
      `${mismatches} contract(s) differ from the deployed bytes. Rebuild with the pinned ` +
        'toolchain (contracts/rust-toolchain.toml, stellar-cli 30.0.1) - `npm run ' +
        'build:contracts`, from the repository root - before comparing; if they still ' +
        'differ, what is deployed is not the code in this tree.',
    );
  }
  console.log('Repository, local build and network all carry the same wasm.');
}

runScript(main);
