import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Keypair, Networks, nativeToScVal, StrKey, xdr } from '@stellar/stellar-sdk';
import dotenv from 'dotenv';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const CONTRACTS_DIR = join(ROOT, 'contracts');
export const WASM_DIR = join(CONTRACTS_DIR, 'target', 'wasm32v1-none', 'release');
export const ENV_FILE = join(ROOT, '.env');

/** Where a variable is read from: `process.env` in the scripts, a plain object in the tests. */
export type EnvSource = Readonly<Record<string, string | undefined>>;

/** Which network the scripts talk to, and where its record of deployed contracts lives. */
export interface Network {
  /** Label recorded in the deployment file, and that file's name. */
  name: string;
  rpcUrl: string;
  passphrase: string;
  horizonUrl: string;
  friendbotUrl: string;
  /** Base URL of a block explorer for this network; links are built on it. */
  explorerUrl: string;
}

/** The public demo, and what every script uses when nothing says otherwise. */
export const TESTNET: Network = {
  name: 'testnet',
  rpcUrl: 'https://soroban-testnet.stellar.org',
  passphrase: Networks.TESTNET,
  horizonUrl: 'https://horizon-testnet.stellar.org',
  friendbotUrl: 'https://friendbot.stellar.org',
  explorerUrl: 'https://stellar.expert/explorer/testnet',
};

/**
 * The network, from the environment, with testnet as the default.
 *
 *   STELLAR_NETWORK             label, and the name of deployments/<label>.json
 *   STELLAR_RPC_URL             Soroban RPC endpoint
 *   STELLAR_NETWORK_PASSPHRASE  what transactions are signed for
 *   STELLAR_HORIZON_URL         only `setup-multisig` uses Horizon
 *   STELLAR_FRIENDBOT_URL
 *   STELLAR_EXPLORER_URL
 *
 * The first three are the names stellar-cli reads for the same settings, so
 * the CLI steps and the SDK steps of one run cannot be pointed at two
 * different networks.
 *
 * Three combinations are refused rather than guessed at. An RPC URL without a
 * passphrase (or the reverse) signs for one network and submits to another,
 * which surfaces as `txBadAuth` on a transaction that was signed correctly. A
 * non-testnet passphrase under the label `testnet` would overwrite the public
 * demo's record with the addresses of a local sandbox. And the public network
 * is refused outright: these scripts fund accounts from friendbot and keep
 * every key in one file, which is a demo's set-up and not a production one.
 */
export function networkFrom(source: EnvSource): Network {
  const read = (name: string): string | undefined => source[name]?.trim() || undefined;
  const rpcUrl = read('STELLAR_RPC_URL');
  const passphrase = read('STELLAR_NETWORK_PASSPHRASE');
  if (Boolean(rpcUrl) !== Boolean(passphrase)) {
    throw new Error(
      'STELLAR_RPC_URL and STELLAR_NETWORK_PASSPHRASE have to be set together, or not at all',
    );
  }
  const name = read('STELLAR_NETWORK') ?? TESTNET.name;
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) {
    throw new Error('STELLAR_NETWORK has to be a short lower-case label such as "local"');
  }
  if (passphrase === Networks.PUBLIC) {
    throw new Error(
      'STELLAR_NETWORK_PASSPHRASE is the public network. These scripts are testnet tooling - ' +
        'friendbot funding, every key in one .env - and refuse to run against mainnet',
    );
  }
  if (passphrase && passphrase !== TESTNET.passphrase && name === TESTNET.name) {
    throw new Error(
      'STELLAR_NETWORK_PASSPHRASE is not testnet, so STELLAR_NETWORK has to name the network ' +
        '(for example "local") - otherwise deployments/testnet.json would be overwritten',
    );
  }
  for (const variable of [
    'STELLAR_RPC_URL',
    'STELLAR_HORIZON_URL',
    'STELLAR_FRIENDBOT_URL',
    'STELLAR_EXPLORER_URL',
  ]) {
    const value = read(variable);
    if (value && !(/^https?:\/\//.test(value) && URL.canParse(value))) {
      throw new Error(`${variable} is not an http(s) URL`);
    }
  }
  return {
    name,
    rpcUrl: rpcUrl ?? TESTNET.rpcUrl,
    passphrase: passphrase ?? TESTNET.passphrase,
    horizonUrl: read('STELLAR_HORIZON_URL') ?? TESTNET.horizonUrl,
    friendbotUrl: read('STELLAR_FRIENDBOT_URL') ?? TESTNET.friendbotUrl,
    explorerUrl: (read('STELLAR_EXPLORER_URL') ?? TESTNET.explorerUrl).replace(/\/+$/, ''),
  };
}

let cachedNetwork: Network | undefined;

/** The network this run is against. Reads `.env` on first use. */
export function network(): Network {
  if (!cachedNetwork) {
    loadDotenv();
    cachedNetwork = networkFrom(process.env);
  }
  return cachedNetwork;
}

/** The record of what is deployed on the current network. */
export function deploymentsFile(): string {
  return join(ROOT, 'deployments', `${network().name}.json`);
}

export const txLink = (hash: string): string => `${network().explorerUrl}/tx/${hash}`;
export const contractLink = (id: string): string => `${network().explorerUrl}/contract/${id}`;
export const accountLink = (address: string): string =>
  `${network().explorerUrl}/account/${address}`;

