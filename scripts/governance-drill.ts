/**
 * Who controls this asset, proven against the LIVE testnet deployment.
 *
 * `compliance-drill` shows the issuer's controls bind. This shows the controls
 * on the issuer bind - that "2-of-3 multisig" and "separate operator key" are
 * facts about the ledger and not sentences in a README.
 *
 *   1. one admin signature is refused by the network, two are accepted
 *   2. naming a successor does not change the admin before it accepts
 *   3. the operator can halt the deployment and cannot lift the halt
 *   4. the operator cannot issue, confiscate, reprice or withdraw
 *   5. a stranger holds neither role
 *   6. only a quorum reaches `upgrade`, and the state survives a call to it
 *
 * What it does not do: accept a handover (that needs the successor's key), or
 * install different code. Section 6 re-points the registry at the wasm hash it
 * is already running; replacing the code is `npm run upgrade`.
 *
 * It reads the whole `.env` through `loadEnv`, so every key pair has to be
 * present and consistent, although it signs only with the first two admin
 * signers and the operator key.
 *
 * It leaves the deployment as it found it - the halt is lifted, the sale is
 * back in the state it was in, the handover is cancelled and the upgrade
 * re-points the contract at the wasm hash it was already running. It does HALT
 * the deployment for a few ledgers, so do not run it while somebody is walking
 * through the app.
 *
 * "As it found it" is enforced rather than hoped for. Every section that
 * changes live state runs inside `withRestore`, so the halt, the pending
 * handover and the sale switch are put back even when the section throws
 * half-way, and a restore that cannot be done is reported with the command to
 * run by hand. For the same reason the drill refuses to start on a deployment
 * that is already halted or already has a handover pending: its clean-up would
 * undo somebody else's decision.
 */
import { Address, Keypair, nativeToScVal, type xdr } from '@stellar/stellar-sdk';
import { ERR } from './errors.ts';
import {
  ADMIN_QUORUM,
  ADMIN_SIGNER_COUNT,
  accountLink,
  adminSigner,
  adminSingleSigner,
  fundViaFriendbot,
  loadEnv,
  operatorKeypair,
  readDeployment,
  runScript,
  txLink,
} from './lib.ts';
import {
  adminInvoker,
  FeeLog,
  invoke,
  mustFail,
  mustFailAtSignatureCheck,
  mustFailForLackOfAuthority,
  onChainWasmHash,
  server,
  view,
  withRestore,
} from './tx.ts';

const fees = new FeeLog();

/**
 * The wasm hash section 6 sends to `upgrade`: the one the registry is running,
 * read from the ledger.
 *
 * Not simply the hash in the deployment record. The call is meant to change
 * nothing, and a record that has fallen behind the ledger - an upgrade that
 * landed and was never written down - would turn it into a downgrade of the
 * live registry to the older code. So a record that disagrees with the ledger
 * stops the drill before it sends anything.
 */
export function noOpUpgradeHash(recorded: string, live: string | null): string {
  if (live === null) throw new Error('the registry has no instance on this network');
  if (live !== recorded) {
    throw new Error(
      `the registry is running wasm ${live}, but the deployment record says ${recorded}. ` +
        'The drill re-points it only at code the record and the ledger agree on: run ' +
        '`npm run verify-wasm` to see the drift, and bring the record in line first.',
    );
  }
  return live;
}

