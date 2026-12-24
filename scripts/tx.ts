/**
 * One way to send a contract call, used by every script here.
 *
 * There used to be three copies of this - deploy, smoke-buy and the drills all
 * grew their own - which is how the resource-fee padding ended up in two of
 * them and not the third. The frontend has its own copy in `web/src/lib/tx.ts`
 * because it signs through Freighter rather than with a keypair, and that one
 * is deliberately separate; these are not.
 *
 * `signers` is a list rather than one keypair because the admin of this
 * deployment is a 2-of-3 multisig account: its transactions carry two
 * signatures and the network checks them against the account's thresholds.
 * Nothing else about sending changes.
 *
 * Every failure leaves here as a `CallFailed` that says at which stage it
 * happened and carries the network's own result codes, decoded. The drills
 * decide what a refusal proves from those codes and not from the wording of a
 * message, because "it failed" is not evidence of anything in particular.
 */
import {
  BASE_FEE,
  Contract,
  type Keypair,
  rpc,
  SorobanDataBuilder,
  scValToNative,
  type Transaction,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk';
import {
  type AdminSigner,
  errorMessage,
  formatXlm,
  maskSeeds,
  network,
  REQUEST_TIMEOUT_MS,
  type RetryOptions,
  sleep as realSleep,
  txLink,
  withRetry,
} from './lib.ts';

/** How long a built transaction stays valid, in seconds. */
const VALID_FOR_SECONDS = 60;
const POLL_INTERVAL_MS = 2000;
/**
 * How long past its validity window a transaction is still looked for. Covers
 * the last ledger it could have made it into closing, RPC ingesting that
 * ledger, and this machine's clock being a little off the network's.
 */
const CONFIRM_GRACE_SECONDS = 30;
/** Tries at getting a transaction accepted into the queue. */
const SEND_ATTEMPTS = 5;
const SEND_RETRY_DELAY_MS = 3000;

/**
 * The simulated refundable fee can come in under what execution actually
 * needs, because state moves between simulate and apply, and the transaction
 * then fails with INSUFFICIENT_REFUNDABLE_FEE. The unused padding is refunded,
 * so this costs nothing in practice.
 */
const RESOURCE_FEE_PADDING_PERCENT = 130n;

export function server(): rpc.Server {
  const { rpcUrl } = network();
  return new rpc.Server(rpcUrl, {
    // Only ever true for an endpoint somebody configured by hand: a local
    // sandbox speaks plain http, and the default is https.
    allowHttp: rpcUrl.startsWith('http://'),
    timeout: REQUEST_TIMEOUT_MS,
  });
}

/** Where a call stopped. */
export type FailureStage =
  /** Rejected by simulation: nothing was signed, nothing was sent. */
  | 'simulation'
  /** Refused by the network on submission: in no ledger, no fee charged. */
  | 'submission'
  /** Included in a ledger and failed there: the fee was charged. */
  | 'ledger';

export interface FailureDetail {
  /** Transaction result code, as the network names it: `txBadAuth`, `txFailed`, ... */
  resultCode?: string;
  /** Why the operation failed, for a `txFailed`: `invokeHostFunctionTrapped`, ... */
  operationCode?: string;
  /** Host errors from the diagnostic events, as `Error(Auth, InvalidAction)`. */
  hostErrors?: string[];
}

/** A contract call that did not go through, with the reason in a testable form. */
export class CallFailed extends Error {
  readonly stage: FailureStage;
  readonly detail: FailureDetail;

  constructor(message: string, stage: FailureStage, detail: FailureDetail = {}) {
    super(message);
    this.name = 'CallFailed';
    this.stage = stage;
    this.detail = detail;
  }
}

/** `txBadAuth`, `txFailed`, ... - the result code of a decoded transaction result. */
export function resultCode(result: xdr.TransactionResult | undefined): string {
  return result ? result.result.type : 'unknown';
}

/**
 * For a transaction that was included and failed: the code of the operation
 * that failed it, such as `invokeHostFunctionTrapped`.
 *
 * `txFailed` alone says only that something inside went wrong. Whether it
 * trapped, ran out of budget or hit an archived entry is one level down, and
 * those are three different stories about the same contract call.
 */
export function operationCode(result: xdr.TransactionResult | undefined): string | undefined {
  if (result?.result.type !== 'txFailed') return undefined;
  for (const operation of result.result.results) {
    if (operation.type !== 'opInner') return operation.type;
    const code = operation.tr.value.type;
    if (!code.endsWith('Success')) return code;
  }
  return undefined;
}

const CAPITAL = /^sce?c?([A-Z])/;

/** `sceAuth` -> `Auth`, `scecInvalidAction` -> `InvalidAction`. */
function hostName(xdrName: string): string {
  return xdrName.replace(CAPITAL, '$1');
}

function describeScError(error: xdr.ScError): string {
  return error.type === 'sceContract'
    ? `Error(Contract, #${error.contractCode})`
    : `Error(${hostName(error.type)}, ${hostName(error.code.name)})`;
}

/**
 * The errors the host reported while running a transaction, in the notation
 * the host itself prints: `Error(Auth, InvalidAction)`, `Error(Contract, #306)`.
 *
 * This is the only place a failed on-chain transaction says WHY it failed. The
 * result code stops at "trapped", which is what a refused signature, a
 * contract panic and an arithmetic overflow all look like from outside.
 */
export function hostErrors(events: xdr.DiagnosticEvent[] | undefined): string[] {
  const found: string[] = [];
  for (const diagnostic of events ?? []) {
    const body = diagnostic.event.body.v0;
    for (const value of [...body.topics, body.data]) {
      if (value.type !== 'scvError') continue;
      const text = describeScError(value.error);
      if (!found.includes(text)) found.push(text);
    }
  }
  return found;
}

export interface Call {
  contractId: string;
  method: string;
  args?: xdr.ScVal[];
  /** Signs the envelope. More than one when the source is a multisig account. */
  signers: Keypair[];
  /**
   * Transaction source, when it is not the first signer - which is the whole
   * multisig case: the source is the multisig ACCOUNT and the signers are the
   * keys that account lists.
   */
  source?: string;
}

export interface Sent {
  hash: string;
  feeCharged: bigint;
}

/**
 * Failures no number of retries will change: the account does not exist, or
 * the server understood the request and rejected it as malformed.
 */
function isPermanent(e: unknown): boolean {
  if (/Account not found/.test(errorMessage(e))) return true;
  const code = typeof e === 'object' && e !== null ? (e as { code?: unknown }).code : undefined;
  return typeof code === 'number' && code <= -32600 && code >= -32602;
}

/** An RPC read, retried with backoff when the endpoint hiccups. */
function ask<T>(what: string, run: () => Promise<T>): Promise<T> {
  return withRetry(what, run, { retryable: (e) => !isPermanent(e) });
}

/** The Soroban half of an assembled contract call: its footprint and resource fee. */
function sorobanDataOf(tx: Transaction): xdr.SorobanTransactionData {
  const envelope = tx.toEnvelope();
  if (envelope.type !== 'envelopeTypeTx' || envelope.v1.tx.ext.type !== 'sorobanData') {
    throw new Error('The transaction carries no Soroban data');
  }
  return envelope.v1.tx.ext.sorobanData;
}

/**
 * Raise the resource fee of an assembled transaction by the padding, and
 * nothing else.
 *
 * The arithmetic is easy to get wrong in a way that still works. A Soroban
 * transaction's `fee` is the inclusion fee PLUS the resource fee, and
 * `TransactionBuilder.build()` adds the resource fee from the Soroban data by
 * itself - so the `fee` handed to `cloneFrom` has to be the inclusion fee
 * alone. Passing the assembled transaction's total there counts the resource
 * fee twice: the transaction is accepted, and its fee ceiling is roughly
 * double what was intended.
 */
export function padResourceFee(assembled: Transaction): Transaction {
  const sorobanData = sorobanDataOf(assembled);
  const { resourceFee } = sorobanData;
  const padded = (resourceFee * RESOURCE_FEE_PADDING_PERCENT) / 100n;
  const inclusionFee = BigInt(assembled.fee) - resourceFee;
  return TransactionBuilder.cloneFrom(assembled, {
    fee: inclusionFee.toString(),
    sorobanData: new SorobanDataBuilder(sorobanData).setResourceFee(padded).build(),
  }).build();
}

/** What `submit` and `confirm` need from an RPC server; the tests pass a fake. */
export type Submitter = Pick<rpc.Server, 'sendTransaction' | 'getTransaction'>;

interface Pacing {
  /** Injected by the tests, so they do not actually wait. */
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

/**
 * Hand a signed transaction to the network, and return once it is queued.
 *
 * Four answers are possible and only one of them is a refusal:
 *
 *   PENDING           queued.
 *   DUPLICATE         already queued - an earlier try got through after all.
 *   TRY_AGAIN_LATER   not queued, and nothing is wrong with the transaction:
 *                     the node is busy, or this account already has one
 *                     waiting. Sent again after a pause, a bounded number of
 *                     times. Polling for it instead - which is what happens
 *                     if this status is ignored - waits a minute for a
 *                     transaction that was never accepted and then reports it
 *                     missing.
 *   ERROR             refused, with a result code that says why.
 *
 * A request that got no answer at all is sent again too, which is safe: the
 * envelope is the same, so the network either deduplicates it or - if the
 * first copy was already applied - rejects the second with `txBadSeq`. That
 * one case is not an error, and is left for `confirm` to settle.
 */
export async function submit(
  rpcServer: Submitter,
  transaction: Transaction,
  label: string,
  pacing: Pacing = {},
): Promise<void> {
  const pause = pacing.sleep ?? realSleep;
  let outcomeUnknown = false;
  let lastProblem = '';
  for (let attempt = 1; attempt <= SEND_ATTEMPTS; attempt++) {
    if (attempt > 1) await pause(SEND_RETRY_DELAY_MS * (attempt - 1));
    let sent: rpc.Api.SendTransactionResponse;
    try {
      sent = await rpcServer.sendTransaction(transaction);
    } catch (e) {
      if (isPermanent(e)) throw e;
      outcomeUnknown = true;
      lastProblem = errorMessage(e);
      continue;
    }
    if (sent.status === 'PENDING' || sent.status === 'DUPLICATE') return;
    if (sent.status === 'TRY_AGAIN_LATER') {
      lastProblem = 'the network answered TRY_AGAIN_LATER';
      continue;
    }
    const code = resultCode(sent.errorResult);
    if (code === 'txBadSeq' && outcomeUnknown) return;
    const errors = hostErrors(sent.diagnosticEvents);
    throw new CallFailed(
      `${label} was refused by the network: ${code}${errors.length ? ` [${errors.join(', ')}]` : ''}`,
      'submission',
      { resultCode: code, hostErrors: errors },
    );
  }
  // Every try that got an answer was turned away, but at least one got none:
  // a copy may be queued. `confirm` finds out, and says "never" only once
  // the transaction can no longer be included.
  if (outcomeUnknown) return;
  throw new Error(
    `${label} could not be submitted in ${SEND_ATTEMPTS} attempts: ${lastProblem}. ` +
      `Nothing was charged; it is safe to run again.`,
  );
}

/**
 * Wait for a submitted transaction to be applied, and return its result.
 *
 * The wait has a real end rather than an arbitrary one. A transaction cannot
 * be included after its time bound, so once that has passed - plus a margin -
 * NOT_FOUND stops meaning "not yet" and starts meaning "never", and the error
 * can say so. That matters to whoever reads it: "never" is safe to retry,
 * "not yet" is not.
 */
export async function confirm(
  rpcServer: Submitter,
  hash: string,
  label: string,
  pacing: Pacing = {},
): Promise<rpc.Api.GetSuccessfulTransactionResponse> {
  const pause = pacing.sleep ?? realSleep;
  const now = pacing.now ?? Date.now;
  const deadline = now() + (VALID_FOR_SECONDS + CONFIRM_GRACE_SECONDS) * 1000;
  for (;;) {
    const found = await withRetry(
      `${label}: reading the result`,
      () => rpcServer.getTransaction(hash),
      { retryable: (e) => !isPermanent(e), sleep: pause },
    );
    if (found.status === rpc.Api.GetTransactionStatus.SUCCESS) return found;
    if (found.status === rpc.Api.GetTransactionStatus.FAILED) {
      const detail: FailureDetail = {
        resultCode: resultCode(found.resultXdr),
        operationCode: operationCode(found.resultXdr),
        hostErrors: hostErrors(found.diagnosticEventsXdr),
      };
      const why = [detail.resultCode, detail.operationCode].filter(Boolean).join(' / ');
      const errors = detail.hostErrors?.length ? ` [${detail.hostErrors.join(', ')}]` : '';
      const message = `${label} failed on-chain: ${why}${errors}\n  ${txLink(hash)}`;
      throw new CallFailed(`${message}${hintFor(message)}`, 'ledger', detail);
    }
    if (now() >= deadline) {
      throw new Error(
        `${label} was submitted but is in no ledger, and its ${VALID_FOR_SECONDS} s validity ` +
          `window has passed, so it never will be. Nothing was charged; it is safe to run ` +
          `again. (${hash})`,
      );
    }
    await pause(POLL_INTERVAL_MS);
  }
}

/** Build, simulate, pad, sign and submit. Throws unless the ledger says SUCCESS. */
export async function invoke(rpcServer: rpc.Server, call: Call): Promise<Sent> {
  const sourceKey = call.source ?? call.signers[0]?.publicKey();
  if (!sourceKey) throw new Error(`${call.method}: no source account and no signers`);

  const account = await ask(`${call.method}: loading the source account`, () =>
    rpcServer.getAccount(sourceKey),
  );
  const built = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: network().passphrase,
  })
    .addOperation(new Contract(call.contractId).call(call.method, ...(call.args ?? [])))
    .setTimeout(VALID_FOR_SECONDS)
    .build();

  const sim = await ask(`${call.method}: simulation`, () => rpcServer.simulateTransaction(built));
  // The message carries `Error(Contract, #N)`, which is what `mustFail` in the
  // drills insists on seeing: a control has to be proven by a contract
  // rejecting the call, not by an RPC hiccup that threw at the same moment.
  if (!rpc.Api.isSimulationSuccess(sim)) {
    throw new CallFailed(
      `${call.method} rejected: ${sim.error}${hintFor(sim.error)}`,
      'simulation',
    );
  }

  const prepared = padResourceFee(rpc.assembleTransaction(built, sim).build());
  prepared.sign(...call.signers);
  const hash = xdr.encodeBytes(prepared.hash(), 'hex');

  // `txBadAuth` surfaces in `submit`, not in `confirm`: the network refuses an
  // under-signed transaction outright rather than including a failed one.
  await submit(rpcServer, prepared, call.method);
  const confirmed = await confirm(rpcServer, hash, call.method);
  return { hash, feeCharged: confirmed.resultXdr.feeCharged };
}

