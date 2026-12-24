import { OutcomeUnknown } from '@sabai/soroban';
import { describe, expect, it } from 'vitest';
import { declinedMessage } from '@/lib/format';
import type { TxPhase } from '@/lib/tx';
import { SigningError } from '@/lib/wallet/port';
import { type LastTx, runTx, type TxState, visibleTx } from '.';

const HASH = 'cd'.repeat(32);
const ALICE = 'GALICE';
const BOB = 'GBOB';

/** Run one call through `runTx`, recording every state and every refresh. */
async function record(
  attempt: (onPhase: (phase: TxPhase) => void) => Promise<string>,
): Promise<{ result: string | null; states: TxState<string>[]; refreshes: number }> {
  const states: TxState<string>[] = [];
  let refreshes = 0;
  const result = await runTx(
    'buy-3',
    attempt,
    (tx) => states.push(tx),
    () => {
      refreshes++;
    },
  );
  return { result, states, refreshes };
}

/** A call that goes through every phase, then ends as `end` says. */
const through =
  (end: () => Promise<string>) =>
  async (onPhase: (phase: TxPhase) => void): Promise<string> => {
    onPhase('preparing');
    onPhase('signing');
    onPhase('settling');
    return end();
  };

describe('runTx', () => {
  it('reports each phase, then the confirmed hash, and refreshes the reads', async () => {
    const { result, states, refreshes } = await record(through(async () => HASH));
    expect(result).toBe(HASH);
    expect(states.map((s) => (s.step === 'signing' ? s.phase : s.step))).toEqual([
      'preparing',
      'signing',
      'settling',
      'done',
    ]);
    expect(refreshes).toBe(1);
  });

  it('refreshes after a call that failed on-chain: its fee was paid all the same', async () => {
    const { states, refreshes } = await record(
      through(async () => {
        throw new Error('Transaction failed on-chain: Error(Contract, #309)');
      }),
    );
    expect(states.at(-1)).toMatchObject({ step: 'error', meta: 'buy-3' });
    expect(refreshes).toBe(1);
  });

  it('keeps an unknown outcome apart from a failure, with its hash, and refreshes', async () => {
    const { result, states, refreshes } = await record(
      through(async () => {
        throw new OutcomeUnknown(HASH, 1_800_000_000);
      }),
    );
    expect(result).toBeNull();
    expect(states.at(-1)).toMatchObject({
      step: 'unknown',
      hash: HASH,
      validUntil: 1_800_000_000,
      meta: 'buy-3',
    });
    expect(refreshes).toBe(1);
  });

  it('refreshes nothing when the call never left the wallet', async () => {
    const { states, refreshes } = await record(async (onPhase) => {
      onPhase('preparing');
      onPhase('signing');
      throw new SigningError('Freighter', 'The user rejected this request.', true);
    });
    expect(states.at(-1)).toEqual({
      step: 'error',
      message: declinedMessage('Freighter'),
      meta: 'buy-3',
    });
    expect(refreshes).toBe(0);
  });
});

describe('visibleTx', () => {
  const done: TxState<string> = { step: 'done', hash: HASH, meta: 'buy-3' };
  const last = (by: string, tx: TxState<string>): LastTx<string> => ({ by, tx });

  it('shows the signer its own outcome', () => {
    expect(visibleTx(last(ALICE, done), ALICE)).toBe(done);
  });

  it('hides an outcome from another wallet the user switched to', () => {
    expect(visibleTx(last(ALICE, done), BOB)).toEqual({ step: 'idle' });
  });

  it('keeps an outcome that lands after the wallet disconnected or left the network', () => {
    expect(visibleTx(last(ALICE, done), null)).toBe(done);
    const unknown: TxState<string> = {
      step: 'unknown',
      message: 'Look it up before trying again.',
      hash: HASH,
      validUntil: 1,
      meta: 'buy-3',
    };
    expect(visibleTx(last(ALICE, unknown), null)).toBe(unknown);
  });

  it('keeps a call in flight visible whoever is connected', () => {
    const signing: TxState<string> = { step: 'signing', phase: 'settling', meta: 'buy-3' };
    expect(visibleTx(last(ALICE, signing), BOB)).toBe(signing);
  });
});