/**
 * What went wrong, as one line of text.
 *
 * Not everything thrown here is an `Error`: the SDK rejects with the bare
 * JSON-RPC error object (`{ code, message }`) when the RPC server answers with
 * one, and printing that directly gives `[object Object]` or a dump.
 */
export function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof e === 'object' && e !== null && 'message' in e) {
    const { code, message } = e as { code?: unknown; message?: unknown };
    return typeof code === 'number' ? `${String(message)} (RPC error ${code})` : String(message);
  }
  return String(e);
}

/**
 * Run a script's `main`. On failure, print what went wrong and exit with 1.
 *
 * The message only, the same way in every script: a stack trace tells the
 * person running a deploy nothing they can act on, and an object printed whole
 * can carry a transaction envelope or a CLI command line. Seeds are masked once
 * more on the way out, whatever produced the text. `afterFailure` prints
 * anything a script has to add, such as what was already done.
 */
export function runScript(main: () => Promise<void>, afterFailure?: (e: unknown) => void): void {
  main().catch((e: unknown) => {
    console.error(maskSeeds(errorMessage(e)));
    afterFailure?.(e);
    process.exit(1);
  });
}

export interface RetryOptions {
  /** Total tries, the first included. */
  attempts?: number;
  /** Wait before the second try; doubles after each one. */
  baseDelayMs?: number;
  /** Give up on one try after this long. Unset: wait for it indefinitely. */
  timeoutMs?: number;
  /** Is this failure worth another try? Default: every failure is. */
  retryable?: (e: unknown) => boolean;
  /** Injected by the tests, so they do not actually wait. */
  sleep?: (ms: number) => Promise<void>;
}

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * Run something that talks to the network, with a bounded number of retries.
 *
 * Bounded in both directions: a fixed number of tries with a doubling pause
 * between them, and an optional ceiling on each try, so neither a dead
 * endpoint nor a hung connection can hold a script open. Only for calls that
 * are safe to repeat - reads, and submissions the network deduplicates.
 */
export async function withRetry<T>(
  label: string,
  run: () => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  const { attempts = 4, baseDelayMs = 1000, timeoutMs, retryable = () => true } = options;
  const pause = options.sleep ?? sleep;
  for (let attempt = 1; ; attempt++) {
    try {
      return await (timeoutMs === undefined ? run() : withTimeout(label, run(), timeoutMs));
    } catch (e) {
      if (!retryable(e)) throw e;
      if (attempt >= attempts) {
        throw new Error(`${label} failed after ${attempts} attempts: ${errorMessage(e)}`, {
          cause: e,
        });
      }
      await pause(baseDelayMs * 2 ** (attempt - 1));
    }
  }
}