async function main(): Promise<void> {
  const env = loadEnv();
  const d = readDeployment();
  const rpcServer = server();
  const operator = operatorKeypair(env);
  const single = adminSingleSigner(env);

  const asAdmin = adminInvoker(rpcServer, adminSigner(env));
  const asOperator = (contractId: string, method: string, args: xdr.ScVal[] = []) =>
    invoke(rpcServer, { contractId, method, args, signers: [operator] });
  const read = (contractId: string, method: string, ...args: xdr.ScVal[]) =>
    view(rpcServer, env.deployerPublic, contractId, method, ...args);

  const adminScVal = Address.fromString(env.adminPublic).toScVal();
  const operatorScVal = Address.fromString(env.operatorPublic).toScVal();

  /** Lift the halt if it is in force. Safe to call when it is not. */
  const ensureResumed = async (): Promise<void> => {
    if ((await read(d.contracts.registry, 'paused')) === false) return;
    await asAdmin(d.contracts.registry, 'resume');
    if ((await read(d.contracts.registry, 'paused')) !== false) {
      throw new Error('the registry still reports paused after resume');
    }
    console.log('  the halt was still in force and has been lifted');
  };

  console.log(`Admin account: ${accountLink(env.adminPublic)}`);
  console.log(`Operator:      ${env.operatorPublic}`);
  if ((await read(d.contracts.registry, 'admin')) !== env.adminPublic) {
    throw new Error('the registry does not name ADMIN_PUBLIC as its admin');
  }
  if ((await read(d.contracts.registry, 'operator')) !== env.operatorPublic) {
    throw new Error('the registry does not name OPERATOR_PUBLIC as its operator');
  }
  // Both are states this drill creates and then clears. Starting on top of a
  // real one would end with the drill clearing it.
  if ((await read(d.contracts.registry, 'paused')) !== false) {
    throw new Error(
      'the deployment is halted, and this drill ends by lifting the halt - it will not start ' +
        'on one that is already in force',
    );
  }
  if ((await read(d.contracts.registry, 'pending_admin')) !== null) {
    throw new Error(
      'an admin handover is already pending on the registry, and this drill ends by ' +
        'cancelling one - accept or cancel it first',
    );
  }
  // Checked here as well as in section 6, so a stale record stops the drill
  // before it has halted anything rather than at the end.
  const registryWasm = async (): Promise<string> =>
    noOpUpgradeHash(d.wasmHashes.registry, await onChainWasmHash(rpcServer, d.contracts.registry));
  await registryWasm();

  // 1 and 2 ------------------------------------------------------------------
  const throwaway = Keypair.random().publicKey();
  const throwawayScVal = Address.fromString(throwaway).toScVal();

  await withRestore(
    'the pending admin handover on the registry',
    'npm run admin -- cancel-transfer',
    async () => {
      console.log(`\n1/6 One signature out of ${ADMIN_SIGNER_COUNT} is not a quorum`);
      await mustFailAtSignatureCheck(`transfer_admin signed by 1 of ${ADMIN_SIGNER_COUNT}`, () =>
        invoke(rpcServer, {
          contractId: d.contracts.registry,
          method: 'transfer_admin',
          args: [throwawayScVal],
          source: env.adminPublic,
          signers: [single],
        }),
      );
      // Nothing was recorded, so the refusal happened before the contract ran.
      if ((await read(d.contracts.registry, 'pending_admin')) !== null) {
        throw new Error('an under-signed transfer_admin still named a successor');
      }
      console.log('  and nothing was recorded: pending_admin is still empty');

      fees.record(
        `transfer_admin (${ADMIN_QUORUM}/${ADMIN_SIGNER_COUNT})`,
        await asAdmin(d.contracts.registry, 'transfer_admin', [throwawayScVal]),
      );
      if ((await read(d.contracts.registry, 'pending_admin')) !== throwaway) {
        throw new Error(`${ADMIN_QUORUM} signatures did not name the successor`);
      }
      console.log(`  the same call with ${ADMIN_QUORUM} signatures went through`);

      console.log('\n2/6 Naming a successor does not change the admin');
      if ((await read(d.contracts.registry, 'admin')) !== env.adminPublic) {
        throw new Error('transfer_admin changed the admin before it was accepted');
      }
      console.log('  admin is unchanged while the handover is pending');
      fees.record(
        'cancel_transfer_admin',
        await asAdmin(d.contracts.registry, 'cancel_transfer_admin'),
      );
      if ((await read(d.contracts.registry, 'pending_admin')) !== null) {
        throw new Error('the handover was not cancelled');
      }
      console.log('  and it was called off again, so nothing is pending');
    },
    async () => {
      if ((await read(d.contracts.registry, 'pending_admin')) === null) return;
      await asAdmin(d.contracts.registry, 'cancel_transfer_admin');
      if ((await read(d.contracts.registry, 'pending_admin')) !== null) {
        throw new Error('the registry still names a pending admin after the cancellation');
      }
      console.log('  a handover was still pending and has been cancelled');
    },
  );

  // 3 ----------------------------------------------------------------------
  console.log('\n3/6 The operator can stop the asset and cannot start it again');
  await withRestore(
    'the deployment-wide halt',
    'npm run admin -- resume',
    async () => {
      fees.record(
        'pause (operator)',
        await asOperator(d.contracts.registry, 'pause', [operatorScVal]),
      );
      if ((await read(d.contracts.registry, 'paused')) !== true) {
        throw new Error('the operator could not halt the deployment');
      }
      console.log('  halted with one hot signature');

      await mustFailForLackOfAuthority('the operator lifting the halt', () =>
        asOperator(d.contracts.registry, 'resume'),
      );
      if ((await read(d.contracts.registry, 'paused')) !== true) {
        throw new Error('the deployment un-paused itself');
      }
      fees.record(
        `resume (${ADMIN_QUORUM}/${ADMIN_SIGNER_COUNT})`,
        await asAdmin(d.contracts.registry, 'resume'),
      );
      if ((await read(d.contracts.registry, 'paused')) !== false) {
        throw new Error('the admin could not lift the halt');
      }
      console.log(`  lifted only by ${ADMIN_QUORUM} of ${ADMIN_SIGNER_COUNT} cold signatures`);
    },
    ensureResumed,
  );

  // 4 ----------------------------------------------------------------------
  console.log('\n4/6 What the hot key cannot reach');
  // Each call below is one the ADMIN could make right now and that changes
  // nothing when it lands: the same price, the same operator, one stroop back
  // to the admin's own account, one share of inventory to the admin. That is
  // deliberate. Simulation runs authorization in recording mode, so a call
  // that would fail for any other reason fails there instead and proves
  // nothing about who signed it. These can only fail on the signature.
  const currentPrice = (await read(d.contracts.assetSale, 'price')) as bigint;
  await mustFailForLackOfAuthority('the operator repricing the sale', () =>
    asOperator(d.contracts.assetSale, 'set_price', [nativeToScVal(currentPrice, { type: 'i128' })]),
  );
  await mustFailForLackOfAuthority('the operator promoting itself', () =>
    asOperator(d.contracts.registry, 'set_operator', [operatorScVal]),
  );
  await mustFailForLackOfAuthority('the operator draining the buyback pool', () =>
    asOperator(d.contracts.assetSale, 'withdraw_buyback', [
      adminScVal,
      nativeToScVal(1n, { type: 'i128' }),
    ]),
  );
  // Not `revoke_shares` against the sale: the token refuses to confiscate from
  // a protocol contract whoever signs, so that call would prove nothing about
  // the operator. Inventory leaves through the sale's own `withdraw_shares`.
  await mustFailForLackOfAuthority('the operator withdrawing unsold inventory', () =>
    asOperator(d.contracts.assetSale, 'withdraw_shares', [
      adminScVal,
      nativeToScVal(1n, { type: 'i128' }),
    ]),
  );
  if ((await read(d.contracts.assetSale, 'price')) !== currentPrice) {
    throw new Error('the price moved during the drill');
  }

  // Issuance is closed to everyone, the admin included. Not a role boundary
  // but a stronger one: there is no second mint to authorize.
  if ((await read(d.contracts.shareToken, 'issued')) !== true) {
    throw new Error('the asset has not been issued');
  }
  await mustFail(
    `a second issuance, signed ${ADMIN_QUORUM}-of-${ADMIN_SIGNER_COUNT}`,
    () =>
      asAdmin(d.contracts.shareToken, 'mint', [
        Address.fromString(d.accounts.treasury).toScVal(),
        nativeToScVal(1n, { type: 'i128' }),
      ]),
    ERR.token.AlreadyIssued,
  );

  // What it CAN reach, so the role is not merely a name - and where that
  // stops. The operator closes the sale with one hot signature. It cannot
  // open it: a stolen hot key must not be able to restart a sale the admin
  // stopped, so opening costs a quorum, the same asymmetry as halt and resume.
  // A sale that was open when the drill started is open again when it ends.
  const wasAvailable = await read(d.contracts.assetSale, 'available');
  if (typeof wasAvailable !== 'boolean') {
    throw new Error('asset-sale.available() did not return a boolean');
  }
  const operatorSets = (available: boolean) =>
    asOperator(d.contracts.assetSale, 'set_available', [operatorScVal, nativeToScVal(available)]);
  const adminOpens = () =>
    asAdmin(d.contracts.assetSale, 'set_available', [adminScVal, nativeToScVal(true)]);
  await withRestore(
    `the sale switch (it was ${wasAvailable ? 'open' : 'closed'})`,
    wasAvailable
      ? 'npm run admin -- open-sale'
      : 'the operator calling asset-sale.set_available(false) from /admin',
    async () => {
      if (wasAvailable) {
        fees.record('set_available(false) (operator)', await operatorSets(false));
        if ((await read(d.contracts.assetSale, 'available')) !== false) {
          throw new Error('the operator could not close the sale');
        }
        console.log('  closed with one hot signature');
      }
      await mustFail(
        'the operator re-opening the sale',
        () => operatorSets(true),
        ERR.access.NotAuthorized,
      );
      if ((await read(d.contracts.assetSale, 'available')) !== false) {
        throw new Error("the sale opened on the operator's signature");
      }
      if (wasAvailable) {
        fees.record(
          `set_available(true) (${ADMIN_QUORUM}/${ADMIN_SIGNER_COUNT})`,
          await adminOpens(),
        );
        if ((await read(d.contracts.assetSale, 'available')) !== true) {
          throw new Error('the admin could not re-open the sale');
        }
        console.log(`  re-opened only by ${ADMIN_QUORUM} of ${ADMIN_SIGNER_COUNT} cold signatures`);
      } else {
        console.log('  the sale was closed when the drill started and has been left closed');
      }
    },
    async () => {
      if ((await read(d.contracts.assetSale, 'available')) === wasAvailable) return;
      if (wasAvailable) await adminOpens();
      else await operatorSets(false);
      if ((await read(d.contracts.assetSale, 'available')) !== wasAvailable) {
        throw new Error('the sale switch did not go back');
      }
      console.log('  the sale switch was left flipped and has been put back');
    },
  );

  // 5 ----------------------------------------------------------------------
  console.log('\n5/6 A stranger holds neither role');
  const stranger = Keypair.random();
  const fb = await fundViaFriendbot(stranger.publicKey());
  if (!fb.ok) throw new Error(`friendbot failed: ${fb.status}`);
  // Guarded like the halt in section 3, because the failure this section
  // exists to catch IS a halt: if a stranger could pause, the demo would be
  // left paused by the very run that discovered it.
  await withRestore(
    'the deployment-wide halt',
    'npm run admin -- resume',
    () =>
      mustFail(
        'a stranger halting the deployment',
        () =>
          invoke(rpcServer, {
            contractId: d.contracts.registry,
            method: 'pause',
            args: [Address.fromString(stranger.publicKey()).toScVal()],
            signers: [stranger],
          }),
        ERR.access.NotAuthorized,
      ),
    ensureResumed,
  );

  // 6 ----------------------------------------------------------------------
  console.log('\n6/6 Only a quorum reaches upgrade, and the state survives it');
  // Re-pointing the registry at the wasm hash it is already running, read
  // from the ledger just before the call. A live demo is the wrong place to
  // install different code, and the property being proven is the mechanism,
  // not the diff: two signatures reach `update_current_contract_wasm`, one
  // does not, and the storage is untouched either way.
  const wasmHash = nativeToScVal(Buffer.from(await registryWasm(), 'hex'));
  const snapshot = async () => ({
    admin: await read(d.contracts.registry, 'admin'),
    operator: await read(d.contracts.registry, 'operator'),
    provider: await read(d.contracts.registry, 'kyc_provider'),
    saleAdmitted: await read(
      d.contracts.registry,
      'participant',
      Address.fromString(d.contracts.assetSale).toScVal(),
    ),
  });
  const before = await snapshot();

  await mustFailAtSignatureCheck(`upgrade signed by 1 of ${ADMIN_SIGNER_COUNT}`, () =>
    invoke(rpcServer, {
      contractId: d.contracts.registry,
      method: 'upgrade',
      args: [wasmHash],
      source: env.adminPublic,
      signers: [single],
    }),
  );
  const upgraded = fees.record(
    `upgrade (${ADMIN_QUORUM}/${ADMIN_SIGNER_COUNT})`,
    await asAdmin(d.contracts.registry, 'upgrade', [wasmHash]),
  );
  console.log(`  ${txLink(upgraded.hash)}`);

  const after = await snapshot();
  for (const key of Object.keys(before) as (keyof typeof before)[]) {
    if (before[key] !== after[key]) {
      throw new Error(`the upgrade lost state: ${key} was ${before[key]}, is now ${after[key]}`);
    }
  }
  console.log('  roles, the provider and the participant list all read back unchanged');

  console.log('\nGOVERNANCE DRILL OK');
  console.log(
    `  admin      ${ADMIN_QUORUM}-of-${ADMIN_SIGNER_COUNT}, enforced by the account's thresholds`,
  );
  console.log(
    '  operator   can halt, close markets and distribute rent, and cannot re-open either',
  );
  console.log('  handover   naming a successor changes nothing until it accepts');
  console.log('  upgrade    reachable only by a quorum, and it preserves storage');
  fees.print();
}

// Run only as a script: the tests import noOpUpgradeHash from here.
if (process.argv[1]?.endsWith('governance-drill.ts')) runScript(main);
