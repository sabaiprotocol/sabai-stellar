/**
 * Populate the live deployment so it looks like an asset people actually
 * invested in, rather than one nobody has touched.
 *
 *   npm run seed-demo            # distribute down to the default target
 *   npm run seed-demo -- 300     # leave this many shares unsold instead
 *
 * Everything it does is a real transaction by a real key against the live
 * contracts. Nothing here is a fixture or a mock: the holders it creates hold
 * shares the same way any investor would, and their orders are fillable by
 * anyone. That is the point - a screenshot of seeded state is only worth
 * taking if the state is genuine.
 *
 * Run it shortly before recording. The dApp's activity feed reads events
 * straight from public RPC and looks back about a day (RPC itself keeps them
 * for about a week), so a deployment seeded a week ago shows an empty feed
 * however busy its ledger history is.
 *
 * The keys it generates go to `deployments/demo-wallets.json`, which is
 * gitignored - each one as its wallet is created, so a run that fails later
 * has still kept the key of every wallet it funded. A rerun picks up from the
 * ledger rather than from a checkpoint: the plan is sized to what the sale
 * still holds above the target, so shares already distributed are not
 * distributed again. Only `G…` addresses are printed, for the same reason
 * `setup-multisig` prints only those: a secret on stdout ends up in terminal
 * scrollback and in any recording of the run.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Address, Keypair, nativeToScVal, type rpc, xdr } from '@stellar/stellar-sdk';
import {
  contractLink,
  EXCHANGE_MAX_RATE_STROOPS,
  EXCHANGE_MIN_RATE_STROOPS,
  formatXlm,
  fundViaFriendbot,
  kycProviderKeypair,
  loadEnv,
  operatorKeypair,
  parseCount,
  ROOT,
  readDeployment,
  runScript,
  STROOPS_PER_XLM,
  sleep,
  TOTAL_SHARES,
  treasuryKeypair,
  txLink,
  writeFileAtomic,
} from './lib.ts';
import { FeeLog, invoke, server, view } from './tx.ts';

/** Shares left unsold when no target is given. */
const DEFAULT_REMAINING_TARGET = 320n;

/** What friendbot funds a new account with. */
const FRIENDBOT_GRANT_STROOPS = 10_000n * STROOPS_PER_XLM;

/**
 * What a wallet keeps back from that grant for its fees and reserves. A wide
 * margin rather than an estimate: a buy, an order, a fill and a claim cost well
 * under one XLM together.
 */
const WALLET_KEEPS_STROOPS = 2_000n * STROOPS_PER_XLM;

/**
 * The most shares one friendbot-funded wallet can pay for at `price`: 80 at
 * the 100 XLM the sale is deployed with. Any holder meant to be larger needs a
 * second wallet, which is what the plan does rather than topping up from the
 * treasury - a demo where the issuer funded every buyer is not a demo of
 * anything.
 *
 * `price` is what the sale charges now, read once before any wallet is funded.
 * The deploy-time constant goes stale after `npm run admin -- set-price`, and
 * every purchase sized and bounded by it then fails with #309 - after the
 * wallets have already been funded and admitted.
 */
export function maxSharesPerWallet(price: bigint): bigint {
  if (price <= 0n) throw new Error(`asset-sale.price() reads ${price}, which is not a price`);
  const most = (FRIENDBOT_GRANT_STROOPS - WALLET_KEEPS_STROOPS) / price;
  if (most < 1n) {
    throw new Error(
      `At ${formatXlm(price)} XLM a share, a wallet funded by friendbot cannot afford one ` +
        `and keep ${formatXlm(WALLET_KEEPS_STROOPS)} XLM for its fees.`,
    );
  }
  return most;
}

/**
 * The shape of a holder list on a real property: a handful of large positions,
 * a middle, and a long tail of people who bought one or two.
 *
 * Weights, not counts - the plan is scaled to whatever shortfall the sale
 * actually has when the script runs, so re-running after a partial seed does
 * not produce fourteen more whales.
 */
const HOLDER_SHAPE: bigint[] = [80n, 80n, 72n, 55n, 40n, 40n, 28n, 15n, 12n, 8n, 5n, 3n, 2n, 1n];