/** Reject if a promise has not settled in time. The timer never outlives the promise. */
export async function withTimeout<T>(label: string, promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms} ms`)), ms);
  });
  try {
    return await Promise.race([promise, expired]);
  } finally {
    clearTimeout(timer);
  }
}

/** How long one HTTP request to friendbot or an RPC endpoint may take. */
export const REQUEST_TIMEOUT_MS = 30_000;

/** Stroops in one XLM: the native asset has seven decimal places. */
export const STROOPS_PER_XLM = 10_000_000n;

/**
 * The most stroops any amount on the network can be: balances are signed
 * 64-bit integers. Anything larger typed on a command line is a typo.
 */
const MAX_STROOPS = 2n ** 63n - 1n;

/** A stroop amount as XLM, exactly and with all seven decimals: `1234500000n` -> `123.4500000`. */
export function formatXlm(stroops: bigint): string {
  const sign = stroops < 0n ? '-' : '';
  const magnitude = stroops < 0n ? -stroops : stroops;
  const fraction = (magnitude % STROOPS_PER_XLM).toString().padStart(7, '0');
  return `${sign}${magnitude / STROOPS_PER_XLM}.${fraction}`;
}

/**
 * An amount of XLM typed on the command line, in stroops.
 *
 * Checked before anything is converted: `BigInt('12,5')` throws a SyntaxError
 * that names neither the argument nor what it should have looked like, and
 * `Number` would round. Only plain decimals with at most seven places, above
 * zero, are accepted.
 */
export function parseXlm(what: string, raw: string | undefined): bigint {
  const text = raw?.trim() ?? '';
  const match = /^(\d+)(?:\.(\d{1,7}))?$/.exec(text);
  if (!match) {
    throw new Error(`${what} needs an amount in XLM, such as 25 or 0.5, got "${text}"`);
  }
  const [, whole = '0', fraction = ''] = match;
  const stroops = BigInt(whole) * STROOPS_PER_XLM + BigInt(fraction.padEnd(7, '0'));
  if (stroops <= 0n) throw new Error(`${what} needs an amount above zero, got "${text}"`);
  if (stroops > MAX_STROOPS) throw new Error(`${what} is more XLM than can exist, got "${text}"`);
  return stroops;
}

/** A whole number from the command line, checked against an inclusive range. */
export function parseCount(what: string, raw: string, min: bigint, max: bigint): bigint {
  const text = raw.trim();
  if (!/^\d+$/.test(text)) throw new Error(`${what} needs a whole number, got "${text}"`);
  const count = BigInt(text);
  if (count < min || count > max) {
    throw new Error(`${what} has to be between ${min} and ${max}, got ${count}`);
  }
  return count;
}
// Demo asset (fictional - see README compliance disclaimer)
export const ASSET_NAME = 'Sabai Lagoon Residence No. 1';
export const ASSET_SYMBOL = 'SLR1';
/** 100 XLM per share, in stroops (1 XLM = 10^7). */
export const SHARE_PRICE_STROOPS = 1_000_000_000n;
/**
 * Total shares of the asset. Also the token's hard supply cap and the number
 * rewards-distributor divides income by; those three have to be one number or
 * the distributor can promise more rent than it holds.
 */
export const TOTAL_SHARES = 1000n;
/** First reward round, deposited once demo holders exist. */
export const REWARD_ROUND_STROOPS = 500_000_000n;
/**
 * The issuer buys shares back 5% below the primary price (500 bps).
 * Not cosmetic: at par, anyone could buy and sell in a loop and move the whole
 * buyback pool into the treasury for the cost of fees.
 */
export const BUYBACK_DISCOUNT_BPS = 500;
/**
 * The platform's cut of a primary sale: 200 bps = 2%. The buyer pays the
 * advertised price either way; this decides how much of it reaches the
 * issuer's treasury and how much the platform's fee account.
 */
export const SALE_COMMISSION_BPS = 200;
/**
 * Shares moved from custody into the sale contract. The whole issuance here,
 * because this asset is offered in full - a partial first tranche is this
 * number, not a code change, and the rest stays in the treasury.
 */
export const SALE_TRANCHE = TOTAL_SHARES;

/**
 * The four documents the register anchors: the constitutional bundle of the
 * per-asset company - articles, operating agreement, subscription agreement,
 * risk factors.
 *
 * The bundle, not the whole pack. What the hash has to pin down is the text an
 * investor is asked to sign, so that a version quietly edited after they signed
 * no longer matches the ledger. The framework license, the platform terms and
 * the operating policy govern other parties and change on their own schedule;
 * anchoring them would make every unrelated edit look like an amendment of the
 * investor's own agreement.
 */
export const TERMS_BUNDLE = [
  'docs/legal/03-ARTICLES-OF-ORGANIZATION.md',
  'docs/legal/04-OPERATING-AGREEMENT.md',
  'docs/legal/05-SUBSCRIPTION-AGREEMENT.md',
  'docs/legal/06-RISK-FACTORS.md',
];

/**
 * The legal wrapper recorded on the share token.
 *
 * The structure is the one the legal pack describes: a Wyoming DAO LLC per
 * asset, holding the property through whatever vehicle its situs requires. The
 * entity is a specimen and the contract says so in a field rather than only in
 * a README - `is_real_asset` is false, on-chain, where a wallet can read it.
 *
 * The hash is of the bundle above, computed at deploy time from the files in
 * this repository, so a reader reproduces it with one shell command rather than
 * taking a number on trust.
 */
export const ASSET_TERMS = {
  issuer: 'Asset DAO LLC (Wyoming DAO LLC, specimen - not incorporated)',
  jurisdiction: 'Wyoming, USA - company; Thailand - asset situs. No offering is being made',
  docPaths: TERMS_BUNDLE.map((p) => join(ROOT, p)),
  uri: 'https://github.com/sabaiprotocol/sabai-stellar/tree/main/docs/legal',
  isRealAsset: false,
};

// Secondary market (asset-exchange) configuration.
/** Platform commission on every fill: 200 bps = 2%. */
export const EXCHANGE_COMMISSION_BPS = 200;
/** Allowed listing price band: 50-200 XLM per share. */
export const EXCHANGE_MIN_RATE_STROOPS = 500_000_000n;
export const EXCHANGE_MAX_RATE_STROOPS = 2_000_000_000n;

/**
 * Signatures the admin account needs, out of its three signers.
 *
 * Also its medium threshold on-chain, which is what actually enforces this -
 * these constants only describe the account so the scripts know how many keys
 * to sign with. `npm run setup-multisig` is what sets the account up, and
 * `npm run governance-drill` proves one signature is refused.
 */
export const ADMIN_QUORUM = 2;
export const ADMIN_SIGNER_COUNT = 3;

export interface Env {
  deployerSecret: string;
  deployerPublic: string;
  /**
   * The 2-of-3 multisig account that is the admin of all five contracts. It
   * never signs with a single key: see `adminSignerSecrets`.
   */
  adminPublic: string;
  /**
   * Master key of that account. Its weight is set to zero by
   * `setup-multisig`, so after setup it can create nothing and authorize
   * nothing - it is kept only so the account can be rebuilt from scratch on a
   * testnet reset.
   */
  adminSecret: string;
  /** The three keys listed as signers. Any two of them make a quorum. */
  adminSignerSecrets: string[];
  /**
   * Hot key for the day-to-day switches: halt, open and close the markets,
   * distribute a rent round. Cannot move shares, reprice, or promote itself.
   * This is the key the admin panel expects in Freighter.
   */
  operatorSecret: string;
  operatorPublic: string;
  treasuryPublic: string;
  /**
   * Custody signs for itself. The issuance is minted here, and moving a
   * tranche into the sale contract is a second, deliberate transaction that
   * the deployer key cannot make on its own.
   */
  treasurySecret: string;
  /** Address allowed to admit investors; falls back to the deployer. */
  kycProviderPublic: string;
  /** Set only when the provider is a separate key from the deployer. */
  kycProviderSecret: string | null;
}

/**
 * `S...` and `G...`, the way a template spells "put a key here".
 *
 * An earlier `.env.example` shipped exactly these as values, and they are
 * truthy: a copied template looked configured, and the first script to read it
 * died inside the SDK's base32 decoder with "invalid encoded string" and no
 * word about which of eleven variables it was reading.
 */
const PLACEHOLDER = /^[SG](\.{3}|…)$/;

/** A variable's value, or `undefined` when it is unset, blank or a template placeholder. */
export function envValue(source: EnvSource, name: string): string | undefined {
  const value = source[name]?.trim();
  return value && !PLACEHOLDER.test(value) ? value : undefined;
}

/**
 * A secret seed from a named variable.
 *
 * The messages name the VARIABLE and never the value. A malformed secret is
 * still most of a secret, and this text ends up in a terminal, a CI log or a
 * screen recording.
 */
export function keypairFrom(source: EnvSource, name: string): Keypair {
  const value = envValue(source, name);
  if (!value) throw new Error(`${name} is not set`);
  let keypair: Keypair;
  try {
    keypair = Keypair.fromSecret(value);
  } catch {
    throw new Error(`${name} is not a valid Stellar secret seed (56 characters, starting with S)`);
  }
  // From here on this exact value is masked wherever it shows up in output.
  loadedSecrets.add(value);
  return keypair;
}

/** A `G…` address from a named variable. Same rule: the variable, not the value. */
export function publicKeyFrom(source: EnvSource, name: string): string {
  const value = envValue(source, name);
  if (!value) throw new Error(`${name} is not set`);
  if (!StrKey.isValidEd25519PublicKey(value)) {
    throw new Error(`${name} is not a valid Stellar address (56 characters, starting with G)`);
  }
  return value;
}

/**
 * Everything the scripts read from the environment, checked in one pass.
 *
 * Every problem is collected before anything is thrown, so a half-filled
 * `.env` is fixed in one round rather than one variable per run. A secret and
 * the address written next to it are also checked against each other: a pair
 * that disagrees deploys contracts whose roles point at an account nobody here
 * can sign for, and the first sign of it is a refused transaction much later.
 */
export function envFrom(source: EnvSource): Env {
  const problems: string[] = [];
  const attempt = <T>(read: () => T): T | undefined => {
    try {
      return read();
    } catch (e) {
      problems.push(e instanceof Error ? e.message : String(e));
      return undefined;
    }
  };
  /** A secret, and the address that has to be the one it derives. */
  const pair = (secretVar: string, publicVar: string): { secret: string; publicKey: string } => {
    const keypair = attempt(() => keypairFrom(source, secretVar));
    const publicKey = attempt(() => publicKeyFrom(source, publicVar));
    if (keypair && publicKey && keypair.publicKey() !== publicKey) {
      problems.push(`${publicVar} is not the address of ${secretVar}`);
    }
    return { secret: keypair?.secret() ?? '', publicKey: publicKey ?? '' };
  };

  const deployer = pair('DEPLOYER_SECRET', 'DEPLOYER_PUBLIC');
  const admin = pair('ADMIN_SECRET', 'ADMIN_PUBLIC');
  const operator = pair('OPERATOR_SECRET', 'OPERATOR_PUBLIC');
  const treasury = pair('TREASURY_SECRET', 'TREASURY_PUBLIC');
  const adminSignerSecrets = Array.from(
    { length: ADMIN_SIGNER_COUNT },
    (_, i) => attempt(() => keypairFrom(source, `ADMIN_SIGNER_${i + 1}_SECRET`))?.secret() ?? '',
  );

  // The one optional role. With neither variable set the deployer holds it;
  // with either set, both are checked like any other pair.
  const kycProviderSecret = envValue(source, 'KYC_PROVIDER_SECRET')
    ? (attempt(() => keypairFrom(source, 'KYC_PROVIDER_SECRET'))?.secret() ?? null)
    : null;
  const kycProviderPublic = envValue(source, 'KYC_PROVIDER_PUBLIC')
    ? (attempt(() => publicKeyFrom(source, 'KYC_PROVIDER_PUBLIC')) ?? '')
    : deployer.publicKey;
  if (
    kycProviderSecret &&
    kycProviderPublic &&
    Keypair.fromSecret(kycProviderSecret).publicKey() !== kycProviderPublic
  ) {
    problems.push(
      envValue(source, 'KYC_PROVIDER_PUBLIC')
        ? 'KYC_PROVIDER_PUBLIC is not the address of KYC_PROVIDER_SECRET'
        : 'KYC_PROVIDER_SECRET is set without KYC_PROVIDER_PUBLIC, so the role would fall back ' +
            'to the deployer while the scripts sign with a different key - set both',
    );
  }

  if (problems.length > 0) {
    throw new Error(
      `.env is not usable (see .env.example, or run \`npm run setup-multisig\` to generate ` +
        `what is missing):\n${problems.map((p) => `  ${p}`).join('\n')}`,
    );
  }
  return {
    deployerSecret: deployer.secret,
    deployerPublic: deployer.publicKey,
    adminPublic: admin.publicKey,
    adminSecret: admin.secret,
    adminSignerSecrets,
    operatorSecret: operator.secret,
    operatorPublic: operator.publicKey,
    treasuryPublic: treasury.publicKey,
    treasurySecret: treasury.secret,
    kycProviderPublic,
    kycProviderSecret,
  };
}