/**
 * Read a view by simulating it. No signature, no fee, nothing written - the
 * source account is only there because a transaction needs one.
 */
export async function view(
  rpcServer: rpc.Server,
  source: string,
  contractId: string,
  method: string,
  ...args: xdr.ScVal[]
): Promise<unknown> {
  const account = await ask(`${method}(): loading the source account`, () =>
    rpcServer.getAccount(source),
  );
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: network().passphrase,
  })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(VALID_FOR_SECONDS)
    .build();

  const sim = await ask(`${method}(): simulation`, () => rpcServer.simulateTransaction(tx));
  if (!rpc.Api.isSimulationSuccess(sim)) {
    throw new CallFailed(`simulation of ${method}() failed: ${sim.error}`, 'simulation');
  }
  if (!sim.result?.retval) throw new Error(`simulation of ${method}() returned no value`);
  return scValToNative(sim.result.retval);
}

/**
 * The wasm hash the network currently has for a contract id, or `null` when
 * there is no such contract on this network.
 *
 * Read from the ledger rather than from the deployment file: the file records
 * what was deployed, and every caller of this is checking whether those two
 * have drifted apart.
 */
export async function onChainWasmHash(
  rpcServer: rpc.Server,
  contractId: string,
): Promise<string | null> {
  const instanceKey = new Contract(contractId).getFootprint();
  const { entries } = await ask(`reading the instance of ${contractId}`, () =>
    rpcServer.getLedgerEntries(instanceKey),
  );
  const entry = entries[0];
  if (!entry) return null;
  const instance = entry.val.type === 'contractData' ? entry.val.contractData.val : null;
  if (
    instance?.type !== 'scvContractInstance' ||
    instance.instance.executable.type !== 'contractExecutableWasm'
  ) {
    throw new Error(`${contractId} is not a wasm contract`);
  }
  return xdr.encodeBytes(instance.instance.executable.wasmHash.toBytes(), 'hex');
}