/** Orders left open on the secondary market, as [shares, price in XLM]. */
const ORDER_BOOK: [bigint, bigint][] = [
  [4n, 95n],
  [6n, 105n],
  [3n, 118n],
  [10n, 132n],
];

/** One round of rent, deposited by the operator once the holders exist: 250 XLM. */
const RENT_ROUND_STROOPS = 250n * STROOPS_PER_XLM;

/**
 * Keep the buyback pool able to repurchase about fifty shares: 5 000 XLM.
 *
 * The exit path is the flow most likely to be tried twice by someone poking at
 * the demo, and the second attempt is the one that finds an empty pool.
 */
const BUYBACK_FLOOR_STROOPS = 5_000n * STROOPS_PER_XLM;

interface Holder {
  keypair: Keypair;
  shares: bigint;
}

const sum = (values: bigint[]): bigint => values.reduce((a, b) => a + b, 0n);

/**
 * How many shares each new wallet buys, so that together they buy `wanted`.
 *
 * The shape is preserved rather than the amounts: every weight is scaled by
 * the same factor, so the distribution stays recognisable at any target. The
 * rounding remainder is handed out one share at a time, largest holder first,
 * and no wallet gets more than `perWallet` (see `maxSharesPerWallet`). Every
 * wallet buys at least one share, so a target smaller than the number of
 * wallets uses fewer wallets rather than overshooting it. The total is exactly
 * `wanted`, unless that is more than every wallet together can afford, in
 * which case the plan stops there and the rest stays in the sale.
 */
export function planFor(wanted: bigint, perWallet: bigint): bigint[] {
  if (wanted <= 0n) return [];
  if (perWallet < 1n) throw new Error(`a wallet has to be able to buy a share, got ${perWallet}`);
  if (wanted < BigInt(HOLDER_SHAPE.length)) {
    return Array.from({ length: Number(wanted) }, () => 1n);
  }
  const shapeTotal = sum(HOLDER_SHAPE);
  const scaled = HOLDER_SHAPE.map((weight) => {
    const n = (weight * wanted) / shapeTotal;
    return n < 1n ? 1n : n > perWallet ? perWallet : n;
  });
  let short = wanted - sum(scaled);
  while (short > 0n && scaled.some((n) => n < perWallet)) {
    for (let i = 0; i < scaled.length && short > 0n; i++) {
      if (scaled[i] < perWallet) {
        scaled[i] += 1n;
        short -= 1n;
      }
    }
  }
  // Raising the smallest weights to one share can overshoot; take the excess
  // back from the smallest positions, never below one share. With at least as
  // many shares as wallets this always comes out exact.
  let over = sum(scaled) - wanted;
  for (let i = scaled.length - 1; over > 0n && i >= 0; i--) {
    const spare = scaled[i] - 1n;
    const take = spare < over ? spare : over;
    scaled[i] -= take;
    over -= take;
  }
  return scaled;
}

const WALLETS_FILE = join(ROOT, 'deployments', 'demo-wallets.json');

/**
 * Write a new wallet's keys to `deployments/demo-wallets.json`, now.
 *
 * Appended, never replaced: a top-up run creates no wallets, and truncating
 * the file would strand every holder from the run before. And written the
 * moment the key exists, before friendbot is even asked - the keys used to be
 * saved after the last stage, so a failure anywhere in six stages of live
 * transactions left funded wallets holding shares with no key on disk.
 */
function recordWallet(keypair: Keypair): void {
  const existing: unknown = existsSync(WALLETS_FILE)
    ? JSON.parse(readFileSync(WALLETS_FILE, 'utf8'))
    : [];
  if (!Array.isArray(existing)) {
    throw new Error(`${WALLETS_FILE} is not a list of wallets; move it aside and run again`);
  }
  const rows = [...existing, { public: keypair.publicKey(), secret: keypair.secret() }];
  writeFileAtomic(WALLETS_FILE, `${JSON.stringify(rows, null, 2)}\n`, 0o600);
}

/**
 * A funded account, retrying friendbot rather than aborting a fourteen-wallet
 * run because one request was rate-limited.
 */
async function fundNewAccount(attempts = 4): Promise<Keypair> {
  const keypair = Keypair.random();
  recordWallet(keypair);
  for (let i = 1; i <= attempts; i++) {
    const res = await fundViaFriendbot(keypair.publicKey());
    if (res.ok) return keypair;
    if (i === attempts) {
      throw new Error(`friendbot refused ${keypair.publicKey()} ${attempts} times: ${res.status}`);
    }
    await sleep(2000 * i);
  }
  throw new Error('unreachable');
}

