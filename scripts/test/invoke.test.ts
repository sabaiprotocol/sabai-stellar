/**
 * `invoke`, offline: what the scripts sign and send, end to end.
 *
 * The parts it is made of are tested where they live. This checks that the
 * scripts use them: the padded fee, every signature of the quorum, and the hash
 * the network is asked about.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  Account,
  Keypair,
  type rpc,
  SorobanDataBuilder,
  type Transaction,
  xdr,
} from '@stellar/stellar-sdk';
import { CallFailed, invoke } from '../tx.ts';

const CONTRACT = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';

function fakeServer(simulation: Partial<rpc.Api.SimulateTransactionSuccessResponse> | string) {
  const sent: Transaction[] = [];
  const looked: string[] = [];
  const server = {
    getAccount: async (id: string) => new Account(id, '41'),
    simulateTransaction: async () => ({
      _parsed: true,
      id: '1',
      latestLedger: 1,
      events: [],
      ...(typeof simulation === 'string' ? { error: simulation } : simulation),
    }),
    sendTransaction: async (tx: Transaction) => {
      sent.push(tx);
      return { status: 'PENDING' };
    },
    getTransaction: async (hash: string) => {
      looked.push(hash);
      const resultXdr = new xdr.TransactionResult({
        feeCharged: xdr.Int64(1234),
        result: xdr.TransactionResultResult.txSuccess([]),
        ext: xdr.TransactionResultExt.v0(),
      });
      return { status: 'SUCCESS', resultXdr };
    },
  } as unknown as rpc.Server;
  return { server, sent, looked };
}

const simulated = (resourceFee: bigint) => ({
  minResourceFee: resourceFee.toString(),
  transactionData: new SorobanDataBuilder().setResourceFee(resourceFee),
  result: { auth: [], retval: xdr.ScVal.scvVoid() },
});

describe('invoke', () => {
  it('sends the call with a padded fee and the signature of every signer', async () => {
    const admin = Keypair.random().publicKey();
    const signers = [Keypair.random(), Keypair.random()];
    const { server, sent, looked } = fakeServer(simulated(1000n));

    const result = await invoke(server, {
      contractId: CONTRACT,
      method: 'pause',
      source: admin,
      signers,
    });

    assert.equal(sent.length, 1);
    const tx = sent[0] as Transaction;
    assert.equal(tx.source, admin);
    // 100 inclusion + 1000 resource raised by 30%, the resource fee counted once.
    assert.equal(tx.fee, '1400');
    assert.equal(tx.signatures.length, 2);
    for (const [i, signer] of signers.entries()) {
      const signature = tx.signatures[i]?.signature;
      assert.ok(signature);
      assert.ok(signer.verify(tx.hash(), signature.toBytes()), `signature ${i}`);
    }
    assert.match(result.hash, /^[0-9a-f]{64}$/);
    assert.equal(result.hash, xdr.encodeBytes(tx.hash(), 'hex'));
    assert.deepEqual(looked, [result.hash]);
    assert.equal(result.feeCharged, 1234n);
  });

  it('sends nothing for a call that simulation refuses, and keeps the code', async () => {
    const { server, sent } = fakeServer('HostError: Error(Contract, #306)');
    await assert.rejects(
      invoke(server, { contractId: CONTRACT, method: 'buy', signers: [Keypair.random()] }),
      (e: unknown) =>
        e instanceof CallFailed && e.stage === 'simulation' && /Contract, #306/.test(e.message),
    );
    assert.deepEqual(sent, []);
  });
});
