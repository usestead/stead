import { and, desc, eq, isNotNull, or, sql } from 'drizzle-orm';
import { Inject, Injectable } from '@nestjs/common';

import { ChatsRepository } from '../chats/chats-repository';
import type { AuthoredContextItemPart } from '../chats/context-item';
import {
  type Chat,
  type ChatModelSelection,
  type ChatDelivery,
  type Run,
  messages,
  runEvents,
  runs,
} from '../db/schema';
import {
  TenantDbService,
  type Db,
  type TenantRunner,
} from '../db/tenant-db.service';
import {
  assignBatch,
  isMonitorOnlyTrigger,
  completeBatch,
  couldBeUndispatchedMonitorWake,
} from './job-notices/monitor-batch-store';
import {
  debitMonitorWake,
  nextMonitorWakeAt,
} from './job-notices/monitor-wake-allowance';
import { JobNoticeRunService } from './job-notice-run.service';
import { MonitorRegistry } from './monitor-registry';
import {
  type AttachMonitor,
  type MonitorBatch,
  type MonitorScope,
} from './monitor-source';
import { isTerminalRunStatus } from './run-status';
import { RunsRepository } from './runs-repository';

type Trigger = {
  readonly chatId: string;
  readonly userId: string;
  readonly runId: string;
  readonly userMessage: { readonly id: string };
};

type PreparedNotice = Awaited<ReturnType<MonitorBatch['prepare']>> & {
  readonly monitorId: string;
  readonly deliveryId: string;
  readonly revision: string;
};

export const monitorDelayReasons = [
  'batch_window',
  'run_active',
  'awaiting_jobs',
  'awaiting_quota',
  'wake_limit',
  'run_unavailable',
] as const;

export type MonitorDelayReason = (typeof monitorDelayReasons)[number];

@Injectable()
export class MonitorRunService {
  constructor(
    @Inject(TenantDbService)
    private readonly tenantDb: TenantRunner,
    @Inject(MonitorRegistry)
    private readonly source: Pick<
      MonitorRegistry,
      'attach' | 'batches' | 'hasRetirable'
    >,
    @Inject(JobNoticeRunService)
    private readonly hostRuns: Pick<
      JobNoticeRunService,
      | 'createHostRun'
      | 'resolveMonitorRunSettings'
      | 'dispatchHostRun'
      | 'startAfterRunCompletion'
    >,
  ) {}

  readonly attach: AttachMonitor = (context, input) =>
    this.source.attach(context, input);

  async recheckOrdinarySettlement(
    tx: Db,
    run: Run,
    emptyMonitorTrigger: boolean | undefined,
  ): Promise<void> {
    if (run.cancelRequestedAt !== null) return;

    if (
      !couldBeUndispatchedMonitorWake(run) &&
      !(emptyMonitorTrigger && run.status === 'completed')
    )
      return;

    await this.hostRuns.startAfterRunCompletion(tx, {
      chatId: run.chatId,
      ownerUserId: run.userId,
    });
  }

  async pendingSources(tx: Db, scope: MonitorScope) {
    const batches = await this.source.batches(tx, scope, new Date(), {
      includeUnready: true,
    });

    return new Map(
      batches.map(({ delivery, monitorId, source }) => [
        delivery.id,
        { id: monitorId, source },
      ]),
    );
  }

  async inspectionDelay(
    tx: Db,
    chat: Chat,
    now: Date,
  ): Promise<MonitorDelayReason | null> {
    const scope = { chatId: chat.id, ownerUserId: chat.ownerUserId };

    const latest = await new RunsRepository(tx).findLatestByChatId(
      scope.chatId,
      scope.ownerUserId,
    );

    const blocked = (await nextMonitorWakeAt(tx, scope, now)) > now;

    if (
      latest?.status === 'completed' &&
      !blocked &&
      !(await this.resolveRunSettings(tx, scope, chat.modelSelection, now))
    )
      return 'run_unavailable';

    return monitorDelay(latest?.status, blocked);
  }

