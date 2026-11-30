/**
 * The compliance controls, exercised against the LIVE testnet deployment.
 *
 * `smoke-buy` proves the happy path works. This proves the opposite: that the
 * controls a regulated issuer needs actually stop things, on-chain, and that
 * each one stops exactly what it should and nothing more.
 *
 *   1. the deployment-wide halt   - one call, shares stop moving in all five
 *   2. suspension of one holder   - their shares stop, their rent keeps accruing
 *   3. forced revocation          - shares returned to custody without a signature
 *
 * Every step asserts the block AND the release, because a control that cannot
 * be lifted is an outage rather than a control. Every block is asserted by the
 * exact contract error it has to produce (`errors.ts`), not by "it failed".
 *
 * Each control is exercised by the key that actually holds it in production,
 * which is why three different signers appear below: the operator halts, the
 * 2-of-3 admin lifts the halt and confiscates, and the KYC provider suspends.
 * `npm run governance-drill` is where that split is the subject rather than a
 * detail.
 *
 * It leaves the share inventory where it found it - the confiscated shares are
 * returned to the sale contract at the end - but not the ledger: the reward
 * round it distributes stays distributed, and the throwaway holder stays
 * revoked. It also HALTS the deployment for a few ledgers, so do not run it
 * against a shared demo while somebody is walking through the app.
 *
 * The halt, the suspension and the confiscated shares are each undone in a
 * `withRestore` block: if anything between the change and its release throws,
 * the release still runs, is retried, and is reported loudly with the command
 * to run by hand if it cannot be done.
 */
import { Address, Keypair, nativeToScVal, type xdr } from '@stellar/stellar-sdk';
import { ERR } from './errors.ts';
import {
  adminSigner,
  formatXlm,
  fundViaFriendbot,
  kycProviderKeypair,
  loadEnv,
  operatorKeypair,
  readDeployment,
  runScript,
  txLink,
} from './lib.ts';
import { adminInvoker, FeeLog, invoke, mustFail, server, view, withRestore } from './tx.ts';

const SHARES = 2n;
/** Reward round used to show accrual continuing under a suspension. */
const ROUND_STROOPS = 100_000_000n;
/** Secondary-market price the blocked listings ask: 120 XLM, inside the band. */
const LIST_RATE_STROOPS = 1_200_000_000n;

const fees = new FeeLog();

/**
 * The key that can hand confiscated shares back to the sale: the one for the
 * treasury the token names on-chain, which is where `revoke_shares` sends them.
 *
 * Refused rather than skipped when `.env` holds a different treasury. The
 * drill would otherwise confiscate shares it has no way to return, and the
 * sale would be left smaller than the drill found it.
 */
export function custodyFor(treasury: string, key: Keypair): Keypair {
  if (key.publicKey() !== treasury) {
    throw new Error(
      `the share token sends confiscated shares to ${treasury}, and TREASURY_SECRET is the ` +
        `key of ${key.publicKey()}: nothing here can sign to return them to the sale`,
    );
  }
  return key;
}