/** Read `.env` into `process.env`. Variables already set in the shell win. */
export function loadDotenv(): void {
  dotenv.config({ path: ENV_FILE, quiet: true });
}

export function loadEnv(): Env {
  loadDotenv();
  const env = envFrom(process.env);
  if (env.kycProviderPublic === env.deployerPublic) {
    console.warn(
      'KYC_PROVIDER_PUBLIC is unset — the deployer will hold the provider role. ' +
        'Set a separate key so the role separation is visible on-chain.',
    );
  }
  return env;
}

/**
 * A quorum of admin signers: the first `ADMIN_QUORUM` of the three.
 *
 * Which two is arbitrary - the account weights them equally. Taking a slice
 * rather than all three is deliberate: signing with every key would still be
 * valid and would prove nothing, because the run would pass just as happily if
 * the thresholds were never set.
 */
export function adminQuorum(env: Env): Keypair[] {
  return env.adminSignerSecrets.slice(0, ADMIN_QUORUM).map((s) => Keypair.fromSecret(s));
}

/** One admin signer, which is on its own not enough to move anything. */
export function adminSingleSigner(env: Env): Keypair {
  return Keypair.fromSecret(env.adminSignerSecrets[0] as string);
}

export function operatorKeypair(env: Env): Keypair {
  return Keypair.fromSecret(env.operatorSecret);
}

