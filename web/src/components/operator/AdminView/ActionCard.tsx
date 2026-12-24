'use client';

import { useState } from 'react';
import { TxFeedback } from '@/components/tx/TxFeedback';
import { Button } from '@/components/UI/Button';
import type { TxState, useTxAction } from '@/hooks/useTxAction';
import type { AdminState } from '@/lib/stellar';
import styles from './AdminView.module.scss';
import { type AdminAction, actionLabel } from './actions';

const IDLE: TxState<string> = { step: 'idle' };

/** "Open or close (`set_available`)." with the backticked part set as code. */
function WithCode({ text }: { text: string }) {
  const parts: { at: number; text: string; code: boolean }[] = [];
  let at = 0;
  text.split('`').forEach((part, i) => {
    parts.push({ at, text: part, code: i % 2 === 1 });
    at += part.length + 1;
  });
  return <>{parts.map((p) => (p.code ? <code key={p.at}>{p.text}</code> : p.text))}</>;
}

interface Props {
  action: AdminAction;
  /** The connected key, which every call names as its caller. */
  address: string;
  /** null until the contract state has been read. */
  state: AdminState | null;
  /** The connected key can send this action at all. */
  allowed: boolean;
  /** The console's one transaction slot: a call from any card blocks the rest. */
  tx: ReturnType<typeof useTxAction<string>>;
}

/** One switch of the operator console, built from its description in actions.ts. */
export function ActionCard({ action, address, state, allowed, tx }: Props) {
  const [value, setValue] = useState('');
  const running = tx.state.step === 'signing' ? tx.state.meta : null;
  // The outcome is shown on the card whose button produced it.
  const ranBy = tx.state.step === 'idle' ? null : tx.state.meta;
  const mine = action.buttons.some((b) => b.id === ranBy);

  return (
    <div className={styles.action}>
      <span className={styles.actionTitle}>{action.title}</span>
      {action.text.map((paragraph) => (
        <span key={paragraph} className={styles.actionText}>
          <WithCode text={paragraph} />
        </span>
      ))}
      <div className={styles.actionRow}>
        {action.field && (
          <input
            className={styles.input}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={action.field.placeholder}
            inputMode={action.field.inputMode}
            aria-label={action.field.label}
          />
        )}
        {action.buttons.map((button) => {
          const call = button.call(address, value);
          const done = state !== null && button.done?.(state) === true;
          return (
            <Button
              key={button.id}
              variant={button.quiet ? 'secondary' : 'gradient'}
              className={styles.rowButton}
              loading={running === button.id}
              // Every switch waits on an unknown outcome, not only the one that
              // produced it: the console has one transaction slot, and a call
              // from another card would replace the warning with its own result.
              disabled={tx.busy || tx.unresolved || !allowed || call === null || done}
              onClick={() => {
                if (call) void tx.run(call, button.id);
              }}
            >
              {running === button.id
                ? tx.label
                : done && button.doneLabel
                  ? button.doneLabel
                  : button.label}
            </Button>
          );
        })}
      </div>
      {/* Always mounted, so its live region exists before the first phase. */}
      <TxFeedback
        state={mine ? tx.state : IDLE}
        onRecheck={tx.recheck}
        success={(id) => `${actionLabel(id)} — confirmed.`}
      />
    </div>
  );
}