  async tryIdle(
    scope: MonitorScope,
    wake: { monitorId: string; due: number },
  ): Promise<void> {
    await this.tenantDb.runAs(scope.ownerUserId, async (tx) => {
      const chats = new ChatsRepository(tx);
      const chat = await chats.lock(scope.chatId, scope.ownerUserId);

      if (!chat || chat.archivedAt !== null) return;

      const now = await chats.transactionNow();

      const monitored = await this.source.batches(tx, scope, now, {
        monitorId: wake.monitorId,
      });

      const source = monitored.find(
        (batch) =>
          batch.monitorId === wake.monitorId &&
          batch.eligibleAt.getTime() <= wake.due,
      );

      if (!source) return;

      const latest = await new RunsRepository(tx).findLatestByChatId(
        scope.chatId,
        scope.ownerUserId,
      );

      if (latest?.status !== 'completed') {
        if (latest && !isTerminalRunStatus(latest.status))
          await source.retry(tx, new Date(now.getTime() + 5000));

        return;
      }

      const allowance = await nextMonitorWakeAt(tx, scope, now);

      if (allowance > now) {
        await source.retry(tx, allowance);

        return;
      }

      await this.startMonitoringRun(tx, chat.modelSelection, source, now);
    });
  }

  private async startMonitoringRun(
    tx: Db,
    stored: ChatModelSelection | null,
    batch: MonitorBatch,
    now: Date,
  ): Promise<void> {
    const scope = batch.delivery;

    const resolved = await this.resolveRunSettings(tx, scope, stored, now);

    if (!resolved) {
      await batch.retry(tx, new Date(now.getTime() + 60_000));

      return;
    }

    const run = await this.hostRuns.createHostRun(tx, scope, resolved, {
      origin: 'owner',
    });

    await assignBatch(tx, scope, {
      id: batch.delivery.id,
      runId: run.runId,
      messageId: run.userMessage.id,
    });
    await debitMonitorWake(tx, scope, now);
    await this.hostRuns.dispatchHostRun(tx, run);
  }

  private async resolveRunSettings(
    tx: Db,
    scope: MonitorScope,
    stored: ChatModelSelection | null,
    now: Date,
  ) {
    const mode = await latestOwnerMode(tx, scope);

    return mode === undefined
      ? undefined
      : this.hostRuns.resolveMonitorRunSettings(mode, stored, now);
  }

  async hasEligible(tx: Db, scope: MonitorScope): Promise<boolean> {
    return (await this.currentBatches(tx, scope)).length > 0;
  }

  /**
   * Every step boundary asks, so a Chat without monitors answers from one read
   * and takes no lock. An attach that commits after that read has no batch yet:
   * its first batch needs a later observation, and the next boundary sees it.
   */
  private async currentBatches(
    tx: Db,
    scope: MonitorScope,
  ): Promise<Array<MonitorBatch>> {
    if (!(await this.source.hasRetirable(tx, scope))) return [];

    const chat = await new ChatsRepository(tx).lock(
      scope.chatId,
      scope.ownerUserId,
    );

    return !chat || chat.archivedAt !== null
      ? []
      : this.source.batches(tx, scope, new Date());
  }

  readonly boundaryItems = async (
    tx: Db,
    scope: MonitorScope,
    only: boolean,
  ): Promise<Array<ChatDelivery>> => {
    const now = new Date();
    const source = await this.source.batches(tx, scope, now);

    if (
      !source.length ||
      (only && (await nextMonitorWakeAt(tx, scope, now)) > now)
    )
      return [];

    if (only) await debitMonitorWake(tx, scope, now);

    return source.map(({ delivery }) => delivery);
  };

  async isMonitorOnlyTrigger(trigger: Trigger): Promise<boolean> {
    return this.tenantDb.runAs(trigger.userId, (tx) =>
      isMonitorOnlyTrigger(tx, ownerOf(trigger), {
        runId: trigger.runId,
        messageId: trigger.userMessage.id,
      }),
    );
  }

