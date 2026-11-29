/**
 * Turn the admin account into a real 2-of-3 multisig, and make sure every
 * other key the deployment needs exists and is funded.
 *
 * This is Stellar account multisig, not a contract that imitates one. The
 * admin of all five contracts is an ordinary `G…` account whose signer list
 * and thresholds the network enforces on every transaction it sources. No
 * Gnosis-Safe-equivalent to deploy, no extra contract to audit, and the
 * signers are visible on any explorer.
 *
 *   npm run setup-multisig
 *
 * Idempotent: run it again and it reports the account is already configured
 * rather than reconfiguring it.
 *
 * Every change lands in ONE transaction on purpose. Adding the signers first
 * and raising the thresholds afterwards leaves a window where the account is
 * half-configured, and the second transaction failing there would leave it
 * either single-signature or bricked.
 *
 * Keys missing from `.env` are generated and written back to it - blank and
 * the template's `S...` / `G...` placeholders count as missing, so a copy of
 * `.env.example` is a valid starting point. Only the `G…` addresses are
 * printed: a secret on stdout ends up in terminal scrollback and in any screen
 * recording of the demo.
 */
import { existsSync, readFileSync } from 'node:fs';
import {
  Horizon,
  Keypair,
  NotFoundError,
  Operation,
  TransactionBuilder,
} from '@stellar/stellar-sdk';
import {
  ADMIN_QUORUM,
  ADMIN_SIGNER_COUNT,
  accountLink,
  ENV_FILE,
  envValue,
  errorMessage,
  fundViaFriendbot,
  keypairFrom,
  loadDotenv,
  network,
  publicKeyFrom,
  runScript,
  txLink,
  upsertEnvText,
  writeFileAtomic,
} from './lib.ts';

/** Enough for fees on the admin's own transactions; friendbot gives 10 000. */
const BASE_FEE_MULTIPLIER = 100;

/**
 * Changing the signer set needs every key, while spending needs two of them.
 *
 * Losing one key therefore freezes the signer list - and does not freeze the
 * asset, because two of three still authorize `transfer_admin`. Migrating to a
 * fresh multisig account is the recovery path, which is exactly what the
 * two-step handover exists for.
 */
const THRESHOLDS = { low: ADMIN_QUORUM, med: ADMIN_QUORUM, high: ADMIN_SIGNER_COUNT };

interface Managed {
  name: string;
  keypair: Keypair;
  generated: boolean;
}

/**
 * Write variables into `.env` and into this process, so the rest of the run -
 * and `deploy`, when `redeploy` calls it next - sees what was just generated.
 * The file is created if it is not there: the first thing a new checkout runs
 * should not fail on a missing file it was about to fill in anyway.
 */
function saveToEnv(entries: [name: string, value: string][]): void {
  const text = existsSync(ENV_FILE) ? readFileSync(ENV_FILE, 'utf8') : '';
  writeFileAtomic(ENV_FILE, upsertEnvText(text, entries), 0o600);
  for (const [name, value] of entries) process.env[name] = value;
}

/**
 * Read a key from `.env`, or make one and write it back.
 *
 * The two variables are handled separately on purpose: a `.env` carried over
 * from an older layout can have the secret and not the public address, and
 * `loadEnv` needs both. Deriving the missing one and writing it back is
 * cheaper than a confusing "Missing ADMIN_PUBLIC" three commands later.
 */
function ensureKey(secretVar: string, publicVar?: string): Managed {
  if (envValue(process.env, secretVar)) {
    // Throws naming the variable if the seed is malformed, rather than the
    // SDK's "invalid encoded string", which names nothing.
    const keypair = keypairFrom(process.env, secretVar);
    if (publicVar && !envValue(process.env, publicVar)) {
      saveToEnv([[publicVar, keypair.publicKey()]]);
    } else if (publicVar && publicKeyFrom(process.env, publicVar) !== keypair.publicKey()) {
      // Not repaired silently: one of the two is wrong, and only the person
      // who wrote them knows which. Overwriting the address could re-point a
      // role at a key they did not mean to use.
      throw new Error(`${publicVar} is not the address of ${secretVar}`);
    }
    return { name: secretVar, keypair, generated: false };
  }
  const keypair = Keypair.random();
  const entries: [string, string][] = [[secretVar, keypair.secret()]];
  if (publicVar) entries.push([publicVar, keypair.publicKey()]);
  saveToEnv(entries);
  return { name: secretVar, keypair, generated: true };
}

