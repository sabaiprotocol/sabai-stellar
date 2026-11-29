import { Address, Keypair, nativeToScVal } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';
import { type AdminState, DEPLOYMENT } from '@/lib/stellar';
import { type AdminButton, actionLabel, PANELS, parseOrderId, STATS } from './actions';

const WHO = Keypair.random().publicKey();
const { assetSale, exchange, rewards, registry } = DEPLOYMENT.contracts;

const buttons = PANELS.flatMap((panel) =>
  panel.actions.flatMap((action) => action.buttons.map((button) => ({ action, button }))),
);

function button(id: string): AdminButton {
  const found = buttons.find((b) => b.button.id === id);
  if (!found) throw new Error(`no button ${id}`);
  return found.button;
}

const state = (over: Partial<AdminState> = {}): AdminState => ({
  sale: {
    priceStroops: 1_000_000_000n,
    remaining: 600n,
    forSale: 600n,
    available: true,
    commissionBps: 200,
    buybackDiscountBps: 500,
  },
  buybackPool: 5_000_000_000n,
  exchange: {
    commissionBps: 250,
    minRateStroops: 500_000_000n,
    maxRateStroops: 2_000_000_000n,
    available: false,
  },
  openOrders: 2,
  escrowedShares: 7n,
  rewardsDeposited: 10_000_000_000n,
  rewardsPool: 4_000_000_000n,
  rewardsOutstanding: 3_500_000_000n,
  totalSupply: 1_000n,
  issued: true,
  paused: false,
  roles: { admin: WHO, operator: WHO, pendingAdmin: null },
  ...over,
});

describe('parseOrderId', () => {
  it.each([
    ['0', 0n],
    ['42', 42n],
    ['  7 ', 7n],
    [(2n ** 64n - 1n).toString(), 2n ** 64n - 1n],
  ])('%j -> %d', (input, id) => {
    expect(parseOrderId(input)).toBe(id);
  });

  it.each(['', 'abc', '-1', '1.5', '1e3', (2n ** 64n).toString()])('refuses %j', (input) => {
    expect(parseOrderId(input)).toBeNull();
  });
});

describe('the admin console', () => {
  it('gives every button its own id', () => {
    const ids = buttons.map((b) => b.button.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('builds each switch against the contract that owns it', () => {
    const target = (id: string, value = '') => {
      const call = button(id).call(WHO, value);
      return call && { contractId: call.contractId, method: call.method };
    };
    expect(target('halt')).toEqual({ contractId: registry, method: 'pause' });
    expect(target('open-sale')).toEqual({ contractId: assetSale, method: 'set_available' });
    expect(target('close-sale')).toEqual({ contractId: assetSale, method: 'set_available' });
    expect(target('open-exchange')).toEqual({ contractId: exchange, method: 'set_available' });
    expect(target('pause-exchange')).toEqual({ contractId: exchange, method: 'set_available' });
    expect(target('force-cancel', '3')).toEqual({ contractId: exchange, method: 'close_order_by' });
    expect(target('deposit', '50')).toEqual({ contractId: rewards, method: 'deposit' });
    expect(target('fund-buyback', '500')).toEqual({
      contractId: assetSale,
      method: 'fund_buyback',
    });
  });

  it('encodes the value typed into the field', () => {
    const deposit = button('deposit').call(WHO, '12.5');
    expect(deposit?.args.map((a) => a.toXDR('base64'))).toEqual(
      [Address.fromString(WHO).toScVal(), nativeToScVal(125_000_000n, { type: 'i128' })].map((a) =>
        a.toXDR('base64'),
      ),
    );
  });

  it('builds no call while a field holds something the contract would refuse', () => {
    for (const { action, button: b } of buttons) {
      if (!action.field) continue;
      // Zero is a valid order id but never a valid amount.
      const refused = action.field.inputMode === 'decimal' ? ['0', '0.0'] : [];
      for (const value of ['', '   ', 'abc', '-5', '1e3', ...refused]) {
        expect(b.call(WHO, value), `${b.id} with ${JSON.stringify(value)}`).toBeNull();
      }
    }
  });

  it('switches off the button for the state the contract is already in', () => {
    const live = state();
    expect(button('open-sale').done?.(live)).toBe(true);
    expect(button('close-sale').done?.(live)).toBe(false);
    expect(button('open-exchange').done?.(live)).toBe(false);
    expect(button('pause-exchange').done?.(live)).toBe(true);
    expect(button('halt').done?.(live)).toBe(false);
    expect(button('halt').done?.(state({ paused: true }))).toBe(true);
  });

  it('names a button by its action for the result line', () => {
    expect(actionLabel('halt')).toBe('Halt every movement of shares: Halt');
    expect(actionLabel('unknown')).toBe('unknown');
  });

  it('prints every stat from the state alone', () => {
    const printed = Object.fromEntries(STATS.map((s) => [s.label, s.value(state())]));
    expect(printed['Held / supply']).toBe('400 / 1000');
    expect(printed['Commission sale / market']).toBe('2% / 2.5%');
    expect(printed['Rewards pool / owed']).toBe('400 / 350 XLM');
    expect(printed['Handover pending']).toBe('no');
  });
});