async function main(): Promise<void> {
  const env = loadEnv();
  const d = readDeployment();
  const rpcServer = server();
  const provider = kycProviderKeypair();
  if (!provider) {
    throw new Error('KYC_PROVIDER_SECRET is required: a suspension is a provider call');
  }
  const operator = operatorKeypair(env);
  const admin = adminInvoker(rpcServer, adminSigner(env));

  /** One ordinary key signing for itself. */
  const as = async (signer: Keypair, contractId: string, method: string, ...args: xdr.ScVal[]) =>
    fees.record(method, await invoke(rpcServer, { contractId, method, args, signers: [signer] }));

  /** The 2-of-3 admin account, sourcing its own transaction. */
  const asAdmin = async (contractId: string, method: string, args: xdr.ScVal[] = []) =>
    fees.record(method, await admin(contractId, method, args));

  const read = (contractId: string, method: string, ...args: xdr.ScVal[]) =>
    view(rpcServer, env.deployerPublic, contractId, method, ...args);

  // The drill lifts the halt on its way out, so it must not start on a
  // deployment somebody halted on purpose: it would quietly end their incident.
  if ((await read(d.contracts.registry, 'paused')) !== false) {
    throw new Error(
      'the deployment is halted. This drill ends by lifting the halt, so it will not start ' +
        'on one that is already in force - `npm run admin -- resume` first, if that is intended',
    );
  }
  // Section 3 confiscates shares and has to be able to give them back, so the
  // key that can is settled before anything changes. Custody signs for
  // itself, the same way it funded the sale at deployment.
  const treasury = (await read(d.contracts.shareToken, 'treasury')) as string;
  const custody = custodyFor(treasury, Keypair.fromSecret(env.treasurySecret));

  console.log('Setting up a holder to run the controls against...');
  const holder = Keypair.random();
  const fb = await fundViaFriendbot(holder.publicKey());
  if (!fb.ok) throw new Error(`friendbot failed: ${fb.status}`);
  const holderScVal = Address.fromString(holder.publicKey()).toScVal();
  const providerScVal = Address.fromString(provider.publicKey()).toScVal();
  const operatorScVal = Address.fromString(env.operatorPublic).toScVal();

  await as(provider, d.contracts.registry, 'register_verified', providerScVal, holderScVal);
  const price = (await read(d.contracts.assetSale, 'price')) as bigint;
  await as(
    holder,
    d.contracts.assetSale,
    'buy',
    holderScVal,
    nativeToScVal(SHARES, { type: 'i128' }),
    nativeToScVal(price * SHARES, { type: 'i128' }),
  );
  await as(holder, d.contracts.rewards, 'settle', holderScVal);
  console.log(`  holder ${holder.publicKey()} holds ${SHARES} ${d.asset.symbol}`);

  const listOneShare = () =>
    as(
      holder,
      d.contracts.exchange,
      'add_order',
      holderScVal,
      nativeToScVal(1n, { type: 'i128' }),
      nativeToScVal(LIST_RATE_STROOPS, { type: 'i128' }),
    );

  console.log('\n1/3 Deployment-wide halt (operator -> compliance-registry.pause)');
  await withRestore(
    'the deployment-wide halt',
    'npm run admin -- resume',
    async () => {
      await as(operator, d.contracts.registry, 'pause', operatorScVal);
      if ((await read(d.contracts.registry, 'paused')) !== true) {
        throw new Error('pause did not take effect');
      }
      // One call against one contract, and every path that moves shares is
      // shut but `revoke_shares` - in contracts that contain no pause logic of
      // their own. Each of them asks the registry whether the address may
      // hold shares, and while the halt is on the answer is no for everybody.
      await mustFail(
        'buying from the primary sale',
        () =>
          as(
            holder,
            d.contracts.assetSale,
            'buy',
            holderScVal,
            nativeToScVal(1n, { type: 'i128' }),
            nativeToScVal(price, { type: 'i128' }),
          ),
        ERR.sale.NotWhitelisted,
      );
      await mustFail(
        'listing shares on the secondary market',
        listOneShare,
        ERR.exchange.NotWhitelisted,
      );
      // Lifting it is the cold key's job, not the hot one's.
      await asAdmin(d.contracts.registry, 'resume');
      if ((await read(d.contracts.registry, 'paused')) !== false) {
        throw new Error('resume did not lift the halt');
      }
      console.log('  released: the halt is lifted and the shares move again');
    },
    async () => {
      if ((await read(d.contracts.registry, 'paused')) === false) return;
      await asAdmin(d.contracts.registry, 'resume');
      if ((await read(d.contracts.registry, 'paused')) !== false) {
        throw new Error('the registry still reports paused after resume');
      }
      console.log('  the halt was still in force and has been lifted');
    },
  );

  console.log('\n2/3 Suspending one holder (provider -> compliance-registry.freeze)');
  await withRestore(
    `the suspension of ${holder.publicKey()}`,
    `the KYC provider calling compliance-registry.unfreeze for ${holder.publicKey()}`,
    async () => {
      // The freeze list reaches investors and stops there. Freezing the
      // exchange would lock every seller's escrow, and freezing the sale would
      // stop every purchase: a halt of the deployment by the KYC vendor's key.
      for (const [name, contractId] of [
        ['the exchange', d.contracts.exchange],
        ['the sale', d.contracts.assetSale],
      ] as const) {
        await mustFail(
          `the KYC provider freezing ${name}`,
          () =>
            as(
              provider,
              d.contracts.registry,
              'freeze',
              providerScVal,
              Address.fromString(contractId).toScVal(),
            ),
          ERR.registry.ProtocolContract,
        );
      }

      await as(provider, d.contracts.registry, 'freeze', providerScVal, holderScVal);
      await mustFail(
        'a suspended holder listing their shares',
        listOneShare,
        ERR.exchange.NotWhitelisted,
      );
      // Rent keeps accruing throughout: a suspension withholds money, it does
      // not confiscate it. The round below lands while the holder is frozen.
      await as(
        operator,
        d.contracts.rewards,
        'deposit',
        operatorScVal,
        nativeToScVal(ROUND_STROOPS, { type: 'i128' }),
      );
      const accruedWhileFrozen = (await read(
        d.contracts.rewards,
        'claimable',
        holderScVal,
      )) as bigint;
      console.log(`  accrued while suspended: ${formatXlm(accruedWhileFrozen)} XLM`);
      if (accruedWhileFrozen <= 0n) throw new Error('a suspended holder stopped accruing rent');
      await mustFail(
        'a suspended holder claiming it',
        () => as(holder, d.contracts.rewards, 'claim', holderScVal),
        ERR.rewards.HolderFrozen,
      );

      await as(provider, d.contracts.registry, 'unfreeze', providerScVal, holderScVal);
      await as(holder, d.contracts.rewards, 'claim', holderScVal);
      const claimed = (await read(d.contracts.rewards, 'claimed', holderScVal)) as bigint;
      console.log(
        `  released: claimed ${formatXlm(claimed)} XLM, including everything earned while blocked`,
      );
      if (claimed < accruedWhileFrozen) throw new Error('rent earned under suspension was lost');
    },
    async () => {
      if ((await read(d.contracts.registry, 'frozen', holderScVal)) !== true) return;
      await as(provider, d.contracts.registry, 'unfreeze', providerScVal, holderScVal);
      console.log('  the holder was still suspended and has been released');
    },
  );

  console.log('\n3/3 Forced revocation (admin -> share-token.revoke_shares)');
  const treasuryScVal = Address.fromString(treasury).toScVal();
  const custodyBalance = async () =>
    (await read(d.contracts.shareToken, 'balance', treasuryScVal)) as bigint;
  const before = await custodyBalance();

  await withRestore(
    'the sale inventory',
    `the treasury transferring ${SHARES} ${d.asset.symbol} back to ${d.contracts.assetSale}`,
    async () => {
      // The holder never signs. Their eligibility is withdrawn first, which is
      // what makes every ordinary path out of their address unusable - and the
      // reason this entrypoint skips the registry check.
      await as(provider, d.contracts.registry, 'revoke', providerScVal, holderScVal);
      const revoked = await asAdmin(d.contracts.shareToken, 'revoke_shares', [
        holderScVal,
        nativeToScVal(SHARES, { type: 'i128' }),
      ]);
      const left = (await read(d.contracts.shareToken, 'balance', holderScVal)) as bigint;
      if (left !== 0n) throw new Error(`revocation left ${left} shares behind`);
      if ((await custodyBalance()) - before !== SHARES) {
        throw new Error('shares did not land in the treasury');
      }
      console.log(`  ${SHARES} ${d.asset.symbol} moved to custody without the holder signing`);
      console.log(`  destination is fixed at deployment: ${treasury}`);
      console.log(`  ${txLink(revoked.hash)}`);
    },
    // Put the inventory back, so running the drill does not quietly shrink the
    // number of shares the demo has left to sell. Measured, not assumed:
    // whatever custody holds beyond what it held before the revocation is what
    // goes back, so this is a no-op when nothing moved and when it has
    // already run. A transfer that fails here fails the drill through
    // `withRestore`, loudly, like every other restore.
    async () => {
      const surplus = (await custodyBalance()) - before;
      if (surplus <= 0n) return;
      const owed = surplus < SHARES ? surplus : SHARES;
      await as(
        custody,
        d.contracts.shareToken,
        'transfer',
        treasuryScVal,
        Address.fromString(d.contracts.assetSale).toScVal(),
        nativeToScVal(owed, { type: 'i128' }),
      );
      console.log('  inventory restored: the confiscated shares are back in the sale contract');
    },
  );

  console.log('\nCOMPLIANCE DRILL OK: halt, suspension and revocation all bind and all release');
  fees.print();
}

// Run only as a script: the tests import custodyFor from here.
if (process.argv[1]?.endsWith('compliance-drill.ts')) runScript(main);