/**
 * Horizon saying the account does not exist: a 404, and nothing else.
 *
 * A rate limit, an outage or a refused connection says nothing about the
 * account, and reading one as "unfunded" sends friendbot after an account that
 * may well exist - which friendbot refuses, burying the actual Horizon error
 * under a friendbot one.
 */
export function isMissingAccount(e: unknown): boolean {
  if (e instanceof NotFoundError) return true;
  const response =
    typeof e === 'object' && e !== null ? (e as { response?: unknown }).response : null;
  return (
    typeof response === 'object' &&
    response !== null &&
    (response as { status?: unknown }).status === 404
  );
}

async function ensureFunded(horizon: Horizon.Server, publicKey: string): Promise<boolean> {
  try {
    await horizon.loadAccount(publicKey);
    return false;
  } catch (e) {
    if (!isMissingAccount(e)) {
      throw new Error(`Horizon could not load ${publicKey}: ${errorMessage(e)}`, { cause: e });
    }
    const res = await fundViaFriendbot(publicKey);
    if (!res.ok) throw new Error(`friendbot could not fund ${publicKey}: ${res.status}`);
    return true;
  }
}

export async function runSetupMultisig(): Promise<void> {
  loadDotenv();

  const { horizonUrl, passphrase } = network();
  const horizon = new Horizon.Server(horizonUrl, { allowHttp: horizonUrl.startsWith('http://') });

  // Decided before anything is generated: is this a `.env` nobody has
  // deployed from yet?
  const freshEnv = !envValue(process.env, 'DEPLOYER_SECRET');

  const deployer = ensureKey('DEPLOYER_SECRET', 'DEPLOYER_PUBLIC');
  const admin = ensureKey('ADMIN_SECRET', 'ADMIN_PUBLIC');
  const signers = Array.from({ length: ADMIN_SIGNER_COUNT }, (_, i) =>
    ensureKey(`ADMIN_SIGNER_${i + 1}_SECRET`),
  );
  const operator = ensureKey('OPERATOR_SECRET', 'OPERATOR_PUBLIC');
  const treasury = ensureKey('TREASURY_SECRET', 'TREASURY_PUBLIC');
  // The KYC provider is the one role with a documented fallback: left unset,
  // the deployer holds it. A deployment made that way has the DEPLOYER's
  // address in its registry, so generating a provider key into an existing
  // `.env` would make every later script sign with a key the registry has
  // never heard of. A separate provider is therefore generated only alongside
  // a brand-new deployer, where there is no deployment for it to contradict;
  // a provider key that is already configured is funded and otherwise left
  // exactly as it was written.
  const provider: Managed | null = freshEnv
    ? ensureKey('KYC_PROVIDER_SECRET', 'KYC_PROVIDER_PUBLIC')
    : envValue(process.env, 'KYC_PROVIDER_SECRET')
      ? {
          name: 'KYC_PROVIDER_SECRET',
          keypair: keypairFrom(process.env, 'KYC_PROVIDER_SECRET'),
          generated: false,
        }
      : null;

  const accounts: [role: string, key: Managed][] = [
    ['deployer', deployer],
    ['admin', admin],
    ['operator', operator],
    ['treasury', treasury],
  ];
  if (provider) accounts.push(['kyc provider', provider]);

  const generated = [...accounts.map(([, key]) => key), ...signers].filter((k) => k.generated);
  if (generated.length > 0) {
    console.log(`Generated ${generated.length} key(s) and wrote them to .env (gitignored):`);
    for (const k of generated)
      console.log(`  ${k.name.replace('_SECRET', '')} ${k.keypair.publicKey()}`);
  }

  console.log('\nFunding accounts...');
  for (const [role, key] of accounts) {
    const address = key.keypair.publicKey();
    const fresh = await ensureFunded(horizon, address);
    console.log(`  ${role.padEnd(13)}${address}${fresh ? ' (funded)' : ' (already exists)'}`);
  }
  const adminAddress = admin.keypair.publicKey();
  // The signers never source a transaction of their own - they only add
  // signatures to the admin account's - so they need no balance and no
  // account. That is the point of account-level multisig: three keys, one
  // funded account.

  const account = await horizon.loadAccount(adminAddress);
  const alreadyThere = signers.filter((s) =>
    account.signers.some((on) => on.key === s.keypair.publicKey() && on.weight > 0),
  ).length;
  const masterWeight = account.signers.find((s) => s.key === adminAddress)?.weight ?? 0;

  if (alreadyThere === ADMIN_SIGNER_COUNT && masterWeight === 0) {
    console.log(`\nAlready a ${ADMIN_QUORUM}-of-${ADMIN_SIGNER_COUNT} multisig, nothing to do.`);
    report(account);
    return;
  }
  if (masterWeight === 0) {
    throw new Error(
      'The master key of the admin account has weight 0 but the signer list does not match ' +
        '.env. This account can no longer be reconfigured by this script — point ADMIN_SECRET ' +
        'at a fresh account and re-run, then hand the contracts over with transfer_admin.',
    );
  }

  console.log(`\nMaking it ${ADMIN_QUORUM}-of-${ADMIN_SIGNER_COUNT}, in one transaction...`);
  const builder = new TransactionBuilder(account, {
    fee: (BASE_FEE_MULTIPLIER * 100).toString(),
    networkPassphrase: passphrase,
  });
  for (const s of signers) {
    builder.addOperation(
      Operation.setOptions({ signer: { ed25519PublicKey: s.keypair.publicKey(), weight: 1 } }),
    );
  }
  // Last, and in the same transaction: the signature on this envelope was
  // checked against the account as it was BEFORE any of these operations, so
  // the master key can still sign away its own weight.
  builder.addOperation(
    Operation.setOptions({
      masterWeight: 0,
      lowThreshold: THRESHOLDS.low,
      medThreshold: THRESHOLDS.med,
      highThreshold: THRESHOLDS.high,
    }),
  );

  const tx = builder.setTimeout(60).build();
  tx.sign(admin.keypair);
  const result = await horizon.submitTransaction(tx);
  console.log(`  ${txLink(result.hash)}`);

  report(await horizon.loadAccount(adminAddress));
}

