'use client';

import { EmptyCard, EmptyText } from '@/components/UI/EmptyCard';
import { LoadError } from '@/components/UI/Notice';
import { ConnectCard } from '@/components/wallet/ConnectCard';
import { DEPLOYMENT, PAYMENT_ASSET } from '@/config/deployment';
import { EXPLORER } from '@/config/network';
import { useTxAction } from '@/hooks/useTxAction';
import { useWallet } from '@/hooks/useWallet';
import { batchNotice } from '@/lib/events';
import { formatTime, shortAddress } from '@/lib/format';
import { hasConsoleAccess } from '@/lib/stellar';
import { readFailure, useAdminFeed, useAdminState } from '@/queries/chain';
import { ActionCard } from './ActionCard';
import styles from './AdminView.module.scss';
import { ADMIN_ONLY, PANELS, type Signer, STATS } from './actions';

const ADMIN = DEPLOYMENT.accounts.admin;
const OPERATOR = DEPLOYMENT.accounts.operator;
const { quorum, signers } = DEPLOYMENT.governance;

const CONTRACTS: { name: string; id: string }[] = [
  { name: 'Compliance registry', id: DEPLOYMENT.contracts.registry },
  { name: 'Share token', id: DEPLOYMENT.contracts.shareToken },
  { name: 'Asset sale', id: DEPLOYMENT.contracts.assetSale },
  { name: 'Asset exchange', id: DEPLOYMENT.contracts.exchange },
  { name: 'Rewards distributor', id: DEPLOYMENT.contracts.rewards },
];