/** What it takes to sign as the admin: the multisig account and a quorum of its signers. */
export interface AdminSigner {
  adminPublic: string;
  quorum: Keypair[];
}

/** The admin, from an environment that has already been checked in full. */
export function adminSigner(env: Env): AdminSigner {
  return { adminPublic: env.adminPublic, quorum: adminQuorum(env) };
}

/**
 * The admin account and a quorum of its signers, and nothing else.
 *
 * For `npm run admin`, which acts only as the admin: it needs ADMIN_PUBLIC and
 * the first ADMIN_QUORUM signer secrets, and a `.env` that holds just those
 * has to be enough. Every problem is reported at once, by variable name.
 */
export function adminSignerFrom(source: EnvSource): AdminSigner {
  const problems: string[] = [];
  let adminPublic = '';
  try {
    adminPublic = publicKeyFrom(source, 'ADMIN_PUBLIC');
  } catch (e) {
    problems.push(errorMessage(e));
  }
  const quorum: Keypair[] = [];
  for (let i = 1; i <= ADMIN_QUORUM; i++) {
    try {
      quorum.push(keypairFrom(source, `ADMIN_SIGNER_${i}_SECRET`));
    } catch (e) {
      problems.push(errorMessage(e));
    }
  }
  if (problems.length > 0) {
    throw new Error(`.env cannot sign as the admin:\n${problems.map((p) => `  ${p}`).join('\n')}`);
  }
  return { adminPublic, quorum };
}

/** `adminSignerFrom` over `.env`. */
export function loadAdmin(): AdminSigner {
  loadDotenv();
  return adminSignerFrom(process.env);
}

/**
 * One role's signing key, read on its own.
 *
 * For a script that acts as a single role. `loadEnv` checks every key of the
 * deployment, which is right for `deploy` and wrong for the monthly rent
 * payment: the machine that runs `deposit-round` should hold the operator key
 * and nothing else, and a `.env` with only that key in it has to be enough.
 *
 * When the matching address variable is set as well it has to be this key's
 * address - the same check `loadEnv` makes for every pair.
 */
export function roleKeypairFrom(source: EnvSource, secretVar: string, publicVar?: string): Keypair {
  const keypair = keypairFrom(source, secretVar);
  if (
    publicVar &&
    envValue(source, publicVar) &&
    publicKeyFrom(source, publicVar) !== keypair.publicKey()
  ) {
    throw new Error(`${publicVar} is not the address of ${secretVar}`);
  }
  return keypair;
}

/** `roleKeypairFrom` over `.env`. */
export function loadRoleKeypair(secretVar: string, publicVar?: string): Keypair {
  loadDotenv();
  return roleKeypairFrom(process.env, secretVar, publicVar);
}

/**
 * A signing key that a script can do without: `null` when the variable is
 * unset, and an error naming the variable when it is set and malformed - a
 * typo in a secret must not read as "not configured" and quietly skip the
 * step that needed it.
 */
export function optionalKeypair(name: string): Keypair | null {
  loadDotenv();
  return envValue(process.env, name) ? keypairFrom(process.env, name) : null;
}

/**
 * The KYC provider's signing key, when one is configured. Optional on purpose:
 * `smoke-buy` must stay runnable by a reviewer who has friendbot and nothing
 * else, and falls back to the self-serve `register` path without it.
 */
export function kycProviderKeypair(): Keypair | null {
  return optionalKeypair('KYC_PROVIDER_SECRET');
}