function report(account: Horizon.AccountResponse): void {
  console.log('\nAdmin account, as the network now sees it');
  console.log(`  ${accountLink(account.accountId())}`);
  console.log(
    `  thresholds  low ${account.thresholds.low_threshold} / med ${account.thresholds.med_threshold} / high ${account.thresholds.high_threshold}`,
  );
  for (const s of account.signers) {
    const role = s.key === account.accountId() ? 'master' : 'signer';
    console.log(`  ${role.padEnd(11)}${s.key}  weight ${s.weight}`);
  }
  console.log(
    `\nAny ${ADMIN_QUORUM} of the ${ADMIN_SIGNER_COUNT} signers can now authorize an admin call; one cannot.`,
  );
  console.log('Next: npm run deploy');
}

if (process.argv[1]?.endsWith('setup-multisig.ts')) {
  // Horizon puts the reason a submission was refused - the result codes - in
  // the response body rather than the message, so those are printed too. Only
  // the codes: the rest of that body is the signed envelope, base64.
  runScript(runSetupMultisig, (e) => {
    const extras = (e as { response?: { data?: { extras?: { result_codes?: unknown } } } })
      ?.response?.data?.extras;
    if (extras?.result_codes) console.error(JSON.stringify(extras.result_codes, null, 2));
  });
}