/** Operator console: the switches one hot key holds, and the state behind them. */
export function AdminView() {
  const { status, address } = useWallet();
  /** One transaction at a time across the console; `meta` is the button's id. */
  const tx = useTxAction<string>();

  const isOperator = address === OPERATOR;
  const isAdminAccount = address === ADMIN;
  // Read only for the two keys this page opens for.
  const stateQuery = useAdminState(isOperator || isAdminAccount);
  const state = stateQuery.data ?? null;
  const feedQuery = useAdminFeed(isOperator || isAdminAccount);
  const feedBatch = feedQuery.data ?? null;
  const feed = feedBatch?.items ?? null;
  const feedNotice = feedBatch && batchNotice(feedBatch);

  if (status !== 'connected' || !address) {
    return (
      <main className={styles.layout}>
        <ConnectCard title='Admin' text='Connect the operator wallet to manage the contracts.' />
      </main>
    );
  }

  if (!hasConsoleAccess(address)) {
    return (
      <main className={styles.layout}>
        <EmptyCard title='Not a role on this deployment'>
          <EmptyText>
            Two keys run this asset and neither is the one you connected. Every action on this page
            is enforced on-chain by <code>require_auth</code> against the contract&rsquo;s stored
            roles, so a different wallet cannot execute them even with the page open.
          </EmptyText>
          <EmptyText>
            Operator (this page): <code>{OPERATOR}</code>
          </EmptyText>
          <EmptyText>
            Admin, {quorum}-of-{signers} multisig: <code>{ADMIN}</code>
          </EmptyText>
        </EmptyCard>
      </main>
    );
  }

  const allowed: Record<Signer, boolean> = {
    operator: isOperator,
    'any-account': !isAdminAccount,
  };
  // The roles come off the registry, not out of the deployment file this build
  // was compiled against. If they disagree, a role was rotated since and the
  // buttons below would be aimed at the wrong key.
  const stale = state !== null && state.roles.operator !== OPERATOR;
  const stateError = readFailure(stateQuery, 'the contract state');
  const feedError = feed === null ? readFailure(feedQuery, 'the contract events') : null;

  return (
    <main className={styles.layout}>
      {stale && (
        <EmptyCard title='This build is out of date'>
          <EmptyText>
            The registry names <code>{state.roles.operator}</code> as its operator, and this build
            was compiled against <code>{OPERATOR}</code>. The operator was rotated on-chain since:
            set <code>accounts.operator</code> in <code>deployments/testnet.json</code> to the
            address the contracts name, and rebuild this app. Do not redeploy the contracts for this
            — that would create five new ones.
          </EmptyText>
        </EmptyCard>
      )}

      {isAdminAccount && (
        <EmptyCard title='This is the multisig account'>
          <EmptyText>
            You connected the admin account itself. Its master key carries weight 0, so a signature
            from it counts for nothing; the {signers} signers are separate keys, and every admin
            call needs {quorum} of them. A browser wallet holding one signer key can supply one
            signature at most, so this console deliberately offers no admin actions; each is listed
            below with the command that runs it. The state below is live; the buttons are the
            operator&rsquo;s.
          </EmptyText>
        </EmptyCard>
      )}

      {stateError && <LoadError message={stateError} onRetry={stateQuery.refetch} />}

      <div className={styles.stats}>
        {STATS.map((stat) => (
          <div key={stat.label} className={styles.stat}>
            <span className={styles.statLabel}>{stat.label}</span>
            <span className={styles.statValue}>{state ? stat.value(state) : '…'}</span>
          </div>
        ))}
      </div>

      {PANELS.map((panel) => (
        <section key={panel.title} className={styles.panel}>
          <h3 className={styles.panelTitle}>
            {panel.title} <span className={styles.panelHint}>{panel.hint}</span>
          </h3>
          <div className={styles.actions}>
            {panel.actions.map((action) => (
              <ActionCard
                key={action.title}
                action={action}
                address={address}
                state={state}
                allowed={allowed[action.signer]}
                tx={tx}
              />
            ))}
          </div>
        </section>
      ))}

      <section className={styles.panel}>
        <h3 className={styles.panelTitle}>
          Held by the {quorum}-of-{signers} admin
          <span className={styles.panelHint}>not reachable from a browser wallet</span>
        </h3>
        <p className={styles.actionText}>
          The admin is a Stellar account with {signers} signers, a medium threshold of {quorum} and
          a master key of weight 0 — enforced by the network, not by this page.{' '}
          <a href={`${EXPLORER}/account/${ADMIN}`} target='_blank' rel='noreferrer'>
            see its signers ↗
          </a>
        </p>
        <div className={styles.actions}>
          {ADMIN_ONLY.map((item) => (
            <div key={item.title} className={styles.action}>
              <span className={styles.actionTitle}>{item.title}</span>
              <span className={styles.actionText}>{item.text}</span>
              <code className={styles.actionText}>{item.how}</code>
            </div>
          ))}
        </div>
      </section>

      <section className={styles.panel}>
        <h3 className={styles.panelTitle}>
          All transactions{' '}
          <span className={styles.panelHint}>
            sale, exchange and rewards events, ~24h · payments in {PAYMENT_ASSET.code}
          </span>
        </h3>
        {feedNotice && <p className={styles.actionText}>{feedNotice}</p>}
        {feedError ? (
          <LoadError message={feedError} onRetry={feedQuery.refetch} />
        ) : feed === null ? (
          <p className={styles.actionText}>Reading contract events from Soroban RPC…</p>
        ) : feed.length === 0 ? (
          <p className={styles.actionText}>No contract activity in the last 24 hours.</p>
        ) : (
          <ul className={styles.feed}>
            {feed.map((e) => (
              // The event id: two events of one transaction can share a name
              // and every actor, and then the hash, name and actors collide.
              <li key={e.id} className={styles.row}>
                <span className={styles.rowName}>{e.name}</span>
                <span className={styles.rowActors}>
                  {e.actors.map((a) => shortAddress(a)).join(' → ') || '—'}
                </span>
                <span className={styles.rowData}>
                  {e.data.join(' · ') || '—'}
                  {/* A layout this build does not know: its amounts are stroops. */}
                  {!e.inUnits &&
                    e.data.length > 0 &&
                    ` (raw: any ${PAYMENT_ASSET.code} amount is in stroops)`}
                </span>
                <time className={styles.rowTime} dateTime={e.closedAt}>
                  {formatTime(e.closedAt)}
                </time>
                <a
                  className={styles.rowLink}
                  href={`${EXPLORER}/tx/${e.txHash}`}
                  target='_blank'
                  rel='noreferrer'
                >
                  tx ↗
                </a>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className={styles.panel}>
        <h3 className={styles.panelTitle}>Deployed contracts</h3>
        <div className={styles.contracts}>
          {CONTRACTS.map((c) => (
            <div key={c.id} className={styles.contractRow}>
              <span className={styles.contractName}>{c.name}</span>
              <span className={styles.contractId}>{c.id}</span>
              <a
                className={styles.rowLink}
                href={`${EXPLORER}/contract/${c.id}`}
                target='_blank'
                rel='noreferrer'
              >
                explorer ↗
              </a>
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}