/** The custody key: holds the issuance and funds the sale with a tranche. */
export function treasuryKeypair(): Keypair | null {
  return optionalKeypair('TREASURY_SECRET');
}

/**
 * Set variables in the text of a `.env` file, and return the new text.
 *
 * A variable that is already there as a blank or a placeholder is filled in
 * where it stands, next to the comment that explains it; anything else is
 * appended. The LAST assignment of a name is the one edited, because that is
 * the one dotenv reads - filling in an earlier duplicate would write a key
 * that the next run does not see, and generate another.
 */
export function upsertEnvText(text: string, entries: [name: string, value: string][]): string {
  const lines = text.split('\n');
  const appended: string[] = [];
  for (const [name, value] of entries) {
    const assignment = new RegExp(`^\\s*(?:export\\s+)?${name}\\s*=`);
    let at = lines.length - 1;
    while (at >= 0 && !assignment.test(lines[at] as string)) at--;
    if (at >= 0) lines[at] = `${name}=${value}`;
    else appended.push(`${name}=${value}`);
  }
  if (appended.length === 0) return lines.join('\n');
  const body = lines.join('\n');
  return `${body}${body === '' || body.endsWith('\n') ? '' : '\n'}${appended.join('\n')}\n`;
}

/**
 * Where `writeFileAtomic` stages a file's new contents: beside it, so the
 * rename stays on one file system, under a dot-prefixed name ending in `.tmp`.
 *
 * The name is what `.gitignore` matches. Two of the files written this way
 * hold secrets - `.env` and the demo wallets' keys - and a process killed
 * between the write and the rename leaves this copy behind, where a plain
 * `git add .` would otherwise pick it up.
 */
export function atomicTempPath(path: string, pid: number = process.pid): string {
  const name = basename(path);
  return join(dirname(path), `${name.startsWith('.') ? '' : '.'}${name}.${pid}.tmp`);
}

/**
 * Replace a file's contents in one step: write beside it, then rename over it.
 *
 * A plain `writeFileSync` truncates first, so a crash or a full disk in the
 * middle leaves half a file - and the files written this way are the `.env`
 * holding every key and the record of what is deployed where.
 */
export function writeFileAtomic(path: string, text: string, mode?: number): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = atomicTempPath(path);
  try {
    writeFileSync(tmp, text, mode === undefined ? {} : { mode });
    renameSync(tmp, path);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}

/**
 * Every secret this process has read from its environment, exactly as read.
 *
 * The pattern below finds a seed by its shape, and a shape needs edges: a seed
 * glued to other base32 text - `..._SECRETSABC...`, or the tail of a longer
 * token - has none the pattern can see. The values themselves have no such
 * problem, so every secret that `keypairFrom` loads is also masked by value.
 */
const loadedSecrets = new Set<string>();

/**
 * A secret seed standing on its own: `S` and 55 more base32 characters, with
 * no base32 character directly before or after. Not `\b`, which treats `_` as
 * part of a word and so misses `NAME_SECRET_S...`-style text altogether.
 */
const SEED = /(?<![A-Z2-7])S[A-Z2-7]{55}(?![A-Z2-7])/g;

/** What a masked seed reads as. */
export const MASKED_SEED = 'S…(masked)';

/**
 * Replace every Stellar secret seed in a string with a placeholder: each
 * secret this process has loaded, wherever it appears, and anything else
 * shaped like a seed.
 */
export function maskSeeds(text: string, secrets: Iterable<string> = loadedSecrets): string {
  let masked = text;
  for (const secret of secrets) masked = masked.replaceAll(secret, MASKED_SEED);
  return masked.replace(SEED, MASKED_SEED);
}

export interface CliOptions {
  /** Do not echo the command line. */
  quiet?: boolean;
  cwd?: string;
  /**
   * The account that pays for and signs the command. Handed to the CLI in its
   * environment (`STELLAR_ACCOUNT`), never on its command line.
   */
  source?: Keypair;
}

/**
 * Run the stellar CLI with args. No shell, so spaces in args are safe.
 *
 * A signing key never goes on the command line. A process's argv can be read
 * by any user of the machine for as long as it runs (`ps`, /proc/<pid>/cmdline),
 * and when the child fails Node builds the Error message as `Command failed:
 * <file> <args joined>` - which every caller prints. So the key travels in
 * `STELLAR_ACCOUNT`, the variable the CLI reads for `--source-account`; a
 * process's environment is readable only by its owner.
 *
 * Output is still scrubbed, as a second line of defence: the CLI's own error
 * text and the message of a failed run are re-thrown with every seed masked.
 */
export function stellar(args: string[], opts: CliOptions = {}): string {
  if (!opts.quiet) {
    const signer = opts.source ? `   (signed by ${opts.source.publicKey()})` : '';
    console.log(`  $ stellar ${args.map((a) => maskSeeds(a)).join(' ')}${signer}`);
  }
  try {
    return execFileSync('stellar', args, {
      encoding: 'utf8',
      cwd: opts.cwd ?? ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: cliEnvironment(process.env, network(), opts.source),
    }).trim();
  } catch (e) {
    const err = e as { message?: string; stderr?: string | Buffer };
    const stderr = err.stderr ? maskSeeds(err.stderr.toString()) : '';
    throw new Error(
      `${maskSeeds(err.message ?? 'stellar CLI failed')}${stderr ? `\n${stderr}` : ''}`,
    );
  }
}