/**
 * The protocol version the network reports, for the deployment record.
 *
 * Throws rather than falls back. The record is public and the dApp shows this
 * number, so a failed read must not turn into a figure such as 0. Each caller
 * decides what a failure costs it: `deploy` stops the step, `upgrade` keeps the
 * value it has.
 */
export async function networkProtocolVersion(
  rpcServer: Pick<rpc.Server, 'getVersionInfo'>,
  retry: Pick<RetryOptions, 'sleep'> = {},
): Promise<number> {
  const { protocolVersion } = await withRetry(
    'reading the protocol version',
    () => rpcServer.getVersionInfo(),
    { ...retry, retryable: (e) => !isPermanent(e) },
  );
  if (!Number.isInteger(protocolVersion) || protocolVersion <= 0) {
    throw new Error(`RPC reported protocol version ${String(protocolVersion)}, which is not one`);
  }
  return protocolVersion;
}

/** What the network actually charged, collected for the tables in the docs. */
export class FeeLog {
  private readonly rows: { op: string; stroops: bigint; hash: string }[] = [];

  record(op: string, sent: Sent): Sent {
    this.rows.push({ op, stroops: sent.feeCharged, hash: sent.hash });
    return sent;
  }

  print(withHashes = false): void {
    console.log('\nFees actually charged by the network');
    let total = 0n;
    for (const r of this.rows) {
      total += r.stroops;
      console.log(
        r.op.padEnd(22) +
          formatXlm(r.stroops).padStart(12) +
          r.stroops.toString().padStart(10) +
          (withHashes ? `  ${r.hash}` : ''),
      );
    }
    console.log(
      `${'TOTAL'.padEnd(22)}${formatXlm(total).padStart(12)}${total.toString().padStart(10)}`,
    );
  }
}

