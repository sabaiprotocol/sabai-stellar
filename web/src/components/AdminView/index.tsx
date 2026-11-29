'use client';

import { ConnectCard } from '@/components/ConnectCard';
import { EmptyCard, EmptyText } from '@/components/UI/EmptyCard';
import { LoadError } from '@/components/UI/Notice';
import { useWallet } from '@/components/WalletProvider';
import { readFailure, useAdminFeed, useAdminState } from '@/hooks/useChainData';
import { useTxAction } from '@/hooks/useTxAction';
import { shortAddress } from '@/lib/format';
import { DEPLOYMENT, EXPLORER, hasConsoleAccess } from '@/lib/stellar';
import { ActionCard } from './ActionCard';
import styles from './AdminView.module.scss';
import { PANELS, type Signer, STATS } from './actions';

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

/**
 * Everything the multisig admin holds and this page therefore cannot run.
 *
 * They are listed rather than hidden. A console that only shows what the
 * connected key can do makes the boundary invisible, and the boundary is the
 * interesting part: a browser wallet supplies one signature, and each of these
 * needs two of three.
 */
const ADMIN_ONLY: { title: string; text: string; how: string }[] = [
  {
    title: 'Lift the halt',
    text: 'Halting is one hot signature; starting the asset again is not. Being wrong about stopping costs an hour of downtime, being wrong about restarting can cost an investor their money.',
    how: 'npm run admin -- resume',
  },
  {
    title: 'Change the share price',
    text: 'A price of one stroop empties the inventory into whoever notices first, so a stolen operator key would be worth the whole tranche.',
    how: 'npm run admin -- set-price 120',
  },
  {
    title: 'Withdraw from the buyback pool',
    text: 'The only entrypoint in the sale that moves money outward.',
    how: 'npm run admin -- withdraw-buyback 100',
  },
  {
    title: 'Issue or confiscate shares',
    text: 'The issuance already ran and can never run again, whoever signs. A forced revocation returns shares to the treasury address fixed at deployment.',
    how: 'share_token.mint / revoke_shares, 2-of-3',
  },
  {
    title: 'Replace the contract code, or hand the admin role on',
    text: 'An upgrade re-points a contract at wasm already installed on the network. A handover names a successor who then has to sign for it themselves.',
    how: 'npm run governance-drill',
  },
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
  const feed = feedQuery.data?.items ?? null;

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
            was compiled against <code>{OPERATOR}</code>. Re-run <code>npm run deploy</code> or
            update <code>deployments/testnet.json</code>.
          </EmptyText>
        </EmptyCard>
      )}

      {isAdminAccount && (
        <EmptyCard title='This is the multisig account'>
          <EmptyText>
            You connected the admin account itself. Its master key carries weight 0 and its medium
            threshold is {quorum}, so Freighter can produce one of the {quorum} signatures every
            admin call needs and the network will refuse anything sent from here. The state below is
            live; the buttons are the operator&rsquo;s.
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
          All transactions <span className={styles.panelHint}>every contract event, ~24h</span>
        </h3>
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
                <span className={styles.rowData}>{e.data.join(' · ') || '—'}</span>
                <span className={styles.rowTime}>
                  {new Date(e.closedAt).toLocaleTimeString('en-GB', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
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
