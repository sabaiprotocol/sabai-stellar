/**
 * Deposit one reward round, the way the issuer distributes rent income.
 *
 * Signed by the OPERATOR key, not the admin. Paying rent out is a monthly job
 * that a person or a bot has to be able to do without assembling two of three
 * cold signatures, and it is safe to hand over: the money moves into the pool,
 * and the distributor has no entrypoint that moves it back out to anyone but a
 * holder claiming their own share.
 *
 * Separate from `deploy` on purpose. A round is credited to whoever holds
 * shares at that ledger, so depositing at deploy time - when the sale contract
 * still holds the entire supply - would hand the income to inventory that
 * never claims. Run this once real holders exist:
 *
 *   npm run deploy
 *   npm run smoke-buy          # a few times, to create holders
 *   npm run deposit-round      # now they have something to claim
 *
 *   npm run deposit-round -- 25    # a different amount, in XLM
 *
 * The distributor refuses a round with #505 until the share token's rewards
 * hook points at it: without the hook it does not know who holds what, and a
 * round paid in then could never be claimed by anyone. `deploy` wires it; on a
 * deployment upgraded into having the hook, `npm run admin -- set-rewards-hook`
 * does. The failure message says so.
 *
 * The only key it reads is OPERATOR_SECRET (checked against OPERATOR_PUBLIC
 * when that is set): a machine that pays rent out every month should not need
 * the admin signers, the treasury or the deployer on its disk to do it.
 */
import { Address, nativeToScVal } from '@stellar/stellar-sdk';
import {
  formatXlm,
  loadRoleKeypair,
  parseXlm,
  REWARD_ROUND_STROOPS,
  readDeployment,
  runScript,
  txLink,
} from './lib.ts';
import { invoke, server } from './tx.ts';

async function main(): Promise<void> {
  const [raw, ...extra] = process.argv.slice(2);
  if (extra.length > 0) {
    throw new Error(`Unexpected ${extra.join(' ')}. Usage: npm run deposit-round [-- <XLM>]`);
  }
  const amount = raw === undefined ? REWARD_ROUND_STROOPS : parseXlm('deposit-round', raw);
  const operator = loadRoleKeypair('OPERATOR_SECRET', 'OPERATOR_PUBLIC');
  const d = readDeployment();

  console.log(`Depositing ${formatXlm(amount)} XLM into ${d.contracts.rewards}`);
  console.log(`  signed by the operator: ${operator.publicKey()}`);
  const sent = await invoke(server(), {
    contractId: d.contracts.rewards,
    method: 'deposit',
    args: [
      Address.fromString(operator.publicKey()).toScVal(),
      nativeToScVal(amount, { type: 'i128' }),
    ],
    signers: [operator],
  });
  console.log(`  ${txLink(sent.hash)} (fee ${formatXlm(sent.feeCharged)} XLM)`);
  console.log('Done. Holders settled before this ledger can claim their share.');
}

runScript(main);