/**
 * The environment the CLI runs in: this process's, with the network spelled
 * out as an RPC URL and a passphrase, and with exactly one key in it.
 *
 * The CLI reads both network settings from these variables, and given both it
 * ignores any network NAME - so it is pointed at exactly the endpoint the SDK
 * half of the same script is using, rather than at whatever `testnet` happens
 * to mean in the CLI's own config on this machine. `STELLAR_NETWORK` is removed
 * for the same reason: here it is a label for the deployment file, and the CLI
 * would try to look it up as one of its configured networks.
 *
 * The keys `.env` put into this process (`*_SECRET`) are not passed on: the
 * CLI reads none of them. `STELLAR_ACCOUNT` is set to the one key the command
 * signs with, or removed - a value left in the shell must not sign anything
 * the script did not choose.
 */
export function cliEnvironment(
  base: EnvSource,
  net: Pick<Network, 'rpcUrl' | 'passphrase'>,
  source?: Keypair,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(base)) {
    if (!name.endsWith('_SECRET')) env[name] = value;
  }
  env.STELLAR_RPC_URL = net.rpcUrl;
  env.STELLAR_NETWORK_PASSPHRASE = net.passphrase;
  delete env.STELLAR_NETWORK;
  delete env.STELLAR_ACCOUNT;
  if (source) env.STELLAR_ACCOUNT = source.secret();
  return env;
}

/**
 * The testnet artifact set, built exactly as `npm run build:contracts` builds
 * it: every contract, then the registry once more with the `demo` feature,
 * which adds the self-service `register` that the public demo and `smoke-buy`
 * use. The second build replaces the first registry artifact, and that demo
 * registry is the one deployed to testnet and the one `verify-wasm` compares.
 *
 * `--locked` so a build fails rather than resolve dependencies other than the
 * ones in contracts/Cargo.lock. The commands run inside the Cargo workspace.
 */
export const CONTRACT_BUILDS: readonly (readonly string[])[] = [
  ['contract', 'build', '--locked'],
  ['contract', 'build', '--locked', '--package', 'compliance-registry', '--features', 'demo'],
];

export function buildContracts(): void {
  for (const args of CONTRACT_BUILDS) {
    stellar([...args], { quiet: true, cwd: CONTRACTS_DIR });
  }
}

/** Where the build puts a contract's artifact. */
export function wasmPath(file: string): string {
  return join(WASM_DIR, file);
}

/** The artifacts of a deployment that are not on disk, as repository-relative paths. */
export function missingArtifacts(): string[] {
  return CONTRACTS.filter(({ wasm }) => !existsSync(wasmPath(wasm))).map(({ wasm }) =>
    relative(ROOT, wasmPath(wasm)).replaceAll('\\', '/'),
  );
}

/**
 * sha256 of a built artifact - the same value the network stores as the
 * contract's wasm hash, so it can be compared against an explorer without
 * running anything locally.
 */
export function wasmHash(file: string): string {
  return sha256(wasmPath(file));
}

/**
 * sha256 of any file in the repository, hex.
 *
 * Used for the legal documents the share token points at, so the hash recorded
 * on-chain is one a reader can reproduce with `sha256sum` against files they
 * can see, rather than a number they have to take on trust.
 */
export function sha256(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/**
 * sha256 of several files, in the order given, hashed as one stream.
 *
 * Concatenation rather than a hash of hashes, because the point of the anchor
 * is that anyone can check it without this repository:
 *
 *   cat docs/legal/0[3-6]-*.md | sha256sum
 *
 * The repository normalizes text to LF (.gitattributes), so a fresh clone on
 * any platform hashes the same bytes.
 */
export function sha256Bundle(paths: string[]): string {
  const hash = createHash('sha256');
  for (const path of paths) hash.update(readFileSync(path));
  return hash.digest('hex');
}

/**
 * The `Terms` struct as the contract expects it: an ScMap keyed by the field
 * names in the Rust struct, and Soroban requires the keys in sorted order.
 *
 * Shared by `deploy` and `admin -- set-terms`, so a re-anchor after a document
 * amendment writes exactly the shape the deploy wrote.
 */
export function termsScVal(): xdr.ScVal {
  const field = (key: string, value: xdr.ScVal): xdr.ScMapEntry =>
    new xdr.ScMapEntry({ key: nativeToScVal(key, { type: 'symbol' }), val: value });
  return xdr.ScVal.scvMap([
    field('doc_hash', nativeToScVal(Buffer.from(sha256Bundle(ASSET_TERMS.docPaths), 'hex'))),
    field('is_real_asset', xdr.ScVal.scvBool(ASSET_TERMS.isRealAsset)),
    field('issuer', nativeToScVal(ASSET_TERMS.issuer, { type: 'string' })),
    field('jurisdiction', nativeToScVal(ASSET_TERMS.jurisdiction, { type: 'string' })),
    field('uri', nativeToScVal(ASSET_TERMS.uri, { type: 'string' })),
  ]);
}

/**
 * Ask friendbot to create and fund an account.
 *
 * The response is handed back whatever its status, because callers disagree
 * about what a refusal means - "already funded" is an error to one and the
 * expected answer to another. Only a request that got no answer at all is
 * retried here.
 */
export function fundViaFriendbot(publicKey: string): Promise<Response> {
  console.log(`  friendbot → ${publicKey}`);
  const url = `${network().friendbotUrl}?addr=${encodeURIComponent(publicKey)}`;
  return withRetry('friendbot', () =>
    fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) }),
  );
}