  /** Reads happen without the Chat lock and are still only candidate data. */
  async prepare(trigger: Trigger): Promise<Array<PreparedNotice>> {
    const rows = await this.tenantDb.runAs(trigger.userId, (tx) =>
      this.currentBatches(tx, ownerOf(trigger)),
    );

    return Promise.all(
      rows.map(async (batch) => ({
        monitorId: batch.monitorId,
        deliveryId: batch.delivery.id,
        revision: batch.revision,
        ...(await batch.prepare(trigger.runId)),
      })),
    );
  }

  async commit(
    tx: Db,
    trigger: Trigger,
    prepared: ReadonlyArray<PreparedNotice>,
    fits: (parts: ReadonlyArray<AuthoredContextItemPart>) => boolean,
  ): Promise<Array<AuthoredContextItemPart>> {
    if (prepared.length === 0) return [];

    const scope = ownerOf(trigger);

    const chat = await new ChatsRepository(tx).lock(
      scope.chatId,
      scope.ownerUserId,
    );

    if (!chat || chat.archivedAt !== null) return [];

    const batches = await this.source.batches(tx, scope, new Date());
    const published: Array<AuthoredContextItemPart> = [];

    for (const candidate of prepared) {
      const current = batches.find(
        ({ monitorId }) => monitorId === candidate.monitorId,
      );

      if (!current) continue;

      if (
        current.delivery.id !== candidate.deliveryId ||
        current.revision !== candidate.revision
      ) {
        await retryChangedBatch(tx, scope, current);
      } else if (
        fits([...published, candidate.item]) &&
        (await acknowledgeNotice(tx, trigger, candidate))
      ) {
        published.push(candidate.item);
      }
    }

    return published;
  }
}

async function retryChangedBatch(
  tx: Db,
  scope: MonitorScope,
  batch: MonitorBatch,
): Promise<void> {
  const now = new Date();
  const next = await nextMonitorWakeAt(tx, scope, now);

  await batch.retry(
    tx,
    new Date(Math.max(next.getTime(), now.getTime() + 1000)),
  );
}

async function acknowledgeNotice(
  tx: Db,
  trigger: Trigger,
  candidate: PreparedNotice,
): Promise<boolean> {
  const delivered = await completeBatch(tx, ownerOf(trigger), {
    id: candidate.deliveryId,
    monitorId: candidate.monitorId,
    runId: trigger.runId,
    messageId: trigger.userMessage.id,
  });

  if (delivered) await candidate.advance(tx);

  return delivered;
}

function monitorDelay(
  status: Run['status'] | undefined,
  blocked: boolean,
): MonitorDelayReason | null {
  switch (status) {
    case 'awaiting_jobs':
      return 'awaiting_jobs';
    case 'awaiting_quota':
      return 'awaiting_quota';
    case 'completed':
      return blocked ? 'wake_limit' : null;
    default:
      return status === undefined || isTerminalRunStatus(status)
        ? 'run_unavailable'
        : 'run_active';
  }
}

async function latestOwnerMode(tx: Db, { chatId, ownerUserId }: MonitorScope) {
  const [selected] = await tx
    .select({ mode: runs.permissionMode })
    .from(runs)
    .leftJoin(
      runEvents,
      and(eq(runEvents.runId, runs.id), eq(runEvents.eventType, 'run.created')),
    )
    .leftJoin(
      messages,
      and(
        eq(messages.chatId, chatId),
        sql`${messages.id}::text = ${runEvents.payload}->>'messageId'`,
      ),
    )
    .where(
      and(
        eq(runs.chatId, chatId),
        eq(runs.userId, ownerUserId),
        eq(runs.origin, 'owner'),
        or(
          eq(messages.senderUserId, ownerUserId),
          isNotNull(runs.followUpAction),
          eq(runs.kind, 'compaction'),
        ),
      ),
    )
    .orderBy(desc(runs.createdAt), desc(runs.id))
    .limit(1);

  return selected?.mode;
}

function ownerOf(trigger: Trigger): MonitorScope {
  return { chatId: trigger.chatId, ownerUserId: trigger.userId };
}