const CONTRACT_ERROR = /Error\(Contract, #(\d+)\)/;

/**
 * Contract errors whose fix is a command rather than a code change.
 *
 * Both are about the share token's rewards hook, and both read as a broken
 * deployment to somebody who has only the number: #505 is the distributor
 * refusing a rent round because the token is not reporting balance changes to
 * it, #211 is the token refusing to have its hook pointed anywhere a second
 * time.
 */
const CONTRACT_ERROR_HINTS: Record<number, string> = {
  505:
    "the share token's rewards hook is not wired to this distributor, so it refuses the " +
    'round - run `npm run admin -- set-rewards-hook` (a fresh `npm run deploy` wires it itself)',
  211: "the share token's rewards hook is already set, and it is set once - nothing to do",
};

/** The hint for a failure message, as a suffix; empty when there is none. */
export function hintFor(message: string): string {
  const code = message.match(CONTRACT_ERROR)?.[1];
  const hint = code ? CONTRACT_ERROR_HINTS[Number(code)] : undefined;
  return hint ? `\n  hint: ${hint}` : '';
}

/**
 * Runs a call that MUST be rejected, and fails the drill otherwise.
 *
 * Two ways to fail: the call goes through, or it fails for the wrong reason.
 * The second matters more than it looks - without the code check, a network
 * blip at the right moment reads as proof of a control that was never
 * exercised.
 *
 * `expect` is the one contract error that proves the control, and it is not
 * optional. "Some contract error" passes for a mistyped amount as readily as
 * for the halt the drill is about; each control fails with a particular code,
 * and a drill that does not say which one is asserting less than it prints.
 */
export async function mustFail(
  label: string,
  run: () => Promise<unknown>,
  expect: number,
): Promise<void> {
  const message = errorMessage(await capture(label, run));
  const match = message.match(CONTRACT_ERROR);
  if (!match) throw new Error(`${label} failed, but not with a contract error: ${message}`);
  if (Number(match[1]) !== expect) {
    throw new Error(`${label} failed with #${match[1]}, expected #${expect}: ${message}`);
  }
  console.log(`  blocked as expected (#${match[1]}): ${label}`);
}

/**
 * The same, for a transaction the NETWORK must refuse before any contract sees
 * it. Under-signing a multisig account fails at `txBadAuth`, which never
 * reaches a contract and therefore never carries a contract error code.
 *
 * Decided on the decoded result code of the refusal. Searching the text of a
 * serialized XDR object for the word happened to work, and would have gone on
 * "working" for any failure whose dump contained it.
 */
export async function mustFailAtSignatureCheck(
  label: string,
  run: () => Promise<unknown>,
): Promise<void> {
  const failure = await capture(label, run);
  const refused =
    failure instanceof CallFailed &&
    failure.stage === 'submission' &&
    failure.detail.resultCode === 'txBadAuth';
  if (!refused) {
    throw new Error(`${label} failed, but not on the signature check: ${errorMessage(failure)}`);
  }
  console.log(`  rejected by the network (txBadAuth): ${label}`);
}

/**
 * And for a call refused because a signature it needs is simply not there -
 * the operator reaching for an admin-only entrypoint.
 *
 * That failure has no contract error code, because the contract never gets to
 * choose: `require_auth` on an address nobody signed for either aborts the
 * invocation or leaves an auth entry the ledger then rejects, depending on
 * where in the stack it happens. Both are accepted here and the one that
 * occurred is printed, so the drill cannot quietly start passing for a reason
 * nobody looked at.
 *
 * What is NOT accepted is "it was included and failed". A transaction fails
 * on-chain for running out of budget, for an archived entry, for an
 * under-estimated refundable fee - none of which says anything about who
 * signed. So the on-chain case has to be a trap, and where the RPC returns
 * diagnostic events it has to be a trap the host attributes to authorization.
 */
export async function mustFailForLackOfAuthority(
  label: string,
  run: () => Promise<unknown>,
): Promise<void> {
  const failure = await capture(label, run);
  const reason = failure instanceof CallFailed ? unauthorizedReason(failure) : null;
  if (!reason) {
    throw new Error(`${label} failed, but not for want of authority: ${errorMessage(failure)}`);
  }
  console.log(`  ${reason}: ${label}`);
}

const AUTH_ERROR = /Error\(Auth, \w+\)/;

/** Why a failure counts as "no authority", or `null` when it does not. */
function unauthorizedReason(failure: CallFailed): string | null {
  if (failure.stage === 'simulation') {
    const error = failure.message.match(AUTH_ERROR)?.[0];
    return error ? `refused during simulation, ${error}` : null;
  }
  if (failure.stage !== 'ledger') return null;
  if (failure.detail.operationCode !== 'invokeHostFunctionTrapped') return null;
  const errors = failure.detail.hostErrors ?? [];
  const error = errors.find((e) => AUTH_ERROR.test(e));
  if (error) return `included and failed on-chain, ${error}`;
  // Diagnostic events are an RPC option. Without them the trap is all there
  // is to go on, and the line printed says so rather than claiming more.
  return errors.length === 0
    ? 'included and trapped on-chain (this RPC returned no diagnostic events to say why)'
    : null;
}

/**
 * Run a section that changes the live deployment, and put it back afterwards
 * whether the section finished or threw.
 *
 * The drills halt a public demo, open an admin handover and close the sale,
 * and used to undo each of those a few lines further down in straight-line
 * code. Anything throwing in between - one failed RPC request is enough -
 * left the demo halted for whoever opened it next.
 *
 * `restore` has to be idempotent: it reads the state and acts only if the
 * state is wrong, so it is safe to run after a section that already cleaned
 * up, and safe to retry. It IS retried, with long pauses, because the likeliest
 * reason for the section to have failed is the same network trouble the
 * restore is about to meet. If it still cannot be done, that is said as loudly
 * as a terminal allows, with the command that fixes it by hand.
 */
export async function withRestore<T>(
  what: string,
  byHand: string,
  run: () => Promise<T>,
  restore: () => Promise<void>,
  pacing: Pacing = {},
): Promise<T> {
  let outcome: { ok: true; value: T } | { ok: false; error: unknown };
  try {
    outcome = { ok: true, value: await run() };
  } catch (error) {
    outcome = { ok: false, error };
  }

  try {
    await withRetry(`restoring ${what}`, restore, {
      attempts: 4,
      baseDelayMs: 5000,
      sleep: pacing.sleep,
    });
  } catch (restoreError) {
    const bar = '!'.repeat(72);
    // Printed here rather than through `runScript`, so it is masked here: both
    // errors can carry CLI output, and this banner is made to be noticed.
    console.error(
      maskSeeds(
        [
          '',
          bar,
          `COULD NOT RESTORE ${what.toUpperCase()}`,
          `  ${errorMessage(restoreError)}`,
          'The live deployment is NOT in the state this drill found it in.',
          `Fix it by hand: ${byHand}`,
          ...(outcome.ok ? [] : [`The drill had already failed: ${errorMessage(outcome.error)}`]),
          bar,
        ].join('\n'),
      ),
    );
    throw new Error(`could not restore ${what} - fix it by hand: ${byHand}`, {
      cause: restoreError,
    });
  }

  if (!outcome.ok) {
    console.error(`  restored after a failure: ${what}`);
    throw outcome.error;
  }
  return outcome.value;
}

/**
 * An admin call: sourced by the multisig ACCOUNT, signed by a quorum of the
 * keys that account lists. The one definition every script uses - they each
 * had their own once, and those had started to differ in what they returned.
 */
export function adminInvoker(
  rpcServer: rpc.Server,
  admin: AdminSigner,
): (contractId: string, method: string, args?: xdr.ScVal[]) => Promise<Sent> {
  return (contractId, method, args = []) =>
    invoke(rpcServer, {
      contractId,
      method,
      args,
      source: admin.adminPublic,
      signers: admin.quorum,
    });
}

/** Run something that must throw, and hand back what it threw. */
async function capture(label: string, run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run();
  } catch (e) {
    return e;
  }
  throw new Error(`${label} went through, and it must not have`);
}