async function remainingShares(
  rpcServer: rpc.Server,
  source: string,
  sale: string,
): Promise<bigint> {
  return (await view(rpcServer, source, sale, 'remaining')) as bigint;
}

/** How many shares to leave unsold: the one optional argument. */
function targetFromArgv(): bigint {
  const [raw, ...extra] = process.argv.slice(2);
  if (extra.length > 0) {
    throw new Error(
      `Unexpected ${extra.join(' ')}. Usage: npm run seed-demo [-- <shares to leave>]`,
    );
  }
  return raw === undefined
    ? DEFAULT_REMAINING_TARGET
    : parseCount('seed-demo (shares to leave unsold)', raw, 0n, TOTAL_SHARES);
}

async function main(): Promise<void> {
  const target = targetFromArgv();
  const env = loadEnv();
  const d = readDeployment();
  const rpcServer = server();
  const fees = new FeeLog();
  const source = env.deployerPublic;

  const provider = kycProviderKeypair();
  if (!provider) throw new Error('KYC_PROVIDER_SECRET is not set; the provider admits the holders');
  const operator = operatorKeypair(env);

  // Checked before a single share is sold. The distributor learns who holds
  // what from the token's rewards hook, and it refuses a rent round (#505)
  // until that hook points at it - which this script would only find out at
  // its last stage, after fourteen wallets had bought shares that earn nothing.
  const hook = await view(rpcServer, source, d.contracts.shareToken, 'rewards_hook');
  if (hook !== d.contracts.rewards) {
    throw new Error(
      `share-token.rewards_hook() reads ${String(hook)}, not the distributor ` +
        `${d.contracts.rewards}. Wire it first: npm run admin -- set-rewards-hook`,
    );
  }

  const remaining = await remainingShares(rpcServer, source, d.contracts.assetSale);
  console.log(`Sale holds ${remaining} shares; target is to leave ${target}.`);

  // Distribution is the part that cannot be repeated - it mints no shares, it
  // sells them, so a second full run would empty the sale. The later steps are
  // top-ups by design: run this again the morning of a recording and it adds a
  // rent round and refills the buyback pool without inventing more investors.
  const wanted = remaining - target;
  // The live price, read once and before any wallet is funded: it sizes the
  // plan and bounds every purchase below. The sale switch is read up front for
  // the same reason - a closed sale refuses every purchase, and finding that
  // out at the first `buy` would be after the wallets were funded.
  const price = (await view(rpcServer, source, d.contracts.assetSale, 'price')) as bigint;
  if (wanted > 0n && (await view(rpcServer, source, d.contracts.assetSale, 'available')) !== true) {
    throw new Error(
      'The primary sale is closed, so every purchase would be refused. Open it first: the ' +
        'operator calls asset-sale.set_available(true) from /admin.',
    );
  }
  const plan = wanted > 0n ? planFor(wanted, maxSharesPerWallet(price)) : [];
  console.log(`Price is ${formatXlm(price)} XLM a share.`);
  if (plan.length === 0) {
    console.log('Already at or below the target, so no new holders. Topping up the rest.');
  } else {
    console.log(
      `Distributing ${plan.reduce((a, b) => a + b, 0n)} shares across ${plan.length} wallets.`,
    );
    console.log(`  ${plan.join(', ')}`);
  }

  // 1 ------------------------------------------------------------------ //
  const holders: Holder[] = [];
  if (plan.length > 0) {
    console.log('\n1/6 Creating and funding the wallets...');
    for (const shares of plan) {
      const keypair = await fundNewAccount();
      holders.push({ keypair, shares });
      console.log(`  ${keypair.publicKey()}  ${shares} shares`);
    }
  }

  // 2 ------------------------------------------------------------------ //
  // One transaction for all of them. This is the entrypoint a licensed
  // provider would use after clearing a batch of applications, and it is
  // cheaper per investor than admitting them one at a time - though only by
  // about 13%, because what is paid for is a ledger write per address.
  if (holders.length > 0) {
    console.log('\n2/6 Admitting all of them in one transaction (register_verified_batch)...');
    const admitted = fees.record(
      'register_verified_batch',
      await invoke(rpcServer, {
        contractId: d.contracts.registry,
        method: 'register_verified_batch',
        args: [
          Address.fromString(provider.publicKey()).toScVal(),
          xdr.ScVal.scvVec(holders.map((h) => Address.fromString(h.keypair.publicKey()).toScVal())),
        ],
        signers: [provider],
      }),
    );
    console.log(`  ${holders.length} investors admitted: ${txLink(admitted.hash)}`);
  }

  // 3 ------------------------------------------------------------------ //
  if (holders.length > 0) console.log('\n3/6 Buying...');
  let buyFees = 0n;
  for (const [i, h] of holders.entries()) {
    const cost = h.shares * price;
    const sent = await invoke(rpcServer, {
      contractId: d.contracts.assetSale,
      method: 'buy',
      args: [
        Address.fromString(h.keypair.publicKey()).toScVal(),
        nativeToScVal(h.shares, { type: 'i128' }),
        nativeToScVal(cost, { type: 'i128' }),
      ],
      signers: [h.keypair],
    });
    buyFees += sent.feeCharged;
    // One row in the fee table rather than fourteen identical ones; the rest
    // are summed and reported as a total below.
    if (i === 0) fees.record('buy', sent);
    console.log(
      `  ${h.shares} shares for ${formatXlm(cost)} XLM (fee ${formatXlm(sent.feeCharged)})`,
    );
  }
  if (holders.length > 0) {
    console.log(`  ${holders.length} purchases cost ${formatXlm(buyFees)} XLM in fees altogether`);
  }

  // 4 ------------------------------------------------------------------ //
  // Listed by the larger holders, since they are the ones with shares to
  // spare, and priced across the band rather than all at par so the book has
  // something to look at.
  console.log('\n4/6 Opening the secondary market...');
  const sellers = holders.filter((h) => h.shares >= 12n);
  const openIds = async (): Promise<Set<string>> => {
    const book = (await view(rpcServer, source, d.contracts.exchange, 'orders')) as {
      id: bigint;
    }[];
    return new Set(book.map((o) => o.id.toString()));
  };
  const placed: { id: bigint; seller: Holder }[] = [];
  for (const [i, [amount, priceXlm]] of ORDER_BOOK.entries()) {
    const seller = sellers[i % sellers.length];
    if (!seller || seller.shares < amount) continue;
    const rate = priceXlm * STROOPS_PER_XLM;
    if (rate < EXCHANGE_MIN_RATE_STROOPS || rate > EXCHANGE_MAX_RATE_STROOPS) {
      throw new Error(`${priceXlm} XLM is outside the exchange's band`);
    }
    // `add_order` returns the new id, but a submitted transaction gives back a
    // hash rather than a return value, so the id is found by diffing the book.
    // Taking the last entry would assume an ordering the contract does not
    // promise, and the book already holds orders this script did not place.
    const before = await openIds();
    const sent = await invoke(rpcServer, {
      contractId: d.contracts.exchange,
      method: 'add_order',
      args: [
        Address.fromString(seller.keypair.publicKey()).toScVal(),
        nativeToScVal(amount, { type: 'i128' }),
        nativeToScVal(rate, { type: 'i128' }),
      ],
      signers: [seller.keypair],
    });
    seller.shares -= amount;
    const after = (await view(rpcServer, source, d.contracts.exchange, 'orders')) as {
      id: bigint;
    }[];
    const fresh = after.find((o) => !before.has(o.id.toString()));
    if (fresh) placed.push({ id: fresh.id, seller });
    console.log(
      `  order #${fresh?.id ?? '?'}: ${amount} shares at ${priceXlm} XLM (fee ${formatXlm(sent.feeCharged)})`,
    );
  }

  // A partial fill, so the book shows a live order that someone has already
  // taken a bite out of rather than four untouched ones.
  const fillable = placed[0];
  const filler = holders.find(
    (h) => h.keypair.publicKey() !== fillable?.seller.keypair.publicKey(),
  );
  if (fillable && filler) {
    const sent = await invoke(rpcServer, {
      contractId: d.contracts.exchange,
      method: 'swap_order',
      args: [
        Address.fromString(filler.keypair.publicKey()).toScVal(),
        nativeToScVal(fillable.id, { type: 'u64' }),
        nativeToScVal(1n, { type: 'i128' }),
      ],
      signers: [filler.keypair],
    });
    console.log(`  order #${fillable.id} partially filled (fee ${formatXlm(sent.feeCharged)})`);
  }

  // 5 ------------------------------------------------------------------ //
  // The buyback is the one flow that fails on the DEMO rather than on the
  // contract: `sell` reverts with #307 when the pool cannot cover the payout,
  // and a reviewer who hits that reads it as broken rather than as unfunded.
  // Topping up from the treasury - which is where the purchases above sent
  // their money - keeps the exit path working for anyone trying it.
  console.log('\n5/6 Making sure the buyback pool can actually pay...');
  const pooled = (await view(rpcServer, source, d.contracts.assetSale, 'buyback_pool')) as bigint;
  if (pooled < BUYBACK_FLOOR_STROOPS) {
    const treasury = treasuryKeypair();
    if (!treasury) throw new Error('TREASURY_SECRET is not set; it funds the buyback pool');
    const top = BUYBACK_FLOOR_STROOPS - pooled;
    const sent = fees.record(
      'fund_buyback',
      await invoke(rpcServer, {
        contractId: d.contracts.assetSale,
        method: 'fund_buyback',
        args: [
          Address.fromString(treasury.publicKey()).toScVal(),
          nativeToScVal(top, { type: 'i128' }),
        ],
        signers: [treasury],
      }),
    );
    console.log(
      `  ${formatXlm(pooled)} -> ${formatXlm(BUYBACK_FLOOR_STROOPS)} XLM: ${txLink(sent.hash)}`,
    );
  } else {
    console.log(`  ${formatXlm(pooled)} XLM already there, nothing to top up`);
  }

  // 6 ------------------------------------------------------------------ //
  // Every wallet above was put on the distributor's books by its own purchase
  // - the share token reports each balance change through the rewards hook
  // checked at the top - so this round reaches all of them without anybody
  // calling `settle`.
  console.log('\n6/6 Distributing a round of rent...');
  const deposited = fees.record(
    'deposit',
    await invoke(rpcServer, {
      contractId: d.contracts.rewards,
      method: 'deposit',
      args: [
        Address.fromString(operator.publicKey()).toScVal(),
        nativeToScVal(RENT_ROUND_STROOPS, { type: 'i128' }),
      ],
      signers: [operator],
    }),
  );
  console.log(`  ${formatXlm(RENT_ROUND_STROOPS)} XLM: ${txLink(deposited.hash)}`);

  // A few claims, so the feed shows income being taken and not only paid in.
  for (const h of holders.slice(0, 3)) {
    const claimable = (await view(
      rpcServer,
      source,
      d.contracts.rewards,
      'claimable',
      Address.fromString(h.keypair.publicKey()).toScVal(),
    )) as bigint;
    if (claimable <= 0n) continue;
    await invoke(rpcServer, {
      contractId: d.contracts.rewards,
      method: 'claim',
      args: [Address.fromString(h.keypair.publicKey()).toScVal()],
      signers: [h.keypair],
    });
    console.log(`  claimed ${formatXlm(claimable)} XLM`);
  }

  const left = await remainingShares(rpcServer, source, d.contracts.assetSale);
  const pool = (await view(rpcServer, source, d.contracts.rewards, 'pool')) as bigint;
  const outstanding = (await view(rpcServer, source, d.contracts.rewards, 'outstanding')) as bigint;
  const book = (await view(rpcServer, source, d.contracts.exchange, 'orders')) as unknown[];

  console.log('\nDEMO STATE SEEDED');
  console.log(`  holders created   ${holders.length}`);
  console.log(`  shares sold       ${remaining - left} (sale now holds ${left})`);
  console.log(`  open orders       ${book.length}`);
  console.log(
    `  reward pool       ${formatXlm(pool)} XLM vs ${formatXlm(outstanding)} outstanding`,
  );
  console.log(`  keys              deployments/demo-wallets.json (gitignored)`);
  console.log(`\n  ${contractLink(d.contracts.assetSale)}`);
  fees.print();
  console.log('\nRecord the demo soon: the activity feed looks back about a day.');
}

// Run only as a script: the tests import planFor from here.
if (process.argv[1]?.endsWith('seed-demo.ts')) runScript(main);
