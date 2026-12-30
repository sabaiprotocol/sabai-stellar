import { setTimeout as sleep } from 'node:timers/promises';
import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { describeEvent } from '@sabai/soroban';
import { errorText } from '../../common/redact.ts';
import {
  type EventsPage,
  LedgerRangeError,
  PAGE_LIMIT,
  type PageStart,
  StellarRpc,
} from '../../infra/stellar/stellar-rpc.ts';
import { DeploymentService } from '../deployment/deployment.service.ts';
import type { ActiveDeployment } from '../deployment/deployment.store.ts';
import { CursorMovedError, type Gap, IndexerStore, type PageToSave } from './indexer.store.ts';
import { completedLedger, decideRange, type Position } from './ledger-position.ts';
import { checkPage } from './page-check.ts';

/** The pause at the end of the network. A ledger closes in about 5 seconds. */
export const TIP_PAUSE_MS = 5_000;
/** The pause between two looks for a new deployment record after a reset. */
export const STOPPED_PAUSE_MS = 60_000;
const FIRST_RETRY_MS = 1_000;
const LAST_RETRY_MS = 60_000;

/** Reads the events of the active deployment, page after page, for as long as it runs. */
@Injectable()
export class IndexerService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(IndexerService.name);
  private readonly stop = new AbortController();
  private loop: Promise<void> = Promise.resolve();
  private deployment: ActiveDeployment | undefined;

  constructor(
    private readonly rpc: StellarRpc,
    private readonly deployments: DeploymentService,
    private readonly store: IndexerStore,
  ) {}

  onApplicationBootstrap(): void {
    this.loop = this.run();
  }

  /** Ends the request that waits, lets a transaction finish, and returns. */
  async onModuleDestroy(): Promise<void> {
    this.stop.abort();
    await this.loop;
  }

  private async run(): Promise<void> {
    const { signal } = this.stop;
    for (let failures = 0; !signal.aborted; ) {
      let pause: number;
      try {
        pause = await this.step();
        failures = 0;
      } catch (error) {
        if (signal.aborted) return;
        pause = Math.min(FIRST_RETRY_MS * 2 ** failures++, LAST_RETRY_MS);
        this.logger.warn(`Try again in ${pause / 1_000} s: ${errorText(error)}`);
      }
      if (pause > 0) await sleep(pause, undefined, { signal }).catch(() => {});
    }
  }

  /** Reads one page. Returns the milliseconds to wait before the next one. */
  async step(): Promise<number> {
    this.deployment ??= await this.deployments.sync();
    const position = await this.store.position(this.deployment.id);
    if (position.isStopped) {
      const { id } = this.deployment;
      this.deployment = await this.deployments.sync();
      if (this.deployment.id !== id) return 0;
      this.logger.error('Stopped: the network was reset. Waiting for a new deployment record');
      return STOPPED_PAUSE_MS;
    }

    if (position.cursor !== null) return this.read(position, { cursor: position.cursor }, null);
    if (position.lastLedger !== null) {
      return this.read(position, { startLedger: position.lastLedger + 1 }, null);
    }
    // The deployment record does not say where the contracts start.
    const { oldestLedger } = await this.rpc.health(this.stop.signal);
    // The first ledger of a network is 1. Nothing can be before it.
    const gap = oldestLedger > 1 ? { from: null, to: oldestLedger - 1 } : null;
    return this.read(position, { startLedger: oldestLedger }, gap);
  }

  private async read(position: Position, start: PageStart, gap: Gap | null): Promise<number> {
    const { contracts } = this.current();
    let page: EventsPage;
    try {
      page = await this.rpc.events(Object.values(contracts), start, this.stop.signal);
    } catch (error) {
      if (!(error instanceof LedgerRangeError) || gap !== null) throw error;
      return this.outOfRange(position, error);
    }
    return this.save(position, start, page, gap);
  }

  private async outOfRange(position: Position, range: LedgerRangeError): Promise<number> {
    const health = await this.rpc.health(this.stop.signal);
    const next = (position.lastLedger ?? 0) + 1;
    const decision = decideRange({
      next,
      oldest: range.oldest,
      latest: range.latest,
      healthLatest: health.latestLedger,
      healthAgeSeconds: Date.now() / 1_000 - health.latestLedgerCloseTime,
    });
    if (decision.action === 'wait') {
      this.logger.warn(`Waiting: the next ledger is ${next}, and ${range.message}`);
      return TIP_PAUSE_MS;
    }
    if (decision.action === 'reset') {
      this.logger.error(`The network was reset: the next ledger is ${next}, and ${range.message}`);
      await this.store.stopAfterReset(this.current().id, next);
      return 0;
    }
    // The gap goes into the database together with the page after it. If the
    // range moved again, nothing is saved, and the next step finds the full gap.
    const { startLedger, gap } = decision;
    const page = await this.rpc.events(
      Object.values(this.current().contracts),
      { startLedger },
      this.stop.signal,
    );
    if (gap) this.logger.error(`Events are lost: RPC has no ledgers ${gap.from} - ${gap.to}`);
    return this.save(position, { startLedger }, page, gap);
  }

  private async save(
    position: Position,
    start: PageStart,
    page: EventsPage,
    gap: Gap | null,
  ): Promise<number> {
    const { id: deploymentId, contracts } = this.current();
    const { cursor, latestLedger } = page;
    // A node that is behind can give an older cursor. The same cursor means that
    // no ledger closed. Neither is progress, so the time of the last progress
    // does not change, and the API shows that the data is old.
    if (position.cursor !== null && cursor <= position.cursor) return TIP_PAUSE_MS;
    checkPage(page, Object.values(contracts), start);

    const events = page.events.map((raw) => ({
      raw,
      described: describeEvent(contracts, {
        contractId: raw.contractId,
        topics: raw.topic,
        value: raw.value,
      }),
    }));
    const lastLedger = completedLedger(cursor);
    try {
      const added = await this.store.savePage({
        deploymentId,
        from: position,
        to: { cursor, lastLedger, latestLedger },
        events,
        gap,
      });
      if (added > 0) this.logger.log(`Saved ${added} events up to ledger ${lastLedger}`);
    } catch (error) {
      if (!(error instanceof CursorMovedError)) throw error;
      this.logger.warn(error.message);
      return TIP_PAUSE_MS;
    }
    this.warnNotDecoded(events);
    const isTip = lastLedger >= latestLedger - 1 && page.events.length < PAGE_LIMIT;
    return isTip ? TIP_PAUSE_MS : 0;
  }

  /** One line for each page, because one page can have many such events. */
  private warnNotDecoded(events: PageToSave['events']): void {
    const [first, ...others] = events.filter(({ described }) => described.status !== 'decoded');
    if (!first) return;
    const { raw, described } = first;
    const reason = described.status === 'failed' ? `: ${described.reason}` : '';
    const more = others.length > 0 ? ` (and ${others.length} more in this page)` : '';
    this.logger.warn(`Event ${raw.id} (${described.name}) is ${described.status}${reason}${more}`);
  }

  private current(): ActiveDeployment {
    if (!this.deployment) throw new Error('there is no active deployment');
    return this.deployment;
  }
}