/**
 * The five contracts of a deployment, in the order they are deployed.
 *
 * One table for what used to be four: the key each has in the deployment
 * file, the name its crate goes by, the wasm artifact the build produces for
 * it and the directory its generated bindings live in.
 */
export const CONTRACTS = [
  {
    key: 'registry',
    name: 'compliance-registry',
    wasm: 'compliance_registry.wasm',
    bindings: 'registry',
  },
  { key: 'shareToken', name: 'share-token', wasm: 'share_token.wasm', bindings: 'share-token' },
  { key: 'assetSale', name: 'asset-sale', wasm: 'asset_sale.wasm', bindings: 'asset-sale' },
  { key: 'exchange', name: 'asset-exchange', wasm: 'asset_exchange.wasm', bindings: 'exchange' },
  {
    key: 'rewards',
    name: 'rewards-distributor',
    wasm: 'rewards_distributor.wasm',
    bindings: 'rewards',
  },
] as const;

export type Contract = (typeof CONTRACTS)[number];
export type ContractKey = Contract['key'];

/** The table entry for a contract key. */
export function contractFor(key: ContractKey): Contract {
  const contract = CONTRACTS.find((c) => c.key === key);
  if (!contract) throw new Error(`unknown contract ${key}`);
  return contract;
}

/** The npm name of a contract's generated bindings, under packages/bindings/<dir>. */
export function bindingsPackage(contract: Contract): string {
  return `@sabai/bindings-${contract.bindings}`;
}

export interface Deployment {
  network: string;
  protocolVersion: number;
  updatedAt: string;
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

/**
 * A deployment that has started and not finished.
 *
 * `deploy` creates five contracts and then sends over a dozen transactions to
 * configure them. This is written after every one of those, so a failure half
 * way leaves a record of what exists - and the next run continues from it
 * instead of deploying five more contracts and orphaning the first five.
 *
 * It lives under `pending` in the same file as the finished record, which is
 * left untouched until the new deployment is complete: everything that reads
 * the file keeps seeing one consistent set of contracts.
 */
export interface PendingDeployment {
  startedAt: string;
  contracts: Partial<Deployment['contracts']>;
  wasmHashes: Partial<Record<ContractKey, string>>;
  wasmCommits: Partial<Record<ContractKey, string>>;
  /** Keys of the steps that have completed. */
  done: string[];
}

type DeploymentFile = Partial<Deployment> & { pending?: PendingDeployment };

function readDeploymentFile(file: string): DeploymentFile {
  if (!existsSync(file)) return {};
  const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${file} does not contain a deployment record`);
  }
  return parsed as DeploymentFile;
}

function writeDeploymentFile(file: string, content: DeploymentFile): void {
  writeFileAtomic(file, `${JSON.stringify(content, null, 2)}\n`);
}

/** The finished deployment on the current network. */
export function readDeployment(file = deploymentsFile()): Deployment {
  const { pending, ...record } = readDeploymentFile(file);
  if (!record.contracts) {
    throw new Error(
      pending
        ? `${file} records a deployment that was started and not finished — run \`npm run deploy\` to continue it`
        : `${file} not found — run \`npm run deploy\` first`,
    );
  }
  return record as Deployment;
}

/** Replace the finished record. An unfinished deployment in the same file is kept. */
export function writeDeployment(d: Deployment, file = deploymentsFile()): void {
  const { pending } = readDeploymentFile(file);
  writeDeploymentFile(file, pending ? { ...d, pending } : d);
}

/** The unfinished deployment, if there is one. */
export function readPendingDeployment(file = deploymentsFile()): PendingDeployment | null {
  return readDeploymentFile(file).pending ?? null;
}

/** Checkpoint an unfinished deployment, next to whatever finished record is there. */
export function writePendingDeployment(p: PendingDeployment, file = deploymentsFile()): void {
  const { pending: _replaced, ...record } = readDeploymentFile(file);
  writeDeploymentFile(file, { ...record, pending: p });
}

/** The deployment is finished: it becomes the record, and the checkpoint goes. */
export function completeDeployment(d: Deployment, file = deploymentsFile()): void {
  writeDeploymentFile(file, d);
  console.log(`\nDeployment written → ${file}`);
}

/**
 * The commit the working tree is at, for the record of what a wasm was built
 * from. `-dirty` is appended when `contracts/` has uncommitted changes - the
 * one case where the commit does not identify the source that was compiled.
 */
export function sourceCommit(): string {
  const git = (args: string[]): string =>
    execFileSync('git', args, {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  try {
    const head = git(['rev-parse', 'HEAD']);
    const dirty = git(['status', '--porcelain', '--', 'contracts']) !== '';
    return dirty ? `${head}-dirty` : head;
  } catch {
    // Not a checkout (a source tarball), or no git on PATH. The deployment is
    // still valid; it just cannot say where it came from.
    return 'unknown';
  }
}
